// Encodings shared with the contract.
import { createHash } from 'node:crypto';
import { Address } from '@stellar/stellar-sdk';
import { g1, g2 } from '../lib/proof.ts';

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
