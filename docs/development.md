# Development

To run the app, see [How to run](../README.md#how-to-run).

## Other ways to try it

**With two people.** The payer can also be the one who approves. Choose *Me* in “Who approves?”, or *The payer* under the example on the home before you press *Try the demo*. The payer then approves from their own page.

**With several people.** *Pay several people*, on the home, or [the demo](https://postpaid-stellar.vercel.app/#/demo/several) with a list that is already written. The bar at the top sends the emails of the receivers, one by one.

**Paid examples**, in the bar when the demo starts, checks two saved proofs in the browser, and their transactions.

**Use it with real people.** Press **Deposit in escrow**. The form asks who receives, who approves and how much. Each answer folds when it is done and can be changed. It shows the agreement in words next to the button. It pays from a wallet that opens with your fingerprint, face or PIN and that the app fills with test money, or with Varial (formerly Freighter). After the deposit, the page of each person shows one step at a time. If you approve yourself, choose *Me*. To see what everyone else sees, open a link without its last part: `#/escrow/<id>`.

## Run your own mailbox

The app uses the one at `postpaid.suchima.com`. To use another one, on a server with Docker, port 25 open and a domain that points to it:

```sh
cd web && npm run prover && cd ..                                                      # 244 MB, once
MAIL_HOST=pay.example.com docker compose -f web/mailbox/compose.yaml up -d --build
cd web && VITE_MAILBOX_URL=https://pay.example.com npm run dev
```

The compose file expects Traefik on a network called `coolify`. It needs no secrets: the service makes its own testnet account for the network fees. To let it send people their links, set `MAIL_RELAY` (such as `smtps://user:key@smtp.example.com`), `MAIL_FROM` and `APP_URL` in the environment of that command. With `VITE_MAILBOX_URL=` empty, the app works without a mailbox.

## Prover files

Only a mailbox needs them, or a browser that makes the proof on its own: 244 MB. The files are too large for git, so they are in a [release](https://github.com/CoKeFish/stellar-hacks-full-orbit/releases) of this repository. `npm run prover` downloads the ones that match the deployed contract and checks their hashes. **A proof only works with the key of its contract.** The app looks for them in `web/public/prover/` and then in the copy that [a workflow](../.github/workflows/prover-files.yml) publishes in GitHub Pages, or only in the address given by `VITE_PROVER_URL`.

To create your own key and a contract that matches it, use Docker with 8 GB of memory:

```sh
docker compose build
docker compose run --rm tools bash -c '
  for k in payer1 payer2 holder admin; do stellar keys generate $k --network testnet --fund; done
  cd circuits && npm ci
  node scripts/make-email.mjs $(stellar keys address holder) $(stellar keys address payer2)   # example emails, signed with fresh keys
  ./scripts/setup.sh                   # downloads 1.2 GB, then creates the key and the prover files
  node scripts/prove.mjs $(stellar keys address holder)
  cd ../contracts && stellar contract build'
docker compose run --rm tools scripts/testnet-check.sh   # deploys, and updates the examples and deployments/testnet.json
```

`together` only needs the address of the new contract: `stellar contract deploy --wasm contracts/target/wasm32v1-none/release/together.wasm --source admin --network testnet -- --postpaid <contract>`, and its id goes in `deployments/testnet.json`.

`approver` uses the same key, so it needs its own deployment too. The last command creates an escrow in Trustless Work, checks everything against it and saves the ids:

```sh
docker compose run --rm tools bash -c '
  APPROVER=$(stellar contract deploy --wasm contracts/target/wasm32v1-none/release/approver.wasm --source admin --network testnet -- \
    --verifying_key "$(jq -c . circuits/fixtures/verifying_key.json)" \
    --fee_address GA6KH5VWPCHBOEF63X57SPX6T4H366YFFKKGCVDBTXT2N7JVL6PJCK7G)   # where Trustless Work gets its fee on testnet
  cd circuits && node scripts/trustless-work.mjs $APPROVER'
```

## Tests

```sh
docker compose run --rm tools bash -c 'cd contracts && cargo test'                  # the contracts, with real proofs
docker compose run --rm tools node circuits/scripts/test-circuit.mjs                 # genuine and forged emails
docker compose run --rm tools node circuits/scripts/test-real-emails.mjs             # emails signed by iCloud and Outlook
(cd web && npx playwright install chromium && npm test)                              # screens and mailbox, offline
(cd web && npm run lint)                                                             # usual mistakes and the format, with Oxlint and Prettier
(cd web && npm run prover && LIVE_TESTNET=1 npm test)                                # several people and devices, real proofs, testnet
```

GitHub runs the first, the second, the fourth and the fifth on [every change](https://github.com/CoKeFish/stellar-hacks-full-orbit/actions/workflows/tests.yml). The fourth also runs the mailbox, with signed emails and a mail server, and only simulates Stellar, the DNS and the proofs (`web/tests/desk.spec.ts`). In your computer, the circuit tests need `setup.sh`; GitHub only compiles the circuit, because they do not use the key. In the live ones, the test that does without the mailbox needs the prover files. The web app is a static site: `npm run build` writes it to `web/dist/`. `npm run format` gives the code its format.

Five live tests, such as the deliveries and the reminders, need a mailbox of your own. This starts one in your computer and runs everything, in about 15 minutes:

```sh
docker build -f web/mailbox/Dockerfile -t postpaid-mailbox .
docker run -d --rm --name postpaid-mailbox-test -p 127.0.0.1:4225:2525 -p 127.0.0.1:4280:8025 --tmpfs /tmp \
  -e KEEP_SIMULATED=1 -e MAIL_RELAY=smtp://host.docker.internal:4226 -e 'MAIL_FROM=Postpaid <postpaid@localhost>' -e APP_URL=http://localhost:4273 \
  --add-host host.docker.internal:host-gateway -v "$PWD/web/public/prover:/prover:ro" -v /data postpaid-mailbox
(cd web && LIVE_TESTNET=1 VITE_MAILBOX_URL=http://localhost:4280 MAILBOX_SMTP=localhost:4225 MAILBOX_RELAY=4226 MAILBOX_KEEPS=1 npm test)
docker stop postpaid-mailbox-test
```

`MAILBOX_SMTP` is its mail server, `MAILBOX_RELAY` is the port that receives in your computer what it sends to people, and `MAILBOX_KEEPS` says that it runs with `KEEP_SIMULATED=1`.

## Where to start reading

Most files say at the top what they are for. These are the ones that matter most:

| To change | Read |
|---|---|
| When the money moves | `contracts/postpaid/src/lib.rs`, and `contracts/signed-email` for the check of the email. `contracts/signed-email/tests/agreement.rs` is the smallest contract that uses it |
| What an email proves | `circuits/src/subject_proof.circom`, and `circuits/lib/email.ts`, which reads the email for the app, the mailbox and the tests |
| What the mailbox does with an email | `web/mailbox/desk.ts` receives it, `proofs.ts` proves it and pays, `letters.ts` writes to people, `outside.ts` has what it asks of Stellar |
| The form of the payer | `web/src/deposit.ts` goes step by step and `form.ts` has the answers. `summary.ts` puts them in words, `milestones.ts` has the amounts and the subjects, `funds.ts` finds the money, `order.ts` makes what they sign and `pay.ts` deposits it |
| The page of an escrow | `web/src/escrow.ts` opens and shows it, `current.ts` has what happens to it, `payer.ts` and `collect.ts` have the steps of each person and `take.ts` the email that someone brings |
| What an email means for an escrow | `web/src/match.ts`, which the web and the mailbox share |
| The words and the parts of each page | `web/src/pages/`, which `web/index.html` puts together when it is built. `web/src/es.ts` has the Spanish |
| The page of several payments | `web/src/follow-up.ts`, with whose turn it is in `turns.ts` and one person of the list in `row.ts` |

## Testnet examples

Two independent payers on the same contract, [`CCFRRAVS…`](https://stellar.expert/explorer/testnet/contract/CCFRRAVSAXMWF3VAGLKENL4M67E7MVY764EXE3FPCL35HEBPGYAVMGYY). Each deposited 100 test XLM once, for two milestones. The first pays a Stellar address. The second pays an email address, whose owner named a wallet when the money was already in escrow: [`17c0b1b0…`](https://stellar.expert/explorer/testnet/tx/17c0b1b0048b4e0c4dc980d08ecfa47eff46becb5897f81ad1fc8a521407c714).

| Example | First milestone: 50 test XLM to the receiver | Second milestone: expired and refunded |
|---|---|---|
| Flight cancelled, to a wallet | [`46cb9a4d…`](https://stellar.expert/explorer/testnet/tx/46cb9a4dfa24991cfd9f3032e773d80fb308c683cb61fba1da479bcee6fa31d8) | [`0ef4a982…`](https://stellar.expert/explorer/testnet/tx/0ef4a982a87d41d8ac4b27e7c572b6975962b9bf0830b8fbbf4223844e8a8941) |
| Concert cancelled, to an email address | [`b5e21631…`](https://stellar.expert/explorer/testnet/tx/b5e21631979511ce40ec287f33f6cd66e5f64bbe4512a0453023de877b4c2431) | [`85f2a4a4…`](https://stellar.expert/explorer/testnet/tx/85f2a4a4424a569b0bca0abd1708a52feb51e78776aac88ef2d0b3e4ee780f4b) |

`scripts/testnet-check.sh` made these transactions. It also checks that no email address or subject can be read in the escrow, and that the contract rejects a release before the receiver has a wallet, a wallet named by someone else or by the same email again, an email from before the deposit, the milestone of another subject, a second release and an early refund. All ids are in [`deployments/testnet.json`](../deployments/testnet.json).

**In Trustless Work**, with the contract [`CBZF7K5M…`](https://stellar.expert/explorer/testnet/contract/CBZF7K5MSNAFA254GSCG2VFXZIXP7ZD2TWJL7Z6X3L2A4URINBDNATWE):

| Step | Transaction |
|---|---|
| Their factory creates [the escrow](https://stellar.expert/explorer/testnet/contract/CCFSZ5U6SVXPMVUQECLVJRQPTPUDYQ342RQ7BNTUFXHVDGNGHJY3ADKX), for two milestones of 50 USDC | [`4d14dc0e…`](https://stellar.expert/explorer/testnet/tx/4d14dc0e047bc81175c075866987107a662a9a6638a160cf03b74d590e2cdb00) |
| Its admin says who approves | [`3b94b51e…`](https://stellar.expert/explorer/testnet/tx/3b94b51ede3ed635d50fe0f08d07f6d9222781d73866535788d1c15d853a0260) |
| The payer deposits 100 USDC | [`3ff0d9c6…`](https://stellar.expert/explorer/testnet/tx/3ff0d9c65af1a67d8af9571f1987c71377dc713daec69e9b8e78856021f5165a) |
| One email releases the first milestone: 49.85 USDC to the receiver and 0.15 to Trustless Work | [`cdc3b260…`](https://stellar.expert/explorer/testnet/tx/cdc3b260657f591066015270074fbbec7cb7e62684a7589d9701658d45a27cc3) |

`circuits/scripts/trustless-work.mjs` made them. It also checks that nobody else can say who approves, that it cannot change later, and that the email does not work before that, for the other milestone or twice. The second milestone stays open.
