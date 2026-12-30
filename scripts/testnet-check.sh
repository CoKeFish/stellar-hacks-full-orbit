#!/usr/bin/env bash
# Deploys to testnet and checks the full path with two independent payers, one
# per example: each deposits in escrow for two milestones, an email sent
# afterwards releases the first, and the second is refunded.
# One receiver is a Stellar address and the other an email address, whose owner
# names a wallet when the money is already in escrow. Everything else must be
# rejected, and no email address or subject may reach the ledger.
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

receiver_of() { # case
  if [ "$1" = concert ]; then jq -c '{Email:[.signer]}' "$FIX/wallet.claim.json" # only an email address
  else jq -nc --arg wallet "$HOLDER" '{Wallet:$wallet}'; fi
}
deposit() { # case, payer
  local now; now=$(date +%s)
  call "$2" deposit --escrow "$(jq -c --arg payer "$(stellar keys address "$2")" --arg token "$TOKEN" \
    --arg amount "$AMOUNT" --arg other "$OTHER" --argjson receiver "$(receiver_of "$1")" \
    --argjson late $((now + 604800)) --argjson soon $((now + REFUND_AFTER)) \
    '{payer:$payer,receiver:$receiver,token:$token,approver:[.signer],milestones:[
        {amount:$amount,subject:.subjectHash,email_by:$late,refund_from:$late},
        {amount:$amount,subject:$other,email_by:$soon,refund_from:$soon}]}' \
    "$FIX/$1.claim.json")" 2>>"$LOG/deposit-$1" | tr -d '"'
}
email_of() { jq -c --arg date "$(hex "$(field "$1" date)")" '{signer,nullifier,date:$date,proof}' "$FIX/$1.claim.json"; }
release() { call "$4" release --id "$2" --milestone "$3" --email "$(email_of "$1")"; } # case, escrow, milestone, account that submits
set_wallet() { call "$3" set_wallet --id "$2" --wallet "$(field "$1" claimant)" --email "$(email_of "$1")"; } # case, escrow, account that submits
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
open() { # case, payer, account that submits the emails
  local id
  deposit "$1" "$2" >"$LOG/id-$1" || { fail "$1: deposit" "$LOG/deposit-$1"; return 1; }
  id=$(cat "$LOG/id-$1")
  if [ "$1" = concert ]; then
    must_fail 18 "$1: release before the receiver has a wallet" "unnamed-$1" release "$1" "$id" 0 "$3"
    must_fail 19 "$1: wallet named by someone else" "stranger-$1" set_wallet flight "$id" "$3"
    set_wallet wallet "$id" "$3" >"$LOG/wallet" 2>&1 || { fail "set_wallet" "$LOG/wallet"; return 1; }
    echo "ok   the receiver of $1 named a wallet, tx $(tx_of "$LOG/wallet")"
    must_fail 14 "$1: the same email again" "again-wallet-$1" set_wallet wallet "$id" "$3"
  fi
  must_fail 14 "$1: email from before the deposit" "old-$1" release "$1" "$id" 0 "$3"
  call "$2" get --id "$id" >"$LOG/get-$1" 2>/dev/null
  local text; for text in "$(field "$1" sender)" "$(field "$1" subject)" "$(field wallet sender)"; do
    if grep -qiE "$(hex "$text")|$text" "$LOG/get-$1"; then fail "$1: the ledger shows $text"; return 1; fi
  done
  echo "ok   $1: the ledger shows no email address or subject"
}
check() { # case, payer, account that submits the emails
  local name=$1 payer=$2 id paid refunded
  id=$(cat "$LOG/id-$name")
  must_fail 12 "$name: milestone for another subject" "other-$name" release "$name" "$id" 1 "$3"
  must_fail 5 "$name: early refund" "early-$name" call "$payer" refund --id "$id" --milestone 1

  release "$name" "$id" 0 "$3" >"$LOG/release-$name" 2>&1 || { fail "$name: release" "$LOG/release-$name"; return 1; }
  paid=$(tx_of "$LOG/release-$name")
  moved "$paid" "$HOLDER"
  echo "ok   $name: genuine email paid the receiver, tx $paid"
  must_fail 3 "$name: second release" "again-$name" release "$name" "$id" 0 "$3"

  for _ in $(seq 30); do # until the ledger's clock passes the expiry
    call "$payer" refund --id "$id" --milestone 1 >"$LOG/refund-$name" 2>&1 && break
    grep -q 'Error(Contract, #5)' "$LOG/refund-$name" || { fail "$name: refund" "$LOG/refund-$name"; return 1; }
    sleep 3
  done
  refunded=$(tx_of "$LOG/refund-$name")
  moved "$refunded" "$(stellar keys address "$payer")"
  echo "ok   $name: expired milestone was refunded, tx $refunded"
  jq -n --arg payer "$(stellar keys address "$payer")" --arg id "$id" --arg release "$paid" --arg refund "$refunded" \
    '{payer:$payer,id:$id,release:$release,refund:$refund}' >"$LOG/$name.json"
}

OTHER=$(field concert signer) # a fingerprint that no email of the examples has as its subject
HOLDER=$(stellar keys address holder)
TOKEN=$(stellar contract id asset --asset native)
ID=$(stellar contract deploy --wasm "$WASM" --source payer1 -- \
  --verifying_key "$(jq -c . $FIX/verifying_key.json)" 2>"$LOG/deploy") || { fail deploy "$LOG/deploy"; exit 1; }
echo "contract $ID"

# Each account sends one transaction at a time, so the two payers can overlap.
# The receiver submits one email; the other is submitted for them by its payer.
both() { "$1" flight payer1 holder & local a=$!; "$1" concert payer2 payer2 & local b=$!; wait "$a"; wait "$b"; }
both open
(cd circuits && node scripts/make-email.mjs "$HOLDER" "$(stellar keys address payer2)" flight concert \
  && node scripts/prove.mjs "$HOLDER" flight concert) 2>"$LOG/prove" || { fail prove "$LOG/prove"; exit 1; }
both check

# The example of Trustless Work comes from circuits/scripts/trustless-work.mjs, and stays.
jq --arg id "$ID" --arg wasm "$(sha256sum "$WASM" | cut -d' ' -f1)" --arg amount "$AMOUNT" \
  --slurpfile f "$LOG/flight.json" --slurpfile c "$LOG/concert.json" --arg named "$(tx_of "$LOG/wallet")" \
  '{network:"testnet",contract:$id,wasm_sha256:$wasm,token:"native",amount:$amount,
    escrows:{flight:$f[0],concert:($c[0] + {set_wallet:$named})}} + (. | {together, trustless_work})' \
  deployments/testnet.json >"$LOG/deployment.json"
tee deployments/testnet.json <"$LOG/deployment.json"
