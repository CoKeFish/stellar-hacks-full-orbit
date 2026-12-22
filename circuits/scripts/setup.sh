#!/usr/bin/env bash
# Compiles the circuit and creates its proving and verifying keys.
# Single-contributor setup: fine for a testnet demo, not for real funds.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=../build/circuit
PTAU=${PTAU:-../build/ptau/pot20.ptau}
PTAU_B2=89a66eb5590a1c94e3f1ee0e72acf49b1669e050bb5f93c73b066b564dca4e0c7556a52b323178269d64af325d8fdddb33da3a27c34409b821de82aa2bf1a27b
export NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=6144}
snarkjs() { node node_modules/snarkjs/build/cli.cjs "$@"; }
mkdir -p "$OUT"
case "${1:-all}" in
  ptau|all)
    # Public "powers of tau" ceremony file, checked against the hash in snarkjs' README.
    if [ ! -f "$PTAU" ]; then
      mkdir -p "$(dirname "$PTAU")"
      curl -fSL --retry 3 -o "$PTAU.part" https://circom.info/powersOfTau28_hez_final_20.ptau
      echo "$PTAU_B2  $PTAU.part" | b2sum -c -
      mv "$PTAU.part" "$PTAU"
    fi
    ;;&
  compile|all)
    # --O2 makes the proving key, which every claimant downloads, much smaller.
    circom src/subject_proof.circom --O2 --r1cs --wasm -l node_modules -o "$OUT"
    ;;&
  keys|all)
    snarkjs groth16 setup "$OUT/subject_proof.r1cs" "$PTAU" "$OUT/initial.zkey"
    snarkjs zkey contribute "$OUT/initial.zkey" "$OUT/subject_proof.zkey" \
      --name="we-regret testnet" -e="$(head -c 64 /dev/urandom | base64 -w0)"
    rm "$OUT/initial.zkey"
    snarkjs zkey export verificationkey "$OUT/subject_proof.zkey" "$OUT/verification_key.json"
    node scripts/pack-key.mjs
    ;;
esac
