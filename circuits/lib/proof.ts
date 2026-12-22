// Point encodings that Soroban expects, from the ones snarkjs produces.
type Pair = readonly [string, string, ...string[]]
export type SnarkProof = { pi_a: Pair, pi_b: readonly [Pair, Pair, ...Pair[]], pi_c: Pair }

const word = (decimal: string) => BigInt(decimal).toString(16).padStart(64, '0')
export const g1 = ([x, y]: Pair) => word(x) + word(y)
// Soroban puts the imaginary part first; snarkjs, the real one.
export const g2 = ([[x0, x1], [y0, y1]]: SnarkProof['pi_b']) => word(x1) + word(x0) + word(y1) + word(y0)

export const encodeProof = (proof: SnarkProof) => ({ a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c) })
