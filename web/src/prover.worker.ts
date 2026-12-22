import * as snarkjs from 'snarkjs'

// Proving keeps a core busy for seconds, so it runs away from the page.
self.onmessage = async ({ data: { input, circuit, key } }) => {
  try {
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, circuit, key)
    self.postMessage({ proof, publicSignals })
  } catch (reason) {
    self.postMessage({ error: String(reason) })
  }
}
