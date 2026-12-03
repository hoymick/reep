# REEP

REEP is a BNB Chain payments workspace. It uses Agent ID to gate native BNB payment requests on BNB Smart Chain mainnet.

## Live mainnet deployment

- [Open REEP](https://reep-axm.pages.dev)
- [Verified ReepRequests source on BscScan](https://bscscan.com/address/0xb9fa6c55c16f576cc540be9f9642e683332cd9bf#code)
- [Paid Request #2 (Binance AI Pro)](https://reep-axm.pages.dev/#request-2) and its [successful mainnet payment](https://bscscan.com/tx/0x0912359d708c3f14ce2080d8d06c26ab0c92c24d217285fe57611b04d59479bb)
- [Paid Request #1](https://reep-axm.pages.dev/#request-1) and its [successful mainnet payment](https://bscscan.com/tx/0x43322a181018dffbec707ecc4fe91274019e97288f074509e6f14037b801f9f2)

Two distinct Agent ID wallets created and paid Request #1 for 0.0000001 BNB on BNB Smart Chain mainnet (chain ID 56). The payment emitted `RequestPaid` and the request records the payer on-chain.

## Current release

- [Wallet](https://reep-axm.pages.dev/#wallet) shows the selected Binance Agentic Wallet, its Agent ID status and BNB balance. The header opens Wallet when an Agentic Wallet is selected. Browser extensions are available under **Browser wallet options**.
- [On-chain payments](https://reep-axm.pages.dev/#onchain) uses registered `.ai` Agent IDs for the signing wallet and the optional person you are asking to pay. REEP resolves the names on BNB Smart Chain and shows the addresses during review. Any eligible wallet with the request link can pay.
- [Send](https://reep-axm.pages.dev/#send) uses registered `.ai` names for the sender and for BNB and token recipients. Each transfer requires wallet review and approval.
- [Messages](https://reep-axm.pages.dev/#messages) lists saved conversations with unread counts and displays a new-message pop-up when REEP is open and visible. Chats have **Send BNB** and **Request payment** shortcuts. After confirming a request receipt, you can share the request link in an accepted friend's chat or copy the link to share elsewhere.

Mainnet Agent ID resolution, the live inbox and the request form were verified. Local tests covered two-wallet encrypted messaging, unread counts, the in-app alert and opening its chat. Named payment review was tested with simulated RPC responses. A funded payment through the new named-recipient flow is still pending.

## Use an Agentic Wallet

Open [Wallet](https://reep-axm.pages.dev/#wallet) and enter your registered `.ai` Agent ID. REEP checks the registration on BNB Smart Chain and remembers your selection on this device. Your Binance wallet tool handles signing and each transaction approval.

Payment requests, transfers, swaps, delegation, unstaking, and claims prepare unsigned transaction details. Open **Review in Binance AI Pro**, copy the preview request, and paste it into your own Binance AI Pro chat. Sign in there to the same Agentic Wallet. Review the exact transaction and explicitly approve it before execution. Paste the transaction hash into REEP to check the receipt. Compatible browser wallets can also sign when connected to the reviewed account.

Open [Cross-chain delivery](https://reep-axm.pages.dev/#bridge) to get a NEAR Intents quote for BNB to native ETH on Base, Arbitrum One, or Ethereum. REEP binds the quote to the exact source, destination, refund address and amount. A read-only mainnet BNB-to-Base quote and simulated validation passed. Funded deposit and destination settlement remain to be verified.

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
- [DeFi](https://reep-axm.pages.dev/#defi) shows a wallet’s delegated BNB, queued withdrawals and claimable BNB for a validator. It links to PancakeSwap V2 quotes, native staking reviews and NEAR Intents bridge quotes. Transactions still require explicit wallet approval. Funded swap, staking and bridge settlement remain to be verified.

## BNB memecoins

- [BNB Memecoins](https://reep-axm.pages.dev/#memecoins) uses Four.meme for movers, new launches, bonding-curve progress, volume and graduated feeds. Switch between table and grid, search by name or symbol, or open a token by BNB Smart Chain contract address. When Four.meme is unavailable, REEP labels and shows BNB pool data from GeckoTerminal. Pool results do not include Four.meme bonding-curve stages.
- Open a token for GeckoTerminal USD candlesticks and volume at 1-minute, 5-minute, hourly and daily intervals where indexed. The open chart refreshes every minute while REEP is visible and retains the last successful series if a refresh fails. Copy a token link or draft it in an accepted friend’s private chat. Use Ask REEP for GoPlus risk indicators or Watchlist to save a token and set an optional USD price target. Price alerts use GeckoTerminal prices and check once per minute when automatic checks are enabled and REEP is visible.
- Buy and sell shortcuts open PancakeSwap V2 previews for supported pools. Bonding-curve trading and token creation open Four.meme. If a PancakeSwap V2 quote fails, REEP explains whether the chain check failed and links to Four.meme when it finds a pool there. No trade is submitted from the discovery page.

## Run the website

Serve `dist/` over localhost or HTTPS. Open Ask REEP to draft a payment request or use On-chain payments to look up an existing request. The wallet screen reads the connected wallet’s BNB balance and Agent ID using the mainnet RPC. The live site uses the verified mainnet deployment.

## Contract

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks the creator’s Agent ID when a request is created and the payer’s Agent ID when it is paid, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

REEP displays invoice numbers padded to five digits, for example `00001`. Lookup accepts padded and unpadded numbers, and existing payment links use the original on-chain ID. A linked Agent ID is needed to act. The creator can cancel an open request and any other eligible Agent ID holder can pay it before expiry.

`contracts/ReepInvoices.sol` is the proposed designated-payer contract. It records the payer at creation, restricts payment to that wallet, and keeps reads public. The app supports both contracts. Use [the designated-payer deployment review](https://reep-axm.pages.dev/?deploy=invoices#deploy) to estimate gas, approve deployment in a BNB Smart Chain wallet, check the receipt, and download the BscScan verification input. After verifying the source, set `REEP_INVOICE_CONTRACT` in `dist/deployment.mjs` and publish. New invoices will use the designated-payer contract, and links to original payment requests will continue to open their original contract.

## Reproduce the mainnet deployment

1. Open REEP at `#deploy` to review the reproducible deployment artifact for `contracts/ReepRequests.sol`. The build uses Solidity v0.8.35+commit.47b9dedd, Shanghai and 200 optimizer runs. Download the standard JSON input from that page for BscScan verification.
2. Connect the deploying wallet to BNB Smart Chain mainnet (chain ID 56). Review the estimated fee and approve the deployment in the wallet. Check the deployment hash in REEP to confirm successful creation and exact deployed bytecode. The constructor argument is Binance's published Agent ID contract, `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`.
3. Verify the deployed source and constructor argument on BscScan. REEP has no admin, owner withdrawal, or fee controls. Request creators alone can cancel open requests. Creates and payments require Agent ID. Payments settle directly to the request creator.
4. Put the verified deployment address in `dist/deployment.mjs` and publish. The interface checks chain ID and the configured Agent ID binding before preparing actions.
5. Test with two different Agent ID wallets. Create a low-value request, share its link, then pay from the second wallet. Each wallet owner reviews and approves separately. Confirm the original transaction hash against the REEP receipt and contract events. Also check rejection without Agent ID.

Create request and Pay each open one transaction approval when the connected browser wallet matches the action address. REEP checks the result automatically. REEP supports EIP-6963 discovery and older injected wallets. For Binance Agentic Wallets using external signing, REEP exports unsigned transaction details and verifies the resulting transaction hash. Each wallet owner reviews and authorizes their own transaction in their wallet tool.

## Porti feature parity

| Area | REEP status |
| --- | --- |
| Workspace, appearance, draggable companion, clear chat | Available. Ask REEP and mini chat prepare wallet-owned drafts for payments, transfers, swaps, staking exits, token checks, and watches. Explicit USD-priced BNB payment commands can resolve a .ai recipient in the BNB mainnet registry and show the rounded BNB amount before wallet review. Model-backed text answers are live. Image input remains pending. |
| Wallet and identity | Public Agentic Wallet address selection and on-chain Agent ID checks work independently of browser-wallet connection. Messages has wallet-authenticated profiles. Roles and X linking remain pending. |
| Payments and receipts | Mainnet deployment and verified source are live. An Agentic Wallet creation and payment were confirmed on-chain. Connected browser wallet approval and automatic receipt checks were tested with a simulated provider. |
| Watchlist and research | Local watches record observed native BNB balance and token supply changes, with optional minute-by-minute checks while REEP is visible. Memecoins provides GeckoTerminal candlestick charts and Four.meme discovery. Ask REEP uses GoPlus risk indicators and GeckoTerminal market data. Indexed activity, broader security coverage and background alert delivery remain pending. |
| Other transaction workflows | Direct BNB and token transfers have wallet review and receipt checks on mainnet. Funded browser acceptance is pending. PancakeSwap V2 supports BNB-to-token and token-to-BNB reviews, comparing direct and two-pool quotes through Binance-Peg USDT when available. Token-to-BNB uses a separate, exact-amount router approval when allowance is insufficient. Read-only mainnet quotes and simulated approval and receipt tests passed. Funded swap acceptance and onramp remain pending. Cross-chain delivery has a bounded NEAR Intents integration and a verified read-only quote. Native StakeHub delegation, unstaking, and claims use explicit wallet reviews and check matching on-chain receipt events. Funded staking and exit acceptance remain pending. |
| Apps and social | Searchable app catalog, local pins, REEP tools and native delegation and an official BNB staking exit handoff. Private friends and encrypted direct messages are live. Further read-only adapters, groups and media remain pending. |
| Care and Phone Pocket | Need BNB-specific contracts and acceptance flows. Any phone flow must preserve user confirmation for each asset action. |
| Porti-specific key storage | REEP needs a wallet-owned equivalent that does not collect private keys or pairing credentials. |

## Agentic Wallet balances

Wallet shows the selected address’s native BNB balance on BNB Smart Chain. For other tokens, open Binance AI Pro and ask it to show your Agentic Wallet token balances.

## Private messages

After both inboxes are set up, invite a friend by their opted-in Agent ID. Once they accept, either person can send encrypted messages. Opening a conversation clears its unread badge. Notifications appear while REEP is open and visible. Each chat has **Remove friend** and **Block**. A blocked person can't message you, invite you or request payments from you. Incoming friend requests can also be blocked.

Payment requests and invoice alerts reach only accepted friends, and each profile can send 20 payment requests a day. Payment pop-ups name the person asking. Messages are limited to 30 a minute per profile, and sign-in requests to 20 per connection every 10 minutes.

An accepted chat can carry a BNB payment request. It expires after 24 hours and prepares a direct BNB transfer for review in Binance AI Pro. For an invoice with a public on-chain ID and status, create an invoice under **On-chain payments** and share its link in the chat.

Messages use browser-generated P-256 device keys and AES-GCM encryption. The API stores encrypted messages and delivery metadata in the existing `REEP_DB` D1 binding and initializes its messaging tables on first use. A messaging profile stays paired to the browser that created its encryption key. If that browser is no longer available, sign in on the new browser and choose **Reset inbox on this browser**. The reset needs the wallet's signature, keeps friends, signs out other browsers, and makes earlier messages unreadable.

Run `npm test` on Node 24+ to test the bidirectional exchange, signature replay rejection, and access controls.

## Security headers

`dist/_headers` sets a Content Security Policy, blocks framing and adds other standard headers on Cloudflare Pages. If you add a new external API, image host or font, add it to the policy.
