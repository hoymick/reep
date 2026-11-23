# REEP

REEP is a BNB Chain payments workspace. It uses Agent ID to gate native BNB payment requests on BNB Smart Chain mainnet.

## Run the website

Serve `dist/` over localhost or HTTPS. Open Ask REEP to draft a payment request or use On-chain payments to look up an existing request. The wallet screen reads the connected wallet’s BNB balance and Agent ID using the mainnet RPC. Transaction controls require the verified mainnet contract to be configured.

## Contract

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks Agent ID at request creation and settlement, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

Before activating live payments, validate the end-to-end flow with an Agent ID wallet. Deploy and verify the contract on BscScan with Binance's published Agent ID contract as the constructor argument, then wire the site to the verified deployment. Hackathon on-chain participation must come from real Agent ID wallets.

## Activate on-chain payments

1. Open REEP at `#deploy` to review the reproducible deployment artifact for `contracts/ReepRequests.sol`. The build uses Solidity v0.8.35+commit.47b9dedd, Shanghai and 200 optimizer runs. Download the standard JSON input from that page for BscScan verification.
2. Connect the deploying wallet to BNB Smart Chain mainnet (chain ID 56). Review the estimated fee and approve the deployment in the wallet. Check the deployment hash in REEP to confirm successful creation and exact deployed bytecode. The constructor argument is Binance's published Agent ID contract, `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`.
3. Verify the deployed source and constructor argument on BscScan. REEP has no admin, owner withdrawal, or fee controls. Request creators alone can cancel open requests. Creates and payments require Agent ID. Payments settle directly to the request creator.
4. Put the verified deployment address in `dist/deployment.mjs` and publish. The interface checks chain ID and the configured Agent ID binding before preparing actions.
5. Test with two different Agent ID wallets. Create a low-value request, share its link, then pay from the second wallet. Each wallet owner reviews and approves separately. Confirm the original transaction hash against the REEP receipt and contract events. Also check rejection without Agent ID.

The browser path uses the wallet selected in REEP’s picker. REEP supports EIP-6963 discovery and a fallback for older injected wallets. On mobile, users can copy the REEP URL and open it inside their wallet’s browser. For external Agentic Wallets, REEP can export exact reviewed transaction details and verify a supplied hash. Use an external signing path only if it requires the wallet owner to confirm the specific transaction. Agentic Wallet signing compatibility has yet to be checked with real Agent ID wallets. No web pairing or wallet secrets are required by REEP.

## Porti feature parity

| Area | REEP status |
| --- | --- |
| Workspace, appearance, draggable companion, clear chat | Available. Chat is rule-based and drafts commands locally. Model inference, image input and Porti's embedded tools remain to be implemented. |
| Wallet and identity | Browser wallet connection, native BNB balance and read-only Agent ID. Wallet-authenticated profiles, roles and X linking remain to be implemented. |
| Payments and receipts | Mainnet review, shareable request lookup, wallet confirmation handoff and receipt matching implemented. Mainnet contract deployment, verification and real wallet acceptance are pending. |
| Watchlist and research | Local watches, BscScan links, GeckoTerminal pool search and hourly charts, and limited contract evidence. Indexed activity, comprehensive risk indicators and recurring alerts remain to be implemented. |
| Other transaction workflows | Direct BNB and token transfers have wallet review and receipt checks on mainnet. Funded browser acceptance is pending. PancakeSwap V2 direct BNB-to-token quotes and wallet reviews are available. Funded swap acceptance, reverse and multihop routes, cross-chain delivery and onramp remain pending. Native StakeHub delegation is available with an explicit wallet review. Funded staking acceptance and in-app exits remain pending. |
| Apps and social | Searchable app catalog, local pins, REEP tools and native delegation and an official BNB staking exit handoff. Further read-only adapters, private friends, groups and media remain pending. |
| Care and Phone Pocket | Need BNB-specific contracts and acceptance flows. Any phone flow must preserve user confirmation for each asset action. |
| Porti-specific key storage | REEP needs a wallet-owned equivalent that does not collect private keys or pairing credentials. |
