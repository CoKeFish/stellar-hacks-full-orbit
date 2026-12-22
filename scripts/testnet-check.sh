#!/usr/bin/env bash
# Deploys to testnet and checks the full path with two independent payers, one
# per example: each creates a rule, funds two covers, pays the genuine email
# once and gets the unclaimed cover back. Everything else must be rejected.
# Run inside the toolbox: docker compose run --rm tools scripts/testnet-check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export STELLAR_NETWORK=testnet
FIX=circuits/fixtures
WASM=contracts/target/wasm32v1-none/release/we_regret.wasm
HORIZON=https://horizon-testnet.stellar.org
PAYOUT=500000000 # 50 test XLM
REFUND_AFTER=25  # seconds: long enough for the checks that need an open cover
LOG=$(mktemp -d)
hex() { printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n'; }
field() { jq -r ".$2" "$FIX/$1.claim.json"; }
tx_of() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$1" | tail -1 | cut -d' ' -f3; }
call() { local who=$1; shift; stellar contract invoke --id "$ID" --source "$who" -- "$@"; }
fail() { echo "FAIL $1"; [ -f "${2:-}" ] && tail -5 "$2"; return 1; }

create_rule() { # case, payer
  call "$2" create_rule --rule "$(jq -nc --arg payer "$(stellar keys address "$2")" \
    --arg token "$TOKEN" --arg payout "$PAYOUT" --arg k "$(field "$1" senderKeyHash)" \
    --arg p "$(hex "$(field "$1" prefix)")" --arg s "$(hex "$(field "$1" suffix)")" \
    '{payer:$payer,token:$token,payout:$payout,sender_key_hash:$k,prefix:$p,suffix:$s}')" 2>"$LOG/rule-$1" | tr -d '"'
}
open_cover() { # case, payer, rule, reference, seconds until it expires
  call "$2" open_cover --rule_id "$3" --holder "$HOLDER" --reference "$(hex "$4")" \
    --expires_at $(($(date +%s) + $5)) 2>>"$LOG/cover-$1" | tr -d '"'
}
claim() { # case, cover, account that submits
  call "$3" claim --cover_id "$2" --nullifier "$(field "$1" nullifier)" --proof "$(jq -c .proof "$FIX/$1.claim.json")"
}
must_fail() { # expected error number, label, log, command...
  local code=$1 label=$2 log=$LOG/$3; shift 3
  if "$@" >"$log" 2>&1; then fail "$label was accepted"; return 1; fi
  grep -q "Error(Contract, #$code)" "$log" || { fail "$label: unexpected error" "$log"; return 1; }
  echo "ok   $label rejected (error $code)"
}
moved() { # transaction, recipient: did the contract send it the payout?
  for _ in 1 2 3 4 5; do
    curl -fsS "$HORIZON/transactions/$1/operations" 2>/dev/null | jq -e --arg from "$ID" --arg to "$2" \
      --argjson payout "$PAYOUT" '[._embedded.records[].asset_balance_changes[]? | select(.type == "transfer"
        and .from == $from and .to == $to and (.amount | tonumber) * 10000000 == $payout)] | length == 1' >/dev/null && return
    sleep 2
  done
  fail "$1 did not move the payout"
}
check() { # case, payer, account that submits the claim
  local name=$1 payer=$2 rule other cover paid refunded
  rule=$(create_rule "$name" "$payer") || { fail "$name: create_rule" "$LOG/rule-$name"; return 1; }
  other=$(open_cover "$name" "$payer" "$rule" "something else" "$REFUND_AFTER") || { fail "$name: open_cover" "$LOG/cover-$name"; return 1; }
  must_fail 7 "$name: cover for something else" "other-$name" claim "$name" "$other" "$3"
  must_fail 11 "$name: early refund" "early-$name" call "$payer" refund --cover_id "$other"

  cover=$(open_cover "$name" "$payer" "$rule" "$(field "$name" reference)" 86400) || { fail "$name: open_cover" "$LOG/cover-$name"; return 1; }
  claim "$name" "$cover" "$3" >"$LOG/claim-$name" 2>&1 || { fail "$name: claim" "$LOG/claim-$name"; return 1; }
  paid=$(tx_of "$LOG/claim-$name")
  moved "$paid" "$HOLDER"
  echo "ok   $name: genuine email paid the holder, tx $paid"
  must_fail 4 "$name: second claim" "again-$name" claim "$name" "$cover" "$3"

  for _ in $(seq 20); do # until the ledger's clock passes the expiry
    call "$payer" refund --cover_id "$other" >"$LOG/refund-$name" 2>&1 && break
    grep -q 'Error(Contract, #11)' "$LOG/refund-$name" || { fail "$name: refund" "$LOG/refund-$name"; return 1; }
    sleep 3
  done
  refunded=$(tx_of "$LOG/refund-$name")
  moved "$refunded" "$(stellar keys address "$payer")"
  echo "ok   $name: expired cover went back to the payer, tx $refunded"
  jq -n --arg payer "$(stellar keys address "$payer")" --arg cover "$cover" --arg claim "$paid" --arg refund "$refunded" \
    '{payer:$payer,cover:$cover,claim:$claim,refund:$refund}' >"$LOG/$name.json"
}

HOLDER=$(stellar keys address holder)
TOKEN=$(stellar contract id asset --asset native)
ID=$(stellar contract deploy --wasm "$WASM" --source payer1 -- \
  --verifying_key "$(jq -c . $FIX/verifying_key.json)" 2>"$LOG/deploy") || { fail deploy "$LOG/deploy"; exit 1; }
echo "contract $ID"

# Each account sends one transaction at a time, so the two payers can overlap.
# The holder submits one claim; the other is submitted for them by its payer.
check flight payer1 holder & a=$!
check concert payer2 payer2 & b=$!
wait "$a"; wait "$b"

jq -n --arg id "$ID" --arg wasm "$(sha256sum "$WASM" | cut -d' ' -f1)" --arg payout "$PAYOUT" \
  --slurpfile f "$LOG/flight.json" --slurpfile c "$LOG/concert.json" \
  '{network:"testnet",contract:$id,wasm_sha256:$wasm,token:"native",payout:$payout,claims:{flight:$f[0],concert:$c[0]}}' \
  | tee deployments/testnet.json
