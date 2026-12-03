# Agent ID Hackathon submission: REEP

Copy these answers into the submission form. Fill in the items marked **TODO** before you submit.

## Project name

REEP

## Website

https://reep-axm.pages.dev

## Source code

https://github.com/hoymick/reep

## Contract address (BNB Smart Chain, chain ID 56)

- `ReepRequests`: `0xb9fa6c55c16f576cc540be9f9642e683332cd9bf`, [verified on BscScan](https://bscscan.com/address/0xb9fa6c55c16f576cc540be9f9642e683332cd9bf#code)
- Agent ID registry it checks: `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`

**Owner permissions:** none. The contract has no owner, admin, mint, tax, pause, freeze, withdrawal or fee functions. Only the creator of a request can cancel it, and payments go straight to that creator.

## Reward receiving address

**TODO:** your BNB Chain address for the prize.

## One-line description

Split bills with friends by `.ai` name: REEP asks each friend for their share on-chain, alerts them and shows who has paid. REEP is where you ask for money; Binance AI Pro is where you pay.

## Why REEP and not just Binance AI Pro

Binance AI Pro can send BNB, but it only works in one direction. It can't ask someone to pay you, remember who owes you, or chase a group. REEP adds the request side: on-chain requests both people can trust, alerts in the payer's inbox, bill splitting between several Agent IDs, and a record of who has paid. Payments are still approved in Binance AI Pro or the payer's own wallet.

## How REEP uses Agent ID

REEP turns Agent ID into the identity behind payments between people and agents on BNB Smart Chain.

1. **The contract requires it.** `ReepRequests.create` and `ReepRequests.pay` both call `balanceOf` on the Agent ID registry and revert for wallets without an Agent ID. The check runs on-chain on every create and pay, not only in the website.
2. **Payments by name.** A requester enters their own `.ai` name and, optionally, the friend they're asking to pay. REEP resolves each name on-chain for that payment and shows a shortened address.
3. **Identity for private chat.** REEP Messages ties an inbox to an Agent ID wallet with an EIP-712 signature. Friends can find each other by `.ai` name only if they opt in, and messages are encrypted end to end in the browser.
4. **Split a bill.** Enter a total and up to 10 friends' `.ai` names. REEP resolves each name, creates one on-chain request per friend for an equal share from a single Binance AI Pro hand-off, alerts each friend, and shows who has paid. Every split brings several Agent ID wallets to the contract.
5. **Requests inside chat.** **Request payment** in a chat creates an on-chain REEP request. Once it confirms, the friend gets an alert and pays it through the contract. Each request involves two Agent ID wallets on-chain: the creator and the payer.

## How it works

1. Choose your Agent ID in REEP.
2. Create a request for an amount of BNB, optionally naming a friend. Approve it in Binance AI Pro or a browser wallet.
3. Share the link, or let REEP alert your friend in Messages.
4. Your friend opens the link and approves the exact payment in their own wallet. The contract checks their Agent ID and pays you directly.
5. Both sides check the receipt on-chain in REEP.

## Safety and rule compliance

- **No confirmation bypass.** REEP only prepares unsigned transactions. Its Binance AI Pro prompts ask for a preview and say not to sign or execute anything. Each owner approves each transaction themselves.
- **No QR-code or pairing-code login, and no sessions that place orders.** Messages sign-in is an EIP-712 signature. The session cookie only opens the encrypted inbox and can't sign, move funds or place orders.
- **No unauthorized transfers.** There are no scheduled or automatic transfers and nothing bundled into a payment. Swap approvals are for the exact amount, never unlimited.
- **No credential collection.** REEP never asks for seed phrases, private keys, API secrets or pairing codes.
- **No name-to-wallet lookup.** Addresses found from a name are shortened. Balances and staking positions appear only for a wallet you've connected or signed in to Messages with. The assistant refuses name lookups.
- **Branding.** The project, website and contract don't use "Binance" or "BNB" in their names.
- **No promised returns.** Trading screens show risk warnings, and REEP never trades for anyone.
- **Abuse limits.** Payment requests reach only accepted friends, with up to 20 a day. Users can remove and block contacts. Messaging, sign-in and the AI assistant are rate-limited.

## Demo flow for judges (about 2 minutes)

No wallet set up? Watch the 60-second walkthrough first: https://reep-axm.pages.dev/#demo (example data, no money moves). New users follow https://reep-axm.pages.dev/#start.

1. Open https://reep-axm.pages.dev/#split and enter your Agent ID.
2. Split 0.0003 BNB between you and two friends' `.ai` names, then tap **Prepare split**. Each friend's share is 0.0001 BNB.
3. Tap **Copy & open Binance AI Pro**, paste once, and confirm both requests. REEP spots each one on-chain, marks it **Requested, alert sent**, and alerts your friends in their inbox.
4. As each friend, open the alert or the link from **Share**, and pay with Binance AI Pro without typing a name: Binance AI Pro fills in its own Agentic Wallet. A browser wallet works too. The contract checks their Agent ID.
5. Back on the split, tap **Check who paid** to see **Paid ✓** next to each friend, with every payer recorded on-chain.
6. For a single request, use **Request payment**, or **Request payment** inside a Messages chat.

## Materials

- **TODO:** a short demo video link.
- **TODO:** an X post with #BinanceWalletHackathon and #AgenticWallet (for the community prize).
