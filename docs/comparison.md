# What already exists

## On Stellar

| On Stellar | What releases the money | Who can approve |
|---|---|---|
| **Postpaid** | An email that the person sends | Whoever the payer chooses, with a subject that only that job has. Some mail services [need a past email](limits.md) |
| [Inbux](https://github.com/OyeyipoEmmanuel/inbux), from this same hackathon | The passkey of the payer, for an email that they sent. It is the closest one: its deals hold money for a job, and answering the email with “Done” delivers it. The contract checks Gmail's signature on both emails. If the payer says nothing in seven days, the receiver gets paid | The payer, with an Inbux account. Both people need a `@gmail.com` address |
| [Trustless Work](https://github.com/Trustless-Work) | A signature with a wallet | Whoever has a wallet. Postpaid adds the email |
| [Veya](https://github.com/kaleababayneh/veya), [No Fake Alert](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert) | The email of a bank about a transfer | The banks that they support |
| [Zarf](https://developers.stellar.org/meetings/2026/07/02) | Signing in with Google, which proves that an email address is yours | Nobody: whoever has the address claims the tokens |
| [SwiftEx recovery](https://dev.to/swiftex/how-we-built-zk-email-wallet-recovery-on-stellar-soroban-groth16-dkim-2558) | An email from the owner of a wallet who lost its key, after a wait. Also with DKIM and Groth16 | Nobody: each owner gets back their own money |
| [Sorostamp](https://github.com/ffarinas/sorostamp), [Solvent](https://github.com/karagozemin/Solvent) | Nothing: they prove what an email says | Does not apply |

## Outside Stellar

A proof of a signed email already moved money:

- **[zkEmail Safe](https://ethglobal.com/showcase/zkemail-safe-z8dps) (2023) and [SAMM](https://www.openzeppelin.com/news/oxorio-samm-module-audit-1):** the signers of a shared wallet approve its transactions by email.
- **[ZKP2P](https://devfolio.co/projects/zkpp-23ef):** the receipt that a payment app sends by email releases the money of an exchange between two people.
- **[AGIRAILS](https://www.agirails.io/cases/email-escrow/):** an agent with its own wallet releases an escrow when its owner answers an email. That is a rule of the agent, on top of the contract.
- **[Email Wallet](https://docs.zk.email/email-wallet/):** a wallet on Ethereum that its owner uses by email.

## Related work

No code was taken from any of these: OpenZeppelin's [registry of email keys](https://github.com/OpenZeppelin/stellar-contracts/tree/main/packages/zk-email), in development, which would let the contract check whose key it is; [Federation](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0002.md) and [Soroban Domains](https://sorobandomains.org).

## What is new here

An escrow for a job where the email of the approver is what releases the money: no passkey, wallet or account of theirs. The payer names them, so they can be a third person, such as the client of an agency. The receiver also chooses their wallet and hands in the work by email. We did not find another project that does this.

Inbux does two things that Postpaid does not: a silent payer does not stop the payment, and no email alone moves money, so someone who gets into a mailbox is not enough.

This is what we found until December 31, 2026. If something is missing, open an issue.
