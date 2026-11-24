import { selectedProvider, walletForReview } from "./wallet.mjs";
import { MAINNET, checkDeployment, confirmAction, formatBNB, prepareAction, readRequest, requestId, toWei } from "./chain.mjs";
import { REEP_CONTRACT } from "./deployment.mjs";

export function mountOnchain() {
    const el = id => document.getElementById("chain-" + id);
    const report = message => { el("status").textContent = message; };
    const contract = REEP_CONTRACT;
    const controls = [...el("workspace").querySelectorAll("button")];
    let verified = false;
    let busy = false;
    let review;
    let submittedHash;
    let receiptUrl;

    const manualCopy = document.createElement("details");
    append(manualCopy, "summary", "Show unsigned transaction JSON");
    const transactionJson = append(manualCopy, "textarea", "");
    transactionJson.readOnly = true;
    transactionJson.rows = 4;
    transactionJson.style.width = "100%";
    transactionJson.setAttribute("aria-label", "Unsigned transaction JSON");
    el("copy").parentElement.after(manualCopy);

    function syncControls() {
        for (const control of controls) control.disabled = busy;
        for (const control of el("request").querySelectorAll("button")) control.disabled = busy;
        el("approve").disabled = busy || Boolean(submittedHash);
    }

    async function run(action) {
        if (busy) return;
        busy = true;
        syncControls();
        try {
            if (!verified) {
                await checkDeployment(contract);
                verified = true;
            }
            await action();
        } catch (error) {
            report(error.code === 4001 ? "Wallet confirmation cancelled." : error.message || "The action could not be completed.");
        } finally {
            busy = false;
            syncControls();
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

    async function loadRequest() {
        const current = await readRequest(contract, requestId(el("id").value.trim()));
        const expired = current.expiry <= Date.now() / 1000;
        const box = el("request");
        box.replaceChildren();
        append(box, "h3", "Request #" + current.id);
        append(box, "p", formatBNB(current.amount) + " BNB");
        append(box, "p", "Recipient: " + current.recipient);
        append(box, "p", current.payer ? "Paid" : current.closed ? "Cancelled" : expired ? "Expired" : "Awaiting payment");
        if (!current.closed) {
            for (const kind of expired ? ["cancel"] : ["pay", "cancel"]) {
                const button = append(box, "button", kind === "pay" ? "Review payment" : "Review cancellation");
                button.type = "button";
                button.className = "secondary";
                button.addEventListener("click", () => run(async () => {
                    if (!el("sender").reportValidity()) {
                        report("Enter your wallet address in the Create a request panel first.");
                        return;
                    }
                    const fresh = await readRequest(contract, current.id);
                    await showReview(kind, {request: fresh});
                }));
            }
        }
        report("Request read from BNB Smart Chain.");
    }

    async function showReview(kind, data) {
        if (submittedHash && review) {
            const prior = await confirmAction(review, submittedHash);
            if (prior.state === "pending") throw Error("Check the pending transaction before preparing another action.");
        }
        const from = el("sender").value.trim();
        review = await prepareAction({contract, from, kind, ...data});
        transactionJson.value = JSON.stringify({chainId: 56, ...review.transaction});
        manualCopy.open = false;
        submittedHash = undefined;
        el("hash").readOnly = false;
        receiptUrl = undefined;
        el("receipt-link").replaceChildren();
        el("hash").value = "";
        const details = el("details");
        details.replaceChildren();
        const fields = {
            Action: {create:"Create request",pay:"Pay request",cancel:"Cancel request"}[kind],
            Wallet: from,
            Contract: contract,
            Recipient: data.request?.recipient ?? from,
            "Request amount": formatBNB(data.amount ?? data.request.amount) + " BNB",
            "Amount sent in this transaction": formatBNB(review.transaction.value) + " BNB",
            "Gas estimate": BigInt(review.gas).toString() + " gas units",
            Expiry: new Date((data.expiry ?? data.request.expiry) * 1000).toISOString()
        };
        for (const [label, value] of Object.entries(fields)) {
            append(details, "dt", label);
            append(details, "dd", value);
        }
        el("review").hidden = false;
        report("Check the review before approving in your wallet.");
        el("review").scrollIntoView({block: "nearest"});
    }

    function receiptLink(hash) {
        if (receiptUrl === hash) return;
        receiptUrl = hash;
        const node = link(el("receipt-link"), "View transaction on BscScan", "https://bscscan.com/tx/" + hash);
        node.target = "_blank";
        node.rel = "noopener noreferrer";
    }

    el("connect").addEventListener("click", () => run(async () => {
        const {account} = await walletForReview();
        el("sender").value = account;
        report("Wallet address selected.");
    }));

    el("create").addEventListener("submit", event => {
        event.preventDefault();
        run(() => showReview("create", {amount: toWei(el("amount").value.trim()), expiry: Math.floor(Date.now()/1000)+86400}));
    });
    el("lookup").addEventListener("submit", event => {
        event.preventDefault();
        run(loadRequest);
    });

    el("approve").addEventListener("click", () => run(async () => {
        const provider = selectedProvider();
        if (!review || submittedHash || !provider?.request) throw Error("Use a compatible browser wallet or copy the review to your external wallet.");
        // Obtain chain and account without modifying wallet controls.
        const [chain, accounts] = await Promise.all([
            provider.request({method: "eth_chainId"}), provider.request({method: "eth_accounts"})
        ]);
        if (BigInt(chain) !== BigInt(MAINNET)) throw Error("Select BNB Smart Chain mainnet in your wallet.");
        if (accounts?.[0]?.toLowerCase() !== review.transaction.from.toLowerCase()) throw Error("The selected wallet does not match the review.");
        const hash = await provider.request({method: "eth_sendTransaction", params: [review.transaction]});
        submittedHash = hash;
        el("hash").readOnly = true;
        el("hash").value = hash;
        report("Submitted. Check the receipt to verify the outcome before trying again.");
    }));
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
    el("receipt").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (!review) return;
            const hash = submittedHash ?? el("hash").value.trim();
            const result = await confirmAction(review, hash);
            submittedHash = hash;
            el("hash").readOnly = true;
            receiptLink(hash);
            if (result.state === "pending") {
                report("No confirmed receipt yet. Check again before submitting another transaction.");
                return;
            }
            if (result.state === "reverted") {
                report("The transaction reverted. Check the request status before you prepare a new review.");
                return;
            }
            const id = result.id.toString();
            el("id").value = id;
            await loadRequest();
            report("Confirmed on-chain for request #" + id + ".");
            const share = link(el("receipt-link"), " Open shareable request #" + id, "#request-" + id);
            share.className = "request-share";
        });
    });

    function openSharedRequest() {
        const match = location.hash.match(/^#request-([1-9]\d{0,77})$/);
        if (!contract || !match) return;
        el("id").value = match[1];
        run(loadRequest);
    }

    if (contract) {
        el("workspace").hidden = false;
        el("deployment").textContent = "Review and confirm each action in your wallet. BNB gas fees apply.";
        addEventListener("hashchange", openSharedRequest);
        openSharedRequest();
    }
}
