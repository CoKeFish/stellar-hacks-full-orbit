#!/usr/bin/env bash
# Deploys to testnet and checks the full path with two independent payers, one
# per example: each promises a payment with two milestones, an email sent
# afterwards releases the first, and the second goes back to the payer.
# One pays a Stellar address and the other an email address, whose owner links
# a wallet when the money is already waiting. Everything else must be rejected.
# It signs and proves new example emails, so circuits/fixtures changes too.
# Run inside the toolbox: docker compose run --rm tools scripts/testnet-check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export STELLAR_NETWORK=testnet
FIX=circuits/fixtures
WASM=contracts/target/wasm32v1-none/release/postpaid.wasm
HORIZON=https://horizon-testnet.stellar.org
AMOUNT=500000000 # 50 test XLM per milestone
REFUND_AFTER=70  # seconds: long enough for the checks that need it open
LOG=$(mktemp -d)
hex() { printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n'; }
field() { jq -r ".$2" "$FIX/$1.claim.json"; }
tx_of() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$1" | tail -1 | cut -d' ' -f3; }
call() { local who=$1; shift; stellar contract invoke --id "$ID" --source "$who" -- "$@"; }
fail() { echo "FAIL $1"; [ -f "${2:-}" ] && tail -5 "$2"; return 1; }

holder_of() { # case
  if [ "$1" = concert ]; then # only an email address, and the key that signs for it
    jq -c --arg email "$(hex "$(field wallet sender)")" '{Email:[$email,[{name:.keyName,hash:.senderKeyHash}]]}' "$FIX/wallet.claim.json"
  else jq -nc --arg wallet "$HOLDER" '{Wallet:$wallet}'; fi
}
create() { # case, payer
  local now; now=$(date +%s)
  call "$2" create --payment "$(jq -c --arg payer "$(stellar keys address "$2")" --arg token "$TOKEN" \
    --arg name "Example: $1" --arg sender "$(hex "$(field "$1" sender)")" --arg amount "$AMOUNT" \
    --arg subject "$(hex "$(field "$1" subject)")" --arg other "$(hex "Something else")" \
    --argjson holder "$(holder_of "$1")" --argjson late $((now + 604800)) --argjson soon $((now + REFUND_AFTER)) \
    '{payer:$payer,holder:$holder,token:$token,name:$name,sender:$sender,
      sender_key:{name:.keyName,hash:.senderKeyHash},milestones:[
        {amount:$amount,subject:$subject,email_by:$late,claim_by:$late},
        {amount:$amount,subject:$other,email_by:$soon,claim_by:$soon}]}' \
    "$FIX/$1.claim.json")" 2>>"$LOG/create-$1" | tr -d '"'
}
claim() { # case, payment, milestone, account that submits
  call "$4" claim --id "$2" --milestone "$3" --nullifier "$(field "$1" nullifier)" \
    --date "$(hex "$(field "$1" date)")" --proof "$(jq -c .proof "$FIX/$1.claim.json")"
}
link() { # case, account that submits
  call "$2" link --email "$(hex "$(field "$1" sender)")" --key_hash "$(field "$1" senderKeyHash)" --wallet "$(field "$1" claimant)" \
    --nullifier "$(field "$1" nullifier)" --date "$(hex "$(field "$1" date)")" --proof "$(jq -c .proof "$FIX/$1.claim.json")"
}
must_fail() { # expected error number, label, log, command...
  local code=$1 label=$2 log=$LOG/$3; shift 3
  if "$@" >"$log" 2>&1; then fail "$label was accepted"; return 1; fi
  grep -q "Error(Contract, #$code)" "$log" || { fail "$label: unexpected error" "$log"; return 1; }
  echo "ok   $label rejected (error $code)"
}
moved() { # transaction, recipient: did the contract send them the money?
  for _ in 1 2 3 4 5; do
    curl -fsS "$HORIZON/transactions/$1/operations" 2>/dev/null | jq -e --arg from "$ID" --arg to "$2" \
      --argjson amount "$AMOUNT" '[._embedded.records[].asset_balance_changes[]? | select(.type == "transfer"
        and .from == $from and .to == $to and (.amount | tonumber) * 10000000 == $amount)] | length == 1' >/dev/null && return
    sleep 2
  done
  fail "$1 did not move the money"
}
promise() { # case, payer, account that submits the claim
  create "$1" "$2" >"$LOG/id-$1" || { fail "$1: create" "$LOG/create-$1"; return 1; }
  if [ "$1" = concert ]; then
    must_fail 18 "$1: claim before the receiver has a wallet" "unlinked-$1" claim "$1" "$(cat "$LOG/id-$1")" 0 "$3"
    link wallet "$3" >"$LOG/link" 2>&1 || { fail "link" "$LOG/link"; return 1; }
    echo "ok   $(field wallet sender) linked to a wallet, tx $(tx_of "$LOG/link")"
    must_fail 14 "$1: the same link again" "relink-$1" link wallet "$3"
  fi
  must_fail 14 "$1: email from before the payment" "old-$1" claim "$1" "$(cat "$LOG/id-$1")" 0 "$3"
}
check() { # case, payer, account that submits the claim
  local name=$1 payer=$2 payment paid refunded
  payment=$(cat "$LOG/id-$name")
  must_fail 12 "$name: milestone for another subject" "other-$name" claim "$name" "$payment" 1 "$3"
  must_fail 5 "$name: early refund" "early-$name" call "$payer" refund --id "$payment" --milestone 1

  claim "$name" "$payment" 0 "$3" >"$LOG/claim-$name" 2>&1 || { fail "$name: claim" "$LOG/claim-$name"; return 1; }
  paid=$(tx_of "$LOG/claim-$name")
  moved "$paid" "$HOLDER"
  echo "ok   $name: genuine email paid the holder, tx $paid"
  must_fail 3 "$name: second claim" "again-$name" claim "$name" "$payment" 0 "$3"

  for _ in $(seq 30); do # until the ledger's clock passes the expiry
    call "$payer" refund --id "$payment" --milestone 1 >"$LOG/refund-$name" 2>&1 && break
    grep -q 'Error(Contract, #5)' "$LOG/refund-$name" || { fail "$name: refund" "$LOG/refund-$name"; return 1; }
    sleep 3
  done
  refunded=$(tx_of "$LOG/refund-$name")
  moved "$refunded" "$(stellar keys address "$payer")"
  echo "ok   $name: expired milestone went back to the payer, tx $refunded"
  jq -n --arg payer "$(stellar keys address "$payer")" --arg id "$payment" --arg claim "$paid" --arg refund "$refunded" \
    '{payer:$payer,id:$id,claim:$claim,refund:$refund}' >"$LOG/$name.json"
}

HOLDER=$(stellar keys address holder)
TOKEN=$(stellar contract id asset --asset native)
ID=$(stellar contract deploy --wasm "$WASM" --source payer1 -- \
  --verifying_key "$(jq -c . $FIX/verifying_key.json)" 2>"$LOG/deploy") || { fail deploy "$LOG/deploy"; exit 1; }
echo "contract $ID"

# Each account sends one transaction at a time, so the two payers can overlap.
# The holder submits one claim; the other is submitted for them by its payer.
both() { "$1" flight payer1 holder & local a=$!; "$1" concert payer2 payer2 & local b=$!; wait "$a"; wait "$b"; }
both promise
(cd circuits && node scripts/make-email.mjs "$HOLDER" "$(stellar keys address payer2)" flight concert \
  && node scripts/prove.mjs "$HOLDER" flight concert) 2>"$LOG/prove" || { fail prove "$LOG/prove"; exit 1; }
both check

jq -n --arg id "$ID" --arg wasm "$(sha256sum "$WASM" | cut -d' ' -f1)" --arg amount "$AMOUNT" \
  --slurpfile f "$LOG/flight.json" --slurpfile c "$LOG/concert.json" \
  --arg email "$(field wallet sender)" --arg wallet "$HOLDER" --arg link "$(tx_of "$LOG/link")" \
  '{network:"testnet",contract:$id,wasm_sha256:$wasm,token:"native",amount:$amount,claims:{flight:$f[0],concert:$c[0]},
    link:{email:$email,wallet:$wallet,transaction:$link}}' \
  | tee deployments/testnet.json
