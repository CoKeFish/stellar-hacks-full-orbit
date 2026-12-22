#!/usr/bin/env bash
# Deploys to testnet and checks the full path with both emails:
# altered claims must fail, genuine ones must pass, and each only once.
# Run inside the toolbox: docker compose run --rm tools scripts/testnet-check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export STELLAR_NETWORK=testnet
FIX=circuits/fixtures
WASM=contracts/target/wasm32v1-none/release/we_regret.wasm
LOG=$(mktemp -d)
hex() { printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n'; }
field() { jq -r ".$2" "$FIX/$1.claim.json"; }
tx_of() { grep -oE '[0-9a-f]{64}' "$1" | tail -1; }
call() { local who=$1; shift; stellar contract invoke --id "$ID" --source "$who" -- "$@"; }

admin=$(stellar keys address admin)
ID=$(stellar contract deploy --wasm "$WASM" --source admin -- \
  --admin "$admin" --verifying_key "$(jq -c . $FIX/verifying_key.json)" 2>"$LOG/deploy")
echo "contract $ID"

add_rule() { # case
  call admin add_rule --rule "$(jq -nc --arg k "$(field "$1" senderKeyHash)" \
    --arg p "$(hex "$(field "$1" prefix)")" --arg s "$(hex "$(field "$1" suffix)")" \
    '{sender_key_hash:$k,prefix:$p,suffix:$s}')" 2>"$LOG/rule-$1"
}
open_cover() { # rule, reference
  call holder open_cover --holder "$(stellar keys address holder)" --rule_id "$1" --reference "$(hex "$2")" 2>>"$LOG/cover"
}
claim() { # case, cover, log name, account that submits
  call "${4:-admin}" claim --cover_id "$2" --nullifier "$(field "$1" nullifier)" \
    --proof "$(jq -c .proof "$FIX/$1.claim.json")" >"$LOG/$3" 2>&1
}
must_fail() { # expected error number, case, cover, label, log name
  if claim "$2" "$3" "$5"; then echo "FAIL $4 was accepted"; return 1; fi
  grep -q "Error(Contract, #$1)" "$LOG/$5" || { echo "FAIL $4: unexpected error"; tail -5 "$LOG/$5"; return 1; }
  echo "ok   $4 rejected (error $1)"
}
check() { # case, account that submits, cover for something else, matching cover
  must_fail 7 "$1" "$3" "$1: cover for something else" "other-$1"
  claim "$1" "$4" "claim-$1" "$2" || { cat "$LOG/claim-$1"; return 1; }
  echo "ok   $1: genuine email accepted, tx $(tx_of "$LOG/claim-$1")"
  must_fail 4 "$1" "$4" "$1: second claim" "again-$1"
}

# Each account sends one transaction at a time; the two accounts overlap.
flight=$(add_rule flight)
add_rule concert >"$LOG/concert-id" & adding=$!
flight_other=$(open_cover "$flight" "something else")
flight_cover=$(open_cover "$flight" "$(field flight reference)")
wait "$adding"
concert=$(cat "$LOG/concert-id")
concert_other=$(open_cover "$concert" "something else")
concert_cover=$(open_cover "$concert" "$(field concert reference)")

check flight admin "$flight_other" "$flight_cover" & a=$!
check concert holder "$concert_other" "$concert_cover" & b=$!
wait "$a"; wait "$b"

jq -n --arg id "$ID" --arg wasm "$(sha256sum "$WASM" | cut -d' ' -f1)" \
  --arg f "$(tx_of "$LOG/claim-flight")" --arg c "$(tx_of "$LOG/claim-concert")" \
  '{network:"testnet",contract:$id,wasm_sha256:$wasm,claims:{flight:$f,concert:$c}}' | tee deployments/testnet.json
