import { messagesRequest } from "./messages.mjs";
import { invoiceActions, invoiceId, invoiceNumber } from "./invoice.mjs";
import { resolveAgentId } from "./flow.mjs";
import { addAgenticPreview, agenticAddress, agenticIdentity, agenticPreviewPrompt, readAgenticName, saveAgenticAddress } from "./agentic.mjs";
import { onWalletAccount, selectedProvider } from "./wallet.mjs";
import { MAINNET, rpc, checkDeployment, confirmAction, formatBNB, prepareAction, readRequest, shortAddress, toWei } from "./chain.mjs";
import { REEP_CONTRACT, REEP_INVOICE_CONTRACT } from "./deployment.mjs";
import { watchNextTransaction } from "./watch.mjs";
import { browserOption } from "./approval-options.mjs";

export function mountOnchain() {
    const el = id => document.getElementById("chain-" + id);
    const report = message => { el("status").textContent = message; };
    const createContract = REEP_INVOICE_CONTRACT;
    const lookupVersion = el("invoice-version");
    el("invoice-version-row").hidden = !createContract;
    if (createContract) lookupVersion.value = "designated";
    const sender = el("sender");
    const linkWallet = el("link-wallet");
    const linkReviewedWallet = el("link-reviewed-wallet");
    const controls = [...el("workspace").querySelectorAll("button")];
    const agenticPreview = addAgenticPreview(el("wallet-note"), "Option 1 · Binance AI Pro (recommended)");
    el("wallet-option").before(agenticPreview.details);
    agenticPreview.details.open = true;
    el("sender").required = false;
    const createButton = el("create").querySelector("button[type=submit]");
    createButton.textContent = "Create request";
    const verified = new Set();
    let busy = false;
    let pendingSharedRequest = false;
    let review;
    let watcher;
    let submittedHash;
    let receiptUrl;
    let confirmedHash;
    let intendedPayer;
    let displayedRequest;
    let payWatch;

    const manualCopy = document.createElement("details");
    append(manualCopy, "summary", "Show unsigned transaction JSON");
    const transactionJson = append(manualCopy, "textarea", "");
    transactionJson.readOnly = true;
    transactionJson.rows = 4;
    transactionJson.style.width = "100%";
    transactionJson.setAttribute("aria-label", "Unsigned transaction JSON");
    el("copy").parentElement.after(manualCopy);

    function syncSender() {
        const linked = agenticIdentity();
        sender.value = linked;
        sender.readOnly = Boolean(linked);
        updateWalletLinks();
        renderRequest();
    }

    function updateWalletLinks() {
        const saved = agenticAddress();
        const linkedId = agenticIdentity();
        const selected = sender.value.trim().toLowerCase();
        const reviewed = review?.transaction.from.toLowerCase();
        for (const [button, address] of [[linkWallet, selected === linkedId ? saved : selected], [linkReviewedWallet, reviewed]]) {
            const linked = Boolean(saved && saved === address);
            button.textContent = linked ? "Agentic Wallet linked" : "Link Agentic Wallet";
            button.disabled = busy || Boolean(linkedId) || !address;
        }
    }

    function syncControls() {
        for (const control of controls) control.disabled = busy;
        for (const control of el("request").querySelectorAll("button")) control.disabled = busy;
        createButton.disabled = busy || !createContract;
        el("approve").disabled = busy || Boolean(submittedHash);
        updateWalletLinks();
    }

    async function run(action) {
        if (busy) return;
        busy = true;
        syncControls();
        try {
            await action();
        } catch (error) {
            report(error.code === 4001 ? "Wallet confirmation cancelled." : error.message || "The action could not be completed.");
        } finally {
            busy = false;
            syncControls();
            if (pendingSharedRequest) {
                pendingSharedRequest = false;
                openSharedRequest();
            }
        }
    }

    function append(parent, tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        parent.append(node);
        return node;
    }

    function link(parent, label, href) {
        const node = append(parent, "a", label);
        node.href = href;
        return node;
    }

    async function verifyContract(contract) {
        if (!verified.has(contract)) {
            await checkDeployment(contract);
            verified.add(contract);
        }
    }

    function renderRequest() {
        clearInterval(payWatch);
        if (!displayedRequest) return;
        const {request:current, contract, restricted} = displayedRequest;
        const now = Date.now() / 1000;
        const box = el("request");
        box.replaceChildren();
        append(box, "h3", "Invoice #" + invoiceNumber(current.id));
        append(box, "p", formatBNB(current.amount) + " BNB");
        const recipient = append(box, "p", "Requested by " + shortAddress(current.recipient));
        void readAgenticName(current.recipient).then(name => {
            if (name && recipient.isConnected) recipient.textContent = "Requested by " + name + " · " + shortAddress(current.recipient);
        }).catch(() => {});
        append(box, "p", restricted ? "Designated payer: " + shortAddress(current.designatedPayer) : "Legacy request. REEP has retired payment for this contract.");
        append(box, "p", "Expires: " + new Date(current.expiry * 1000).toLocaleString());
        append(box, "p", current.payer ? "Paid" : current.closed ? "Cancelled" : current.expiry <= now ? "Expired" : "Awaiting payment");
        const wallet = agenticAddress();
        if (!current.closed && !wallet && restricted && current.expiry > now) {
            quickPay(box, current, contract);
        } else if (!current.closed && !wallet && current.expiry > now) {
            append(box, "p", "Link your Agent ID to take action on this invoice.");
        }
        for (const kind of invoiceActions(current, wallet, now)) {
            const button = append(box, "button", kind === "pay" ? "Pay " + formatBNB(current.amount) + " BNB" : "Review cancellation");
            button.type = "button";
            button.className = "secondary";
            button.disabled = busy;
            button.addEventListener("click", () => run(async () => {
                const fresh = await readRequest(contract, current.id, rpc, restricted);
                await startAction(kind, {request:fresh, contract, restricted});
            }));
        }
    }

    // Shared links use the payer recorded on-chain, and REEP watches for settlement.
    function quickPay(box, current, contract) {
        append(box, "p", "Open Binance AI Pro with the Agentic Wallet designated for this invoice.");
        const anchor = append(box, "div", "");
        const pay = addAgenticPreview(anchor, "Pay " + formatBNB(current.amount) + " BNB with Binance AI Pro");
        pay.details.open = true;
        pay.setCommand(agenticPreviewPrompt({from: current.designatedPayer, to: contract, value: "0x" + current.amount.toString(16), data: "0xc290d691" + current.id.toString(16).padStart(64, "0")}));
        pay.setWaiting("Waiting for your payment in Binance AI Pro. This updates by itself.");
        const other = append(box, "p", "Using MetaMask or another browser wallet? Tap Use Agent ID at the top right first.");
        other.className = "approve-note";
        payWatch = setInterval(async () => {
            if (displayedRequest?.request.id !== current.id || displayedRequest.contract !== contract) { clearInterval(payWatch); return; }
            try {
                const fresh = await readRequest(contract, current.id, rpc, true);
                if (displayedRequest?.request.id !== current.id || displayedRequest.contract !== contract) return;
                if (!fresh.closed && fresh.expiry > Date.now() / 1000) return;
                clearInterval(payWatch);
                displayedRequest = {...displayedRequest, request: fresh};
                renderRequest();
                report(fresh.payer ? "Paid ✓ Invoice #" + invoiceNumber(fresh.id) + " is settled on-chain." : fresh.closed ? "This request was cancelled." : "This invoice expired.");
                if (fresh.closed) void messagesRequest("payment-settle", {kind: "invoice", id: fresh.id.toString()}).catch(() => {});
            } catch { /* Try again on the next tick. */ }
        }, 4000);
    }

    async function loadRequest(restricted = lookupVersion.value === "designated", id = invoiceId(el("id").value)) {
        displayedRequest = undefined;
        clearInterval(payWatch);
        el("request").replaceChildren();
        const contract = restricted ? REEP_INVOICE_CONTRACT : REEP_CONTRACT;
        if (!contract) throw Error("Designated-payer invoices are awaiting mainnet activation.");
        await verifyContract(contract);
        const request = await readRequest(contract, id, rpc, restricted);
        displayedRequest = {request, contract, restricted};
        lookupVersion.value = restricted ? "designated" : "legacy";
        el("id").value = invoiceNumber(request.id);
        renderRequest();
        report("Invoice read from BNB Smart Chain.");
        if (request.closed) {
            void messagesRequest("payment-settle", {kind: restricted ? "invoice" : "request", id: id.toString()}).catch(() => {});
        }
    }

    async function startAction(kind, data) {
        await verifyContract(data.contract);
        const provider = selectedProvider();
        const identity = agenticIdentity() || sender.value.trim();
        if (!identity) throw Error("Enter your Agent ID.");
        const signer = await resolveAgentId(identity, rpc);
        if (kind === "create" && data.intendedPayer?.address === signer.address) {
            throw Error("Choose a payer different from your own wallet.");
        }

        const accounts = kind !== "cancel" && provider
            ? await provider.request({method: "eth_accounts"}) : [];
        const direct = accounts?.[0]?.toLowerCase() === signer.address;
        await showReview(kind, data, signer);
        el("approve").hidden = false;
        void walletOption.refresh();
        agenticPreview.details.open = !direct;
        if (direct) await submitToWallet(provider);
        else watchForApproval(review);
    }

    // After approval in Binance AI Pro, REEP spots the transaction on-chain, so no hash needs pasting.
    function watchForApproval(action) {
        watcher?.stop();
        agenticPreview.setWaiting("Waiting for your approval in Binance AI Pro. This updates by itself.");
        watcher = watchNextTransaction(action.transaction.from, async hash => {
            if (review !== action || submittedHash) return true;
            try { await confirmAction(action, hash); } catch { return false; }
            agenticPreview.setWaiting("Found it. Checking the receipt…");
            el("hash").value = hash;
            const check = () => busy ? setTimeout(check, 500) : run(() => checkReceipt(hash));
            check();
            return true;
        }, {onGiveUp: () => {
            agenticPreview.setWaiting("");
            if (review === action && !submittedHash) report("Paste the transaction hash below to check the receipt.");
        }});
        report("Approve it in Binance AI Pro. REEP is watching BNB Smart Chain and updates here by itself once it's confirmed.");
    }

    async function showReview(kind, data, signer) {
        watcher?.stop();
        if (submittedHash && review) {
            const prior = await confirmAction(review, submittedHash);
            if (prior.state === "pending") throw Error("Check the pending transaction before preparing another action.");
        }
        const from = signer.address;
        review = await prepareAction({from, kind, ...data});
        review.agentId = signer.name;
        intendedPayer = kind === "create" ? data.intendedPayer : undefined;
        transactionJson.value = JSON.stringify({chainId: 56, ...review.transaction});
        agenticPreview.setCommand(agenticPreviewPrompt(review.transaction));
        manualCopy.open = false;
        submittedHash = undefined;
        confirmedHash = undefined;
        el("hash").readOnly = false;
        receiptUrl = undefined;
        el("receipt-link").replaceChildren();
        el("notification-status").replaceChildren();
        el("hash").value = "";
        const details = el("details");
        details.replaceChildren();
        const fields = {
            Action: {create:"Create request",pay:"Pay request",cancel:"Cancel request"}[kind],
            Wallet: shortAddress(from),
            Contract: review.transaction.to,
            Recipient: data.request?.recipient ?? from,
            "Request amount": formatBNB(data.amount ?? data.request.amount) + " BNB",
            "Amount sent in this transaction": formatBNB(review.transaction.value) + " BNB",
            "Gas estimate": BigInt(review.gas).toString() + " gas units",
            Expiry: new Date((data.expiry ?? data.request.expiry) * 1000).toISOString()
        };
        if (signer.name) fields["Your Agent ID"] = signer.name;
        if (intendedPayer) {
            fields["Designated payer"] = intendedPayer.name
                ? intendedPayer.name + " · " + shortAddress(intendedPayer.address) : shortAddress(intendedPayer.address);
            fields["Payment access"] = "Only the designated payer can pay.";
        }
        for (const [label, value] of Object.entries(fields)) {
            append(details, "dt", label);
            append(details, "dd", value);
        }
        el("review").hidden = false;
        updateWalletLinks();
        report("Review the details first. Copy the unsigned request for Binance AI Pro, then check the receipt here after approval.");
        el("review").scrollIntoView({block: "nearest"});
    }

    function receiptLink(hash) {
        if (receiptUrl === hash) return;
        receiptUrl = hash;
        const node = link(el("receipt-link"), "View transaction on BscScan", "https://bscscan.com/tx/" + hash);
        node.target = "_blank";
        node.rel = "noopener noreferrer";
    }

    function linkAddress(value) {
        if (agenticIdentity()) return;
        return run(async () => {
            const persisted = await saveAgenticAddress(value);
            report(persisted ? "Agentic Wallet linked on this device. Approve transactions through your wallet."
                : "Agentic Wallet linked until this page closes. Approve transactions through your wallet.");
        });
    }
    sender.addEventListener("input", updateWalletLinks);
    linkWallet.addEventListener("click", () => linkAddress(sender.value.trim()));
    linkReviewedWallet.addEventListener("click", () => {
        if (review?.agentId) linkAddress(review.agentId);
    });
    addEventListener("reep-agentic-address", syncSender);
    syncSender();

    el("create").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (!createContract) throw Error("Designated-payer invoices are awaiting mainnet activation.");
            const amount = toWei(el("amount").value.trim());
            const payer = el("payer").value.trim().toLowerCase();
            if (!payer) throw Error("Enter the designated payer’s Agent ID.");
            const destination = await resolveAgentId(payer, rpc);
            await startAction("create", {contract: createContract, restricted: true,
                amount, intendedPayer: destination, expiry: Math.floor(Date.now() / 1000) + 86400});
        });
    });
    el("lookup").addEventListener("submit", event => {
        event.preventDefault();
        run(loadRequest);
    });

    async function submitToWallet(provider) {
        if (!review || submittedHash || !provider?.request) throw Error("Use a compatible browser wallet or copy the review to your external wallet.");
        // Obtain chain and account without modifying wallet controls.
        const [chain, accounts] = await Promise.all([
            provider.request({method: "eth_chainId"}), provider.request({method: "eth_accounts"})
        ]);
        if (BigInt(chain) !== BigInt(MAINNET)) throw Error("Select BNB Smart Chain mainnet in your wallet.");
        if (accounts?.[0]?.toLowerCase() !== review.transaction.from.toLowerCase()) throw Error("The selected wallet does not match the review.");
        report("Review and confirm this transaction in your wallet.");
        const hash = await provider.request({method: "eth_sendTransaction", params: [review.transaction]});
        submittedHash = hash;
        el("hash").readOnly = true;
        el("hash").value = hash;
        receiptLink(hash);
        report("Submitted. Waiting for confirmation on BNB Smart Chain.");
        pollReceipt(review, hash);
    }

    function pollReceipt(action, hash, attempts = 12) {
        setTimeout(() => {
            if (review !== action || submittedHash !== hash || confirmedHash === hash) return;
            if (busy) {
                pollReceipt(action, hash, attempts);
                return;
            }
            run(async () => {
                const state = await checkReceipt(hash);
                if (state === "pending" && attempts > 1) pollReceipt(action, hash, attempts - 1);
            });
        }, 2500);
    }

    const walletOption = browserOption({ button: el("approve"), note: el("wallet-note"),
        onApprove: () => run(() => submitToWallet(selectedProvider())),
        getReview: () => review && { from: review.transaction.from, name: review.agentId || shortAddress(review.transaction.from) } });
    onWalletAccount(() => void walletOption.refresh());
    el("copy").addEventListener("click", async () => {
        if (!review || busy) return;
        const copiedReview = review;
        manualCopy.open = true;
        report("You can select the unsigned transaction JSON and copy it manually.");
        try {
            await navigator.clipboard.writeText(transactionJson.value);
            if (review === copiedReview && !busy) report("Transaction details copied. Use wallet confirmation to review any submission.");
        } catch {
            if (review === copiedReview && !busy) report("Automatic copy is unavailable. Select and copy the unsigned transaction JSON above.");
        }
    });
    async function notifyPayer(hash, payer) {
        const status = el("notification-status");
        status.textContent = "Sending payment notification…";
        try {
            const result = await messagesRequest("payment-notify", {hash, payer});
            status.textContent = result.invited
                ? "Friend request sent to " + payer + ". They get this request in their inbox as soon as they accept."
                : "Payment notification sent to " + payer + ".";
        } catch (error) {
            {
                status.textContent = "The invoice is confirmed. " + error.message + " ";
            }
            const retry = append(status, "button", "Retry notification");
            retry.type = "button";
            retry.className = "secondary";
            retry.addEventListener("click", () => void notifyPayer(hash, payer), {once: true});
        }
    }

    async function checkReceipt(hash) {
        const result = await confirmAction(review, hash);
        agenticPreview.setWaiting("");
        submittedHash = hash;
        el("hash").readOnly = true;
        receiptLink(hash);
        if (result.state === "pending") {
            report("Waiting for confirmation. You can also click Check receipt.");
            return result.state;
        }
        if (result.state === "reverted") {
            confirmedHash = hash;
            report("The transaction reverted. Check the request status before trying again.");
            return result.state;
        }
        if (confirmedHash === hash) return result.state;
        const id = result.id.toString();
        const number = invoiceNumber(result.id);
        el("id").value = number;
        const share = link(el("receipt-link"), " Open shareable invoice #" + number, (review.restricted ? "#invoice-" : "#request-") + id);
        share.className = "request-share";
        const action = review.kind;
        const payer = intendedPayer;
        confirmedHash = hash;
        await loadRequest(review.restricted, result.id);
        report(action === "pay" ? "Invoice #" + number + " paid on-chain."
            : action === "cancel" ? "Invoice #" + number + " cancelled on-chain."
            : "Confirmed on-chain for invoice #" + number + ".");
        if (action === "create" && payer) {
            const openChat = append(el("receipt-link"), "button", "Open chat to share request");
            openChat.type = "button";
            openChat.className = "secondary";
            openChat.addEventListener("click", () => {
                window.dispatchEvent(new CustomEvent("reep-share-payment", {
                    detail: {peer: payer.address, peerName: payer.name, shareUrl: share.href}
                }));
            });
            await notifyPayer(hash, payer.name);
        }
        return result.state;
    }

    el("receipt").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (review) await checkReceipt(submittedHash ?? el("hash").value.trim());
        });
    });

    function openSharedRequest() {
        const match = location.hash.match(/^#(request|invoice)-(\d{1,78})$/);
        if (!match) return;
        if (busy) { pendingSharedRequest = true; return; }
        run(() => loadRequest(match[1] === "invoice", invoiceId(match[2])));
    }

    if (createContract || REEP_CONTRACT) {
        el("workspace").hidden = false;
        el("deployment").textContent = createContract
            ? "Each invoice can only be paid by its designated Agent ID wallet."
            : "New on-chain requests will open when the designated-payer contract is activated.";
        syncControls();
        addEventListener("hashchange", openSharedRequest);
        openSharedRequest();
    }
}
