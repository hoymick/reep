# REEP

REEP is a BNB Chain payments workspace. The first version previews an Agent ID–gated, native BNB payment request.

## Run the website

Serve `dist/` over localhost or HTTPS. From Overview, open Ask REEP, enter `Request 0.01 BNB`, create the demo request, and preview the payment. Toggle Agent ID eligibility in the preview to exercise both outcomes. The chat uses command parsing. Demo requests are local to the browser.

The wallet button requests access to a browser wallet address and uses BNB Chain's public RPC for a read-only Agent ID balance check. Live Agentic Wallet compatibility needs verification. Demo payments never send transactions.

## Contract

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks Agent ID at request creation and settlement, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

Before activating live payments, validate the end-to-end flow with an Agent ID wallet. Deploy and verify the contract on BscScan with Binance's published Agent ID contract as the constructor argument, then wire the site to the verified deployment. Hackathon on-chain participation must come from real Agent ID wallets.

## Activate on-chain payments

1. Open REEP at `#deploy` to review the reproducible deployment artifact for `contracts/ReepRequests.sol`. The build uses Solidity v0.8.35+commit.47b9dedd, Shanghai and 200 optimizer runs. Download the standard JSON input from that page for BscScan verification.
2. Connect the deploying wallet to BNB Smart Chain mainnet (chain ID 56). Review the estimated fee and approve the deployment in the wallet. Check the deployment hash in REEP to confirm successful creation and exact deployed bytecode. The constructor argument is Binance's published Agent ID contract, `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`.
3. Verify the deployed source and constructor argument on BscScan. REEP has no admin, owner withdrawal, or fee controls. Request creators alone can cancel open requests. Creates and payments require Agent ID. Payments settle directly to the request creator.
4. Put the verified deployment address in `dist/deployment.mjs` and publish. The interface checks chain ID and the configured Agent ID binding before preparing actions.
5. Test with two different Agent ID wallets. Create a low-value request, share its link, then pay from the second wallet. Each wallet owner reviews and approves separately. Confirm the original transaction hash against the REEP receipt and contract events. Also check rejection without Agent ID.

The browser path uses the injected wallet. For external Agentic Wallets, REEP can export exact reviewed transaction details and verify a supplied hash. Use an external signing path only if it requires the wallet owner to confirm the specific transaction. Agentic Wallet signing compatibility has yet to be checked with real Agent ID wallets. No web pairing or wallet secrets are required by REEP.

## Porti feature parity

| Area | REEP status |
| --- | --- |
| Workspace, appearance, draggable companion, clear chat | Available. Chat is rule-based and drafts commands locally. Model inference, image input and Porti's embedded tools remain to be implemented. |
| Wallet and identity | Browser wallet connection, native BNB balance and read-only Agent ID. Wallet-authenticated profiles, roles and X linking remain to be implemented. |
| Payments and receipts | Mainnet review, shareable request lookup, wallet confirmation handoff and receipt matching implemented. Mainnet contract deployment, verification and real wallet acceptance are pending. Demo remains available. |
| Watchlist and research | Local watches, BscScan links, GeckoTerminal pool search and hourly charts, and limited contract evidence. Indexed activity, comprehensive risk indicators and recurring alerts remain to be implemented. |
| Other transaction workflows | Direct wallet transfers, swaps, cross-chain delivery, staking and onramp need BNB-compatible providers, separate reviews and settlement verification. |
| Apps and social | BscScan and Agent ID resource links. App adapters and pins, private friends, groups and media need implementation and deployment. |
| Care and Phone Pocket | Need BNB-specific contracts and acceptance flows. Any phone flow must preserve user confirmation for each asset action. |
| Porti-specific key storage | REEP needs a wallet-owned equivalent that does not collect private keys or pairing credentials. |
