# REEP

**Split bills with friends by Agent ID. REEP is where you ask for money; Binance AI Pro is where you pay.**

Ate together? Type the total and your friends' `.ai` names. REEP asks each friend for their share on-chain, alerts them in their inbox, and shows who has paid. Binance AI Pro can send BNB, but it can't ask anyone to pay you, remember who owes you, or split a bill. You can also request BNB from a single `.ai` name.

- **No setup to see it:** [60-second demo](https://reep-axm.pages.dev/#demo) with example data. New users start at [Start here](https://reep-axm.pages.dev/#start).
- **Friends pay from a link:** the invoice records the designated wallet, so a forwarded link cannot be used to pay from a different wallet.
- **Not friends yet?** REEP sends a friend request and delivers the alert once they accept.
- **Your splits are saved,** with a Share button per friend and Check who paid.

REEP is a payments workspace for Agent ID holders on BNB Smart Chain. You ask a friend for BNB by their `.ai` name, they pay through the REEP contract, and you both see the result on-chain. Encrypted chat between Agent IDs sits next to it, so requests, links and receipts stay in one place. Every transaction is reviewed and approved by its owner in their own wallet.

## Live mainnet deployment

- [Open REEP](https://reep-axm.pages.dev)
- [Verified ReepRequests source on BscScan](https://bscscan.com/address/0xb9fa6c55c16f576cc540be9f9642e683332cd9bf#code)
- [Paid Request #2 (Binance AI Pro)](https://reep-axm.pages.dev/#request-2) and its [successful mainnet payment](https://bscscan.com/tx/0x0912359d708c3f14ce2080d8d06c26ab0c92c24d217285fe57611b04d59479bb)
- [Paid Request #1](https://reep-axm.pages.dev/#request-1) and its [successful mainnet payment](https://bscscan.com/tx/0x43322a181018dffbec707ecc4fe91274019e97288f074509e6f14037b801f9f2)

## How REEP uses Agent ID

- **In the contract.** `ReepRequests` calls `balanceOf` on the Agent ID registry (`0x60b9262456de011f7d15a54cdd8c48baaa8b022f`) when a request is created and again when it is paid. Wallets without an Agent ID can do neither.
- **Payments by name.** You name the person you're asking to pay, or the person you're sending to, by their `.ai` Agent ID. REEP resolves it on-chain for that payment only and shows a shortened address.
- **Identity in Messages.** Your inbox is tied to your Agent ID wallet by an EIP-712 signature. Friends find each other by `.ai` name only if they opt in.
- **Requests in chat.** **Request payment** in a chat creates an on-chain REEP request. After it confirms, your friend gets an alert and pays it through the contract.

## Safety

- Every transaction is approved by its owner in their wallet or in Binance AI Pro. REEP prepares unsigned transactions and preview prompts that ask for no execution.
- There are no QR-code or pairing-code logins, and REEP never asks for seed phrases, private keys, API secrets or pairing codes.
- The Messages session cookie only opens your encrypted inbox. It can't sign, move funds or place orders.
- Token approvals are for the exact amount of a swap, never unlimited.
- The contracts are open source and verified, with no owner, admin, fee, pause or withdrawal controls.
- REEP isn't a name-to-wallet lookup. Addresses found from a name are shortened, and balances and staking positions appear only for a wallet you've connected or signed in to Messages with.
- Trading screens show risk warnings. REEP never trades for you and promises no returns.

## Current release

- [On-chain payments](https://reep-axm.pages.dev/#onchain): once designated-payer invoices are activated, name a registered Agent ID and share the link. The contract accepts payment only from that wallet before expiry.
- [Messages](https://reep-axm.pages.dev/#messages): encrypted chat between Agent IDs, with **Send BNB** and **Request payment** in each chat, unread counts and in-app alerts.
- [Send](https://reep-axm.pages.dev/#send): send BNB or tokens to a `.ai` name, with wallet review and receipt checks.
- [Wallet](https://reep-axm.pages.dev/#wallet): choose your Agentic Wallet by Agent ID or connect a browser wallet.
- Extras: PancakeSwap V2 swaps, native BNB staking, a NEAR Intents bridge, token research, memecoin discovery and a watchlist.

## Use an Agentic Wallet

Open [Wallet](https://reep-axm.pages.dev/#wallet) and enter your registered `.ai` Agent ID. REEP checks the registration on BNB Smart Chain and remembers your selection on this device. Your Binance wallet tool handles signing and each transaction approval.

Payment requests, transfers, swaps, delegation, unstaking, and claims prepare unsigned transaction details. Open **Review in Binance AI Pro** and choose **Copy & open Binance AI Pro**, then paste the request into your own Binance AI Pro chat, signed in to the same Agentic Wallet. Review the exact transaction and explicitly approve it. REEP watches BNB Smart Chain for the next transaction from your wallet, checks that it matches the review, and shows the receipt by itself, so there is no hash to paste back. Pasting the hash still works if the page was closed while you approved. Compatible browser wallets can also sign when connected to the reviewed account.

Open [Cross-chain delivery](https://reep-axm.pages.dev/#bridge) to get a NEAR Intents quote for BNB to native ETH on Base, Arbitrum One, or Ethereum. REEP binds the quote to the exact source, destination, refund address and amount.

### Open REEP Messages with Binance AI Pro

1. Open [REEP Messages](https://reep-axm.pages.dev/#messages) in your usual browser and enter your Agent ID.
2. Choose **Copy sign-in request** and paste it into your Binance AI Pro chat for preview.
3. Review the REEP Messages sign-in for your wallet and the REEP website. Explicitly approve only that sign-in and request the completed signature JSON. This sends no BNB.
4. Paste the completed signature into the same REEP tab. Your inbox opens after verification. Copy a fresh request if it expires.

## Model-backed chat

Ask REEP and the mini chat use IBM Granite through Cloudflare Workers AI for general questions. Existing interactive guides, wallet address checks, action drafts, and approvals use REEP’s deterministic workflows. The assistant cannot sign or submit anything.

The production Pages project uses the `AI` binding and a dedicated D1 database named `reep-data`, bound as `REEP_DB`. Apply `migrations/0001_ai_usage.sql` and `migrations/0002_rate_limits.sql` before running the endpoint in a new environment. The endpoint allows 100 model requests per UTC day across the deployment and 10 per visitor connection. It stores daily usage counts and a hashed connection identifier, never the IP address itself. Chat context stays in the open page and is cleared with Clear chat.

## Ask REEP and DeFi

- [Ask REEP](https://reep-axm.pages.dev/#assistant) supports `BNB price`, `price 0x…`, `check token 0x…` and `staking position`. Market and security results come from live providers. General text questions use Workers AI.
- [DeFi](https://reep-axm.pages.dev/#defi) shows a wallet’s delegated BNB, queued withdrawals and claimable BNB for a validator. It links to PancakeSwap V2 quotes, native staking reviews and NEAR Intents bridge quotes. Transactions still require explicit wallet approval.

## Memecoins

- [Memecoins](https://reep-axm.pages.dev/#memecoins) shows a risk warning and uses Four.meme for movers, new launches, bonding-curve progress, volume and graduated feeds. Switch between table and grid, search by name or symbol, or open a token by BNB Smart Chain contract address. When Four.meme is unavailable, REEP labels and shows BNB pool data from GeckoTerminal. Pool results do not include Four.meme bonding-curve stages.
- Open a token for GeckoTerminal USD candlesticks and volume at 1-minute, 5-minute, hourly and daily intervals where indexed. The open chart refreshes every minute while REEP is visible and retains the last successful series if a refresh fails. Copy a token link or draft it in an accepted friend’s private chat. Use Ask REEP for GoPlus risk indicators or Watchlist to save a token and set an optional USD price target. Price alerts use GeckoTerminal prices and check once per minute when automatic checks are enabled and REEP is visible.
- Buy and sell shortcuts open PancakeSwap V2 previews for supported pools. Bonding-curve trading and token creation open Four.meme. If a PancakeSwap V2 quote fails, REEP explains whether the chain check failed and links to Four.meme when it finds a pool there. No trade is submitted from the discovery page.

## Run the website

Serve `dist/` over localhost or HTTPS. Open Ask REEP to draft a payment request or use On-chain payments to look up an existing request. The wallet screen reads the connected wallet’s BNB balance and Agent ID using the mainnet RPC. The live site uses the verified mainnet deployment.

## Contract

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks the creator’s Agent ID when a request is created and the payer’s Agent ID when it is paid, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

REEP displays invoice numbers padded to five digits, for example `00001`. Lookup accepts padded and unpadded numbers, and existing payment links use the original on-chain ID. A linked Agent ID is needed to act. The creator can cancel an open request and any other eligible Agent ID holder can pay it before expiry.

`contracts/ReepInvoices.sol` records the designated payer at creation, restricts payment to that wallet, and keeps reads public. New requests and split shares use this contract after activation. Use [the designated-payer deployment review](https://reep-axm.pages.dev/?deploy=invoices#deploy) to estimate gas, approve deployment in a BNB Smart Chain wallet, check the receipt, and download the BscScan verification input. After verifying the source, set `REEP_INVOICE_CONTRACT` in `dist/deployment.mjs` and publish. Original payment links remain available for lookup, and their creators can cancel unpaid requests from REEP. The original contract is immutable and still accepts payments directly according to its original rules.

## Reproduce the mainnet deployment

1. Open REEP at `#deploy` to review the reproducible deployment artifact for `contracts/ReepRequests.sol`. The build uses Solidity v0.8.35+commit.47b9dedd, Shanghai and 200 optimizer runs. Download the standard JSON input from that page for BscScan verification.
2. Connect the deploying wallet to BNB Smart Chain mainnet (chain ID 56). Review the estimated fee and approve the deployment in the wallet. Check the deployment hash in REEP to confirm successful creation and exact deployed bytecode. The constructor argument is Binance's published Agent ID contract, `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`.
3. Verify the deployed source and constructor argument on BscScan. REEP has no admin, owner withdrawal, or fee controls. Request creators alone can cancel open requests. Creates and payments require Agent ID. Payments settle directly to the request creator.
4. Put the verified deployment address in `dist/deployment.mjs` and publish. The interface checks chain ID and the configured Agent ID binding before preparing actions.
5. Test with two different Agent ID wallets. Create a low-value request, share its link, then pay from the second wallet. Each wallet owner reviews and approves separately. Confirm the original transaction hash against the REEP receipt and contract events. Also check rejection without Agent ID.

Create request and Pay each open one transaction approval when the connected browser wallet matches the action address. REEP checks the result automatically. REEP supports EIP-6963 discovery and older injected wallets. For Binance Agentic Wallets using external signing, REEP exports unsigned transaction details and verifies the resulting transaction hash. Each wallet owner reviews and authorizes their own transaction in their wallet tool.

## Agentic Wallet balances

Wallet shows the native BNB balance once you've connected that wallet in your browser or signed in to Messages with its Agent ID. For other tokens, open Binance AI Pro and ask it to show your Agentic Wallet token balances.

## Private messages

After both inboxes are set up, invite a friend by their opted-in Agent ID. Once they accept, either person can send encrypted messages. Opening a conversation clears its unread badge. Notifications appear while REEP is open and visible. Each chat has **Remove friend** and **Block**. A blocked person can't message you, invite you or request payments from you. Incoming friend requests can also be blocked.

Payment requests and invoice alerts reach only accepted friends, and each profile can send 20 payment requests a day. Payment pop-ups name the person asking. Messages are limited to 30 a minute per profile, and sign-in requests to 20 per connection every 10 minutes.

**Request payment** in a chat opens On-chain payments with the amount and your friend's Agent ID filled in. You approve the request in your wallet. Once it confirms, your friend gets an alert and pays through the REEP contract. Requests sent before this change still work until they expire.

Messages use browser-generated P-256 device keys and AES-GCM encryption. The API stores encrypted messages and delivery metadata in the existing `REEP_DB` D1 binding and initializes its messaging tables on first use. A messaging profile stays paired to the browser that created its encryption key. If that browser is no longer available, sign in on the new browser and choose **Reset inbox on this browser**. The reset needs the wallet's signature, keeps friends, signs out other browsers, and makes earlier messages unreadable.

Run `npm test` on Node 24+ to test the bidirectional exchange, signature replay rejection, and access controls.

## Security headers

`dist/_headers` sets a Content Security Policy, blocks framing and adds other standard headers on Cloudflare Pages. If you add a new external API, image host or font, add it to the policy.
