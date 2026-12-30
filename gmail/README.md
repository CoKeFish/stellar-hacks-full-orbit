# Postpaid inside Gmail

A Google Workspace add-on: a panel next to your emails, on testnet, in English and Spanish.

| Who | Where | What they do |
|---|---|---|
| The payer | Next to an email from the person they want to pay | **Deposit for this person** opens the deposit with that address already filled in |
| The receiver | In the email they are writing, or next to one they got | **Ask for a deposit** adds the job, the amount and a link that opens the deposit already started |
| The approver | Next to the email that has their link | See the money, the milestones and the dates. **Approve** opens the approval email already written, and they press *Send* |
| Everyone | In the panel, with no email open | The last six escrows or lists that they opened, with their state on Stellar |
| The payer or the approver | Next to an email from someone in those | What that person is waiting for: the job, the amount, the state and the date. The payer brings the link of their follow-up once, with **Keep it here** |
| Everyone | In an escrow that has a delivery | What the receiver delivered, when, the names of the files and the first link |
| The payer | In an escrow that waits for someone | **Remind them** asks Postpaid to write to that person again, in the same thread, once a day |
| The receiver | In their escrow | **Deliver the job** opens an email to Postpaid. They say what they did, attach their files and press *Send* |

The approval is still a normal email that the person sends. Gmail signs it, the mailbox proves it and the contract checks the proof, as without the add-on.

**State: a prototype.** It is not in the Google Workspace Marketplace, which asks for a review that takes days. On December 29, 2026 it was installed with these steps in a real Gmail account, on a computer. An approval sent from the panel [released 5 test USDC](https://stellar.expert/explorer/testnet/tx/f53a3465dfc56e68df08ded399fb331abbbd2c28c17102ea2869791a50b61177) in under a minute. The request for a deposit was written in a real draft, which was not sent. It was not tried in the Gmail app for phones, and its automated tests use a simulated Gmail. The payments of each person, the lists, the deliveries and the reminders came after that, and were only tested there.

## Install your own copy

On a computer, with a Google account:

1. Create an empty project at [script.google.com/create](https://script.google.com/create).
2. In *Project Settings*, turn on **Show "appsscript.json" manifest file in editor**.
3. In the editor, replace the content of `Code.gs` with [`Code.js`](Code.js), and the content of `appsscript.json` with [`appsscript.json`](appsscript.json). [The page of the add-on](https://postpaid-stellar.vercel.app/#/gmail) has a button to copy each one.
4. Save. Then choose **Deploy > Test deployments > Install > Done**.
5. Reload Gmail, open an email and choose the Postpaid icon in the bar on the right. The first time, Google asks for your permission. It can warn that the app is not verified: it is your own copy.

To remove it, go to **Deploy > Test deployments > Uninstall**, or delete the project.

## Try an approval

1. In the app, press **Deposit in escrow**. In "Who approves?" choose *Someone else* and write your own Gmail address.
2. Open the email that Postpaid sends you, and the panel.
3. Press **Use this email** and **Approve**, and send the draft without changing its subject. **Refresh** shows when it is paid. The receiver has to choose a wallet before the money can arrive.

## What it can read

- **The open email, and only that one**, after you press *Use this email*.
- **Your address**, to know if you are the approver.
- If the email has a link of Postpaid, the panel sends that link to the mailbox of Postpaid, which says if it is genuine, and asks Stellar for the escrow. The app does the same when you open the link. With no link, it sends nothing about that email: it compares its sender, in your copy, with the people of the links that you opened, and asks about those that match.
- The links of the last six escrows or lists stay in your copy of the add-on, in your Google account.

It never sends an email and never moves money. It asks for no permission to read the rest of the inbox. A request for a deposit never says who approves: whoever writes it could name themselves.

## The code

One file with no dependencies, so that installing it is to copy and paste. It reads the escrow from Stellar with a small XDR reader, because the SDK does not run in Apps Script. `web/tests/gmail.spec.ts` runs this same file and compares it with the SDK, the deployment and the web app.
