import { agenticAddress } from "./agentic.mjs?v=agent-id-actions-1";
import { ADDRESS, rpc } from "./chain.mjs";
import { resolvePaymentAddress } from "./flow.mjs?v=agent-id-actions-1";
import { readStakingPosition } from "./send.mjs?v=agent-id-actions-1";

export function mountDefi({ wallet, draft }) {
    const el = id => document.getElementById("defi-" + id);
    const field = el("wallet");
    const validator = el("validator");
    const form = el("position-form");
    const results = el("position");
    const actions = el("actions");
    const status = el("status");
    const submit = form.querySelector("button");
    let position;
    let revision = 0;
    function fillWallet() {
        if (!field.value) field.value = agenticAddress() || wallet() || "";
    }
    function clear() {
        revision++;
        position = undefined;
        results.hidden = actions.hidden = true;
        status.textContent = "";
        submit.disabled = false;
    }
    form.addEventListener("input", clear);
    window.addEventListener("hashchange", fillWallet);
    window.addEventListener("reep-agentic-address", fillWallet);
    fillWallet();

    form.addEventListener("submit", async event => {
        event.preventDefault();
        clear();
        const current = revision;
        submit.disabled = true;
        status.textContent = "Reading StakeHub and validator credit contracts…";
        try {
            const operator = validator.value.trim();
            if (!ADDRESS.test(operator)) throw Error("Enter a valid validator operator address.");
            const owner = await resolvePaymentAddress(field.value, rpc);
            const result = await readStakingPosition({ wallet: owner.address, validator: operator });
            if (revision !== current) return;
            position = { owner: owner.address, operator };
            results.replaceChildren();
            for (const [label, value] of [
                ["Wallet", owner.address], ["Delegated value", result.delegated + " BNB"],
                ["Queued withdrawals", result.pending.toString()], ["Claimable", result.claimAmount + " BNB"]
            ]) {
                const title = document.createElement("dt");
                const detail = document.createElement("dd");
                title.textContent = label;
                detail.textContent = value;
                results.append(title, detail);
            }
            results.hidden = actions.hidden = false;
            actions.querySelector('[data-defi-action="unstake"]').disabled = result.delegated === "0";
            actions.querySelector('[data-defi-action="claim"]').disabled = result.claimable === 0n;
            status.textContent = "Position read on BNB Smart Chain mainnet.";
        } catch (error) {
            if (revision === current) status.textContent = error.message || "Staking data is unavailable.";
        } finally {
            if (revision === current) submit.disabled = false;
        }
    });
    for (const button of actions.querySelectorAll("[data-defi-action]")) {
        button.addEventListener("click", () => {
            if (!position) return;
            draft(button.dataset.defiAction, "", position.operator);
            document.getElementById("send-agentic-address").value =
                wallet()?.toLowerCase() === position.owner ? "" : position.owner;
            location.hash = "send";
        });
    }
}
