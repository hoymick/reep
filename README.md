# REEP

REEP is a BNB Chain payments workspace. The first version previews an Agent ID–gated, native BNB payment request.

## Run the website

Serve `dist/` over localhost or HTTPS. From Overview, open Ask REEP, enter `Request 0.01 BNB`, create the demo request, and preview the payment. Toggle Agent ID eligibility in the preview to exercise both outcomes. The chat uses command parsing. Demo requests are local to the browser.

The wallet button requests access to a browser wallet address and uses BNB Chain's public RPC for a read-only Agent ID balance check. Live Agentic Wallet compatibility needs verification. Demo payments never send transactions.

## Contract

`contracts/ReepRequests.sol` is a Solidity contract for direct native BNB settlement. The contract checks Agent ID at request creation and settlement, requires exact payment, and supports expiry, cancellation, and one-time payment. It has no owner controls or fees.

Before activating live payments, validate the end-to-end flow with an Agent ID wallet. Deploy and verify the contract on BscScan with Binance's published Agent ID contract as the constructor argument, then wire the site to the verified deployment. Hackathon on-chain participation must come from real Agent ID wallets.
