// Encodings shared with the contract.
import { createHash } from 'node:crypto';
import { Address } from '@stellar/stellar-sdk';

const word = (dec) => BigInt(dec).toString(16).padStart(64, '0');
export const g1 = ([x, y]) => word(x) + word(y);
// Soroban puts the imaginary part first; snarkjs, the real one.
export const g2 = ([[x0, x1], [y0, y1]]) => word(x1) + word(x0) + word(y1) + word(y0);

export const encodeProof = (p) => ({ a: g1(p.pi_a), b: g2(p.pi_b), c: g1(p.pi_c) });
export const encodeVerifyingKey = (vk) => ({
  alpha: g1(vk.vk_alpha_1),
  beta: g2(vk.vk_beta_2),
  gamma: g2(vk.vk_gamma_2),
  delta: g2(vk.vk_delta_2),
  ic: vk.IC.map(g1),
});

/** First 31 bytes of sha256 over the address XDR, as the contract computes it. */
export function claimantSignal(address) {
  const xdr = new Address(address).toScVal().toXDR();
  return BigInt('0x' + createHash('sha256').update(xdr).digest('hex').slice(0, 62));
}
