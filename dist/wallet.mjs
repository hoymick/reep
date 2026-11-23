import { ADDRESS, MAINNET } from "./chain.mjs";

const providers = new Map();
const boundProviders = new WeakSet();
const listeners = new Set();
const networkListeners = new Set();
let active;
let pending;
let connecting = false;

export function selectedProvider() {
    return active?.provider;
}

export function selectedWalletName() {
    return active?.name;
}

export function onWalletNetwork(listener) {
    networkListeners.add(listener);
}

export function onWalletAccount(listener) {
    listeners.add(listener);
}

function notify(account) {
    for (const listener of listeners) listener(account);
}

function providerName(provider) {
    if (provider.isTrust || provider.isTrustWallet) return "Trust Wallet";
    if (provider.isBinance || provider.isBinanceWallet) return "Binance Wallet";
    if (provider.isOKXWallet || provider.isOkxWallet) return "OKX Wallet";
    if (provider.isCoinbaseWallet) return "Coinbase Wallet";
    if (provider.isMetaMask) return "MetaMask";
    return "Browser wallet";
}

function addProvider(provider, name, announced = false) {
    if (!provider || typeof provider.request !== "function") return;
    const previous = providers.get(provider);
    if (previous?.announced) return;
    providers.set(provider,{provider,name,announced});
}

function findProviders() {
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const legacy = window.ethereum;
    const injected = [window.trustwallet?.ethereum, window.BinanceChain, window.okxwallet];
    if (Array.isArray(legacy?.providers) && legacy.providers.length) injected.push(...legacy.providers);
    else injected.push(legacy);
    for (const provider of injected) {
        if (provider) addProvider(provider,providerName(provider));
    }
}

function bindAccountUpdates(provider) {
    if (boundProviders.has(provider)) return;
    boundProviders.add(provider);
    provider.on?.("accountsChanged", accounts => {
        if (selectedProvider() === provider) notify(ADDRESS.test(accounts?.[0] ?? "") ? accounts[0] : undefined);
    });
    provider.on?.("chainChanged", chainId => {
        if (selectedProvider() === provider) {
            for (const listener of networkListeners) listener(chainId);
        }
    });
    provider.on?.("disconnect", () => {
        if (selectedProvider() !== provider) return;
        active = undefined;
        notify(undefined);
    });
}

function render() {
    const dialog = document.getElementById("wallet-picker");
    if (!dialog?.open || connecting) return;
    const list = document.getElementById("wallet-options");
    list.replaceChildren();
    const options = new Map();
    for (const entry of providers.values()) {
        const key = entry.name.toLowerCase();
        const existing = options.get(key);
        if (!existing || (!existing.announced && entry.announced)) options.set(key,entry);
    }
    document.getElementById("wallet-none").hidden = Boolean(options.size);
    for (const entry of options.values()) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.textContent = entry.name;
        button.addEventListener("click", () => connectEntry(entry));
        list.append(button);
    }
}

async function connectEntry(entry) {
    if (connecting || !pending) return;
    connecting = true;
    const request = pending;
    const dialog = document.getElementById("wallet-picker");
    const status = document.getElementById("wallet-picker-status");
    const list = document.getElementById("wallet-options");
    for (const button of list.querySelectorAll("button")) button.disabled = true;
    status.textContent = "Open " + entry.name + " and approve the connection.";
    try {
        const accounts = await entry.provider.request({method:"eth_requestAccounts"});
        if (!ADDRESS.test(accounts?.[0] ?? "")) throw Error("Unlock the wallet and select an account.");
        if (pending !== request) return;
        active = entry;
        bindAccountUpdates(entry.provider);
        notify(accounts[0]);
        pending = undefined;
        dialog.close();
        request.resolve({provider:entry.provider,account:accounts[0]});
    } catch (error) {
        if (pending !== request) return;
        status.textContent = error.code === 4001 ? "Connection declined. Choose a wallet to try again."
            : error.code === -32002 ? "A connection request is already open. Check your wallet."
            : "Connection failed. Unlock your wallet and try again.";
    } finally {
        connecting = false;
        render();
    }
}

export function chooseWallet() {
    if (pending) return pending.promise;
    const dialog = document.getElementById("wallet-picker");
    document.getElementById("wallet-picker-status").textContent = "";
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    pending = {promise,resolve};
    dialog.showModal();
    findProviders();
    render();
    return promise;
}

export async function walletForReview() {
    const provider = selectedProvider();
    if (provider) {
        const [account] = await provider.request({method:"eth_accounts"});
        if (ADDRESS.test(account ?? "")) return {provider,account};
    }
    const session = await chooseWallet();
    if (!session) throw Object.assign(Error("Wallet connection cancelled."),{code:4001});
    return session;
}

export async function switchToMainnet() {
    const provider = selectedProvider();
    if (!provider) throw Error("Connect a wallet first.");
    if (BigInt(await provider.request({method:"eth_chainId"})) === BigInt(MAINNET)) return;
    try {
        await provider.request({method:"wallet_switchEthereumChain",params:[{chainId:MAINNET}]});
    } catch (error) {
        if (error.code !== 4902) throw error;
        await provider.request({method:"wallet_addEthereumChain",params:[{
            chainId:MAINNET,chainName:"BNB Smart Chain",nativeCurrency:{name:"BNB",symbol:"BNB",decimals:18},
            rpcUrls:["https://bsc-dataseed.bnbchain.org"],blockExplorerUrls:["https://bscscan.com"]
        }]});
        await provider.request({method:"wallet_switchEthereumChain",params:[{chainId:MAINNET}]});
    }
}

export function mountWalletPicker() {
    const dialog = document.getElementById("wallet-picker");
    const status = document.getElementById("wallet-picker-status");
    window.addEventListener("eip6963:announceProvider", event => {
        const {provider,info} = event.detail ?? {};
        if (!info || typeof info.name !== "string" || !info.name.trim()) return;
        addProvider(provider,info.name.trim().slice(0,60),true);
        render();
    });
    dialog.addEventListener("close", () => {
        if (dialog.open) return;
        const request = pending;
        pending = undefined;
        request?.resolve(null);
    });
    document.getElementById("wallet-copy-site").addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(location.origin + location.pathname + location.hash);
            status.textContent = "REEP link copied. Open it inside your wallet’s browser.";
        } catch {
            status.textContent = "Copy REEP’s address from your browser’s address bar.";
        }
    });
    findProviders();
}
