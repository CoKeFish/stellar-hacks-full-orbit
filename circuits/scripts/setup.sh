#!/usr/bin/env bash
# Compiles the circuit and creates its proving and verifying keys.
# Single-contributor setup: fine for a testnet demo, not for real funds.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=../build/circuit
PTAU=${PTAU:-../build/ptau/pot19.ptau}
PTAU_B2=bca9d8b04242f175189872c42ceaa21e2951e0f0f272a0cc54fc37193ff6648600eaf1c555c70cdedfaf9fb74927de7aa1d33dc1e2a7f1a50619484989da0887
export NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=6144}
snarkjs() { node node_modules/snarkjs/build/cli.cjs "$@"; }
mkdir -p "$OUT"
case "${1:-all}" in
  ptau|all)
    # Public "powers of tau" ceremony file, checked against the hash in snarkjs' README.
    if [ ! -f "$PTAU" ]; then
      mkdir -p "$(dirname "$PTAU")"
      curl -fSL --retry 3 -o "$PTAU.part" https://circom.info/powersOfTau28_hez_final_19.ptau
      echo "$PTAU_B2  $PTAU.part" | b2sum -c -
      mv "$PTAU.part" "$PTAU"
    fi
    ;;&
  compile|all)
    # --O2 keeps it under 2^19 constraints, which halves the proving key.
    circom src/subject_proof.circom --O2 --r1cs --wasm -l node_modules -o "$OUT"
    ;;&
  keys|all)
    snarkjs groth16 setup "$OUT/subject_proof.r1cs" "$PTAU" "$OUT/initial.zkey"
    snarkjs zkey contribute "$OUT/initial.zkey" "$OUT/subject_proof.zkey" \
      --name="we-regret testnet" -e="$(head -c 64 /dev/urandom | base64 -w0)"
    rm "$OUT/initial.zkey"
    snarkjs zkey export verificationkey "$OUT/subject_proof.zkey" "$OUT/verification_key.json"
    ;;
esac
