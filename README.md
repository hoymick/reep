# REEP

REEP is a BNB Chain payments workspace. It uses Agent ID to gate native BNB payment requests on BNB Smart Chain mainnet.

## Live mainnet deployment

- [Open REEP](https://reep-axm.pages.dev)
- [Verified ReepRequests source on BscScan](https://bscscan.com/address/0xb9fa6c55c16f576cc540be9f9642e683332cd9bf#code)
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

Payment requests, transfers, swaps, delegation, unstaking, and claims can prepare an unsigned Binance CLI preview. Review each action in your own paired Binance CLI, authorize it yourself, then paste its transaction hash into REEP to verify the receipt. Browser-wallet signing remains available for compatible wallets.

Open [Cross-chain delivery](https://reep-axm.pages.dev/#bridge) to get a NEAR Intents quote for BNB to native ETH on Base, Arbitrum One, or Ethereum. REEP binds the quote to the exact source, destination, refund address and amount. A read-only mainnet BNB-to-Base quote and simulated validation passed. Funded deposit and destination settlement remain to be verified.

### Set up Binance Agentic Wallet on Windows

#### 1. Install Node.js and the Binance CLI

Download the LTS Windows Installer (`.msi`) and run it with the default options, including npm and Add to PATH. Close Windows Terminal completely after installation and open a fresh PowerShell window. [Download Node.js](https://nodejs.org/en/download).

Run these checks one at a time. Continue when both print version numbers.

```powershell
node -v
npm.cmd -v
```

Install Binance’s Agentic Wallet CLI and check that PowerShell can find it. [Binance Agentic Wallet CLI package](https://www.npmjs.com/package/@binance/agentic-wallet).

```powershell
npm.cmd install -g @binance/agentic-wallet
baw.cmd --version
```

If PowerShell still can’t find `node` or `npm.cmd`, rerun the Node.js installer with Add to PATH enabled. If the Binance install succeeded but `baw.cmd` is missing, reopen PowerShell and run `npm.cmd prefix -g` to find the global install folder. If that folder contains `baw.cmd`, add the folder to your Windows user `Path` and reopen Windows Terminal.

#### 2. Pair your own wallet

```powershell
baw.cmd auth signin --json
```

Open the `urlForWeb` from your own output and scan the QR code with your Binance app. Check that the pairing code matches and approve on your phone. In PowerShell, run `baw.cmd auth verify --qrCodeId` followed by a space, the actual `qrCodeId` from your output, and ` --json`. If the QR code expires, start a fresh sign-in. [Binance pairing instructions](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/authentication.md).

Once paired, run `baw.cmd wallet address --json` and copy your own wallet address. For REEP Messages, open **Agentic Wallet → Settings → Developer Mode** in the Binance app and follow the prompts before signing. You can check whether it is active with `baw.cmd wallet settings --json`. [Binance external signing instructions](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/external-sign.md).

#### 3. Verify your wallet in REEP Messages

1. Open [REEP Messages](https://reep-axm.pages.dev/#messages) and enter your Agent ID. Tick **Let friends add me by my registered Agent ID** if you want to be found by your `.ai` name.
2. Open **Use Terminal with Binance CLI**, select **Generate sign-in command**, then select **Copy command**. On Windows, paste the command in Git Bash, where `baw --version` should work. [Git for Windows](https://git-scm.com/install/windows).
3. Review the preview and confirm it is the **REEP Messages** `MessagingSignIn` for your wallet and `https://reep-axm.pages.dev`. In PowerShell run `baw.cmd sign-message execute --requestId` followed by a space, the actual `requestId` from the preview, and ` --json`. In Git Bash use `baw` in place of `baw.cmd`.
4. If the output says `PENDING_CONFIRMATION`, approve in the Binance app. Then run `baw.cmd sign-message result --order-id` followed by a space, the returned `orderId`, and ` --json`. If the REEP sign-in or Binance preview expires, generate a fresh command in REEP and use the new `requestId`.
5. When the result says `COMPLETED` and contains a `signature`, paste the full JSON into **Completed signature result** in the same REEP tab. Select **Verify and open inbox**. Paste the signature only into REEP.
6. Once both inboxes are set up, enter your friend’s wallet address or opted-in `.ai` name in **Friends**, then click **Send friend request**. You can chat once they accept.

## Model-backed chat

Ask REEP and the mini chat use IBM Granite through Cloudflare Workers AI for general questions. Existing interactive guides, wallet address checks, action drafts, and approvals use REEP’s deterministic workflows. The assistant cannot sign or submit anything.

The production Pages project uses the `AI` binding and a dedicated D1 database named `reep-data`, bound as `REEP_DB`. Apply `migrations/0001_ai_usage.sql` before running the endpoint in a new environment. The endpoint allows 100 model requests per UTC day across the deployment and stores only daily usage counts. Chat context stays in the open page and is cleared with Clear chat.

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

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks Agent ID at request creation and settlement, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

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

## REEP Wallet Helper for macOS

After a one-time setup, the helper lets an existing Binance Agentic Wallet send native BNB from a REEP draft without typing Terminal commands per payment. It runs on the payer’s computer. REEP’s hosted site never receives the wallet session. From Send, the helper opens a local review in the same browser tab, where the payer sees their signed-in address, the recipient, exact BNB amount and estimated gas before confirming.

1. Install Node.js 22 or newer and set up `baw` with the [official Binance CLI guide](https://web3.binance.com/en/dev-docs/products/agentic-wallet/install). Complete Binance pairing and enable Developer Mode using Binance’s own flow. A computer already paired via CLI can reuse that session.
2. In a REEP payment draft, download **Get Wallet Helper for Mac**, extract the ZIP, and open **REEP Wallet Helper.app**. The Mac app is unsigned.
3. In REEP chat or a private request, choose **Use REEP Wallet Helper**. Check the local preview, then click **Confirm and send BNB**. If Binance requires app approval, finish in Binance. Use the BscScan receipt link to check a broadcast transfer.

For Ask REEP payment drafts, the updated helper returns to the chat when the transfer confirms. REEP verifies the receipt and shows **Sent successfully** with a BscScan link. Ask REEP can also read the current BNB balance of your selected wallet or a full public address. Use registered .ai names for payments and opt-in messaging.

The helper accepts native BNB sends only on BNB Smart Chain. Its local submission record prevents replaying the same draft. If Binance requests app approval, finish it in Binance and copy the hash from wallet activity. Paste it into **Verify existing payment** in the updated helper. It checks the chain receipt against the reviewed sender, recipient, exact amount and submission time. Ask REEP can also verify a matching hash through **Check payment receipt**. Check wallet activity before starting another payment if the status remains unknown. The local review cannot mark a REEP contract request paid using a direct BNB transfer.

## Reviewing payments on Windows

Open **Review transfer or use Terminal** from Ask REEP, open **Use Terminal with Binance CLI**, and choose **Copy preview command**. Use your paired Binance CLI and follow the review and execution steps provided. Incoming private requests offer the same Terminal option. Paste the submitted transaction hash into Send to verify the receipt. The Windows downloads are also available from the payment review. Choose x64 for Intel or AMD Windows PCs, or ARM64 for Windows on ARM. Extract the ZIP, open **REEP Wallet Helper.exe**, and leave its window open while using REEP. The Windows builds are unsigned and Smart App Control can block them.

### Building the Windows Wallet Helper

Build the native launcher with Python and Go. The executable includes the same local review as the Mac app and uses the existing Node.js and official Binance CLI installation on the payer’s PC.

```sh
python tools/build-windows-wallet-helper.py --arch amd64 --output build/REEP-Wallet-Helper.exe
```

The executable is an unsigned build for release testing. Use a [trusted code-signing provider](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/code-signing-for-smart-app-control) to sign and timestamp it. Verify the signature and test launch, payment preview, and receipt handoff on Windows with Smart App Control enabled before publishing. The public Windows downloads are labeled unsigned. A signed release should pass these checks before replacing them.

## Agentic Wallet balances

Wallet shows the selected address’s native BNB balance on BNB Smart Chain. Choose **View token holdings** in Wallet or ask **Show my token holdings** in Ask REEP to open the local Wallet Helper and see non-zero balances Binance reports across supported chains. Use an updated helper and a paired Binance session. The holdings view reads wallet data locally and never asks for payment approval.

## Private messages

You can request BNB in an accepted chat. Enter an amount and send the request. REEP delivers an encrypted request card and an in-app alert while the payer is signed in and REEP is visible. The payer can open the Wallet Helper to review and confirm a direct BNB Smart Chain transfer from their existing Agentic Wallet. The amount and recipient can also be copied separately. This inbox request expires after 24 hours and has no on-chain request ID. Direct transfers can be checked in the sending wallet or on BscScan.

Open **Messages** and choose **Use REEP Wallet Helper**. Approve the REEP-only sign-in in the local helper and in Binance if it asks, then the browser returns to the inbox automatically. If REEP encounters a temporary error after you sign, select **Retry opening inbox** in the same tab. If an older helper opens a payment screen during inbox sign-in, quit the running helper and open the updated copy. Downloads and the manual Terminal flow are available from Messages. After both people set up inboxes, send a friend request by an opted-in `.ai` Agent ID verified against the BNB Smart Chain registry. The recipient must accept before either can message. Opening a conversation clears its read badge. Notifications appear inside REEP while the page is open and visible.

Messages use browser-generated P-256 device keys and AES-GCM encryption. The API stores encrypted messages and delivery metadata in the existing `REEP_DB` D1 binding and initializes its messaging tables on first use. A messaging profile stays paired to the browser that created its encryption key. Preserve that browser's site data to retain access to the inbox.

Run `npm test` on Node 24+ to test the bidirectional exchange, signature replay rejection, and access controls.
