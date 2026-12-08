import { selectedProvider, switchToMainnet, walletForReview } from "./wallet.mjs";
import { ADDRESS, HASH, MAINNET, checkDeployment, formatBNB, rpc } from "./chain.mjs";

export function mountDeployment() {
    const el = id => document.getElementById("deploy-" + id);
    const status = text => { el("status").textContent = text; };
    const invoices = new URLSearchParams(location.search).get("deploy") === "invoices";
    const artifactPath = invoices ? "deploy-invoices/" : "deploy/";
    const storageKey = invoices ? "reep.invoice-deployment.v1" : "reep.deployment.v1";
    if (invoices) {
        el("heading").textContent = "Deploy designated-payer invoices";
        el("verification-input").href = artifactPath + "standard-input.json";
        el("verification-guide").textContent = "Verify with Solidity Standard JSON Input and compiler v0.8.30+commit.73712a01 on BscScan. REEP can use the new contract after its verified address is configured.";
    }
    let artifact;
    let review;
    let busy = false;
    let submittedHash;
    let pendingUnknown = false;

    try {
        const stored = localStorage.getItem(storageKey);
        if (HASH.test(stored ?? "")) {
            submittedHash = stored;
            el("hash").value = stored;
            el("hash").readOnly = true;
        } else if (stored === "unknown") pendingUnknown = true;
    } catch {
        // The current page still retains the submission state.
    }

    function lockSubmission(value) {
        try { localStorage.setItem(storageKey, value); } catch { /* Keep the in-page lock. */ }
    }

    function clearSubmissionLock() {
        localStorage.removeItem(storageKey);
        pendingUnknown = false;
        review = undefined;
        el("no-transaction").checked = false;
        el("details").hidden = true;
    }

    function updateControls() {
        el("prepare").disabled = busy || Boolean(submittedHash) || pendingUnknown;
        el("send").disabled = busy || !review || Boolean(submittedHash) || pendingUnknown;
        el("check").disabled = busy;
        el("recovery").hidden = !pendingUnknown || Boolean(submittedHash);
        el("retry").disabled = busy || !pendingUnknown || Boolean(submittedHash) || !el("no-transaction").checked;
    }

    async function loadArtifact() {
        if (!artifact) {
            const response = await fetch(artifactPath + "artifact.json", {signal: AbortSignal.timeout(12000)});
            if (!response.ok) throw Error("Deployment artifact is unavailable.");
            artifact = await response.json();
            if (!/^0x(?:[0-9a-f]{2})+$/i.test(artifact.input) || !/^0x(?:[0-9a-f]{2})+$/i.test(artifact.runtime)) {
                artifact = undefined;
                throw Error("Deployment artifact is invalid.");
            }
        }
        return artifact;
    }

    async function run(action) {
        if (busy) return;
        busy = true;
        updateControls();
        try { await action(); }
        catch (error) {
            status(Number(error.code) === 4001 ? "The wallet request was cancelled." : error.message || "The deployment action could not be completed.");
        } finally {
            busy = false;
            updateControls();
        }
    }

    async function chainAccount(requestAccess) {
        const provider = requestAccess ? (await walletForReview()).provider : selectedProvider();
        if (!provider?.request) throw Error("Open this page in a browser with an injected BNB-compatible wallet.");
        if (requestAccess) {
            status("Checking the wallet network. Approve a switch to BNB Smart Chain if prompted.");
            await switchToMainnet();
            if (provider !== selectedProvider()) throw Error("The selected wallet changed. Prepare a fresh review.");
        }
        const chain = await provider.request({method: "eth_chainId"});
        if (BigInt(chain) !== BigInt(MAINNET)) throw Error("Select BNB Smart Chain mainnet in your wallet.");
        const [account] = await provider.request({method: "eth_accounts"});
        if (!ADDRESS.test(account ?? "")) throw Error("Connect the wallet that will pay the deployment fee.");
        return {account, provider};
    }

    el("prepare").addEventListener("click", () => run(async () => {
        review = undefined;
        el("details").hidden = true;
        status("Checking the connected wallet…");
        const {account} = await chainAccount(true);
        const compiled = await loadArtifact();
        const tx = {from: account, data: compiled.input, value: "0x0"};
        status("Estimating deployment gas on BNB Smart Chain…");
        const [gas, gasPrice, balance] = await Promise.all([
            rpc("eth_estimateGas", [tx]), rpc("eth_gasPrice", []), rpc("eth_getBalance", [account, "latest"])
        ]);
        const estimatedGas = BigInt(gas);
        const price = BigInt(gasPrice);
        const gasLimit = (estimatedGas * 120n + 99n) / 100n;
        const maxFee = gasLimit * price;
        el("account").textContent = account;
        el("estimate").textContent = formatBNB(estimatedGas * price) + " BNB estimated · "
            + formatBNB(maxFee) + " BNB maximum at the quoted gas price";
        el("compiler").textContent = compiled.compiler;
        el("details").hidden = false;
        if (BigInt(balance) < maxFee) throw Error("This wallet balance is below the reviewed maximum gas fee.");
        review = {...tx, gas: "0x" + gasLimit.toString(16), gasPrice};
        status("Review the estimated fee here and the final fee in your wallet.");
    }));

    el("send").addEventListener("click", () => run(async () => {
        if (!review || submittedHash || pendingUnknown) return;
        const {account, provider} = await chainAccount(false);
        if (account.toLowerCase() !== review.from.toLowerCase()) throw Error("The wallet account changed. Prepare a fresh review.");
        pendingUnknown = true;
        lockSubmission("unknown");
        let hash;
        try {
            hash = await provider.request({method: "eth_sendTransaction", params: [review]});
        } catch (error) {
            if (Number(error.code) !== 4001) throw Error("The wallet did not return a transaction hash. Check wallet activity before retrying.");
            pendingUnknown = false;
            try { localStorage.removeItem(storageKey); } catch { /* Keep the current page state. */ }
            throw error;
        }
        if (!HASH.test(hash ?? "")) throw Error("Check the wallet activity and enter the deployment hash.");
        pendingUnknown = false;
        submittedHash = hash;
        lockSubmission(hash);
        el("hash").value = hash;
        el("hash").readOnly = true;
        status("Deployment submitted. Check its receipt before attempting another deployment.");
    }));

    el("receipt").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const hash = submittedHash ?? el("hash").value.trim();
            if (!HASH.test(hash)) throw Error("Enter the deployment transaction hash.");
            const compiled = await loadArtifact();
            const [receipt, tx] = await Promise.all([rpc("eth_getTransactionReceipt", [hash]), rpc("eth_getTransactionByHash", [hash])]);
            if (!receipt || !tx) return status("No confirmed receipt yet. Check the same hash again.");
            if (tx.to !== null || tx.input?.toLowerCase() !== compiled.input.toLowerCase()
                || receipt.transactionHash?.toLowerCase() !== hash.toLowerCase()
                || BigInt(tx.value) !== 0n) throw Error("This transaction does not match the REEP deployment.");
            if (receipt.status === "0x0") {
                submittedHash = undefined;
                pendingUnknown = false;
                review = undefined;
                el("hash").readOnly = false;
                try { localStorage.removeItem(storageKey); } catch { /* Keep the current page state. */ }
                return status("The deployment reverted. Review the wallet activity before preparing another deployment.");
            }
            const address = receipt.contractAddress;
            if (receipt.status !== "0x1" || !ADDRESS.test(address ?? "")) throw Error("No successful contract creation was found.");
            const code = await rpc("eth_getCode", [address, "latest"]);
            if (code?.toLowerCase() !== compiled.runtime.toLowerCase()) throw Error("Deployed bytecode does not match REEP.");
            await checkDeployment(address);
            submittedHash = hash;
            pendingUnknown = false;
            lockSubmission(hash);
            el("hash").readOnly = true;
            el("contract-address").textContent = address;
            el("explorer").href = "https://bscscan.com/address/" + address + "#code";
            el("confirmed").hidden = false;
            status("Deployment confirmed. Verify the source on BscScan before activating payments.");
        });
    });

    el("no-transaction").addEventListener("change",updateControls);
    el("retry").addEventListener("click", () => {
        if (busy || !pendingUnknown || submittedHash || !el("no-transaction").checked) return;
        try {
            clearSubmissionLock();
            status("Ready to estimate gas again. No new transaction has been sent.");
        } catch {
            status("Browser storage prevented resetting the attempt. Check your browser’s storage settings.");
        }
        updateControls();
    });

    if (submittedHash) status("Check the receipt for the submitted deployment using the hash above.");
    else if (pendingUnknown) status("REEP did not receive a deployment hash. Check your wallet activity to recover the attempt.");
    updateControls();
}
