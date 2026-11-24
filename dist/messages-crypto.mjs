const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function b64(bytes) {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromB64(value) {
    return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
}

function openKeyStore() {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open("reep-messaging", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("devices");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
    });
}

function storeOperation(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction("devices", mode);
        const request = operation(tx.objectStore("devices"));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error ?? request.error);
    });
}

export async function loadDevice(wallet, create = false) {
    const db = await openKeyStore();
    try {
        const existing = await storeOperation(db, "readonly", store => store.get(wallet));
        if (existing || !create) return existing;
        const generated = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
        const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", generated.publicKey);
        const device = { privateKey: generated.privateKey, publicKey: { kty, crv, x, y } };
        try {
            await storeOperation(db, "readwrite", store => store.add(device, wallet));
            return device;
        } catch (error) {
            if (error?.name !== "ConstraintError") throw error;
            return await storeOperation(db, "readonly", store => store.get(wallet));
        }
    } finally {
        db.close();
    }
}

export async function deriveThreadKey(privateKey, peerKey, wallet, peer, origin = location.origin) {
    const publicKey = await crypto.subtle.importKey("jwk", peerKey, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
    const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const context = JSON.stringify(["REEP Messages v1", origin, ...[wallet, peer].sort()]);
    const salt = await crypto.subtle.digest("SHA-256", encoder.encode(context));
    return crypto.subtle.deriveKey({
        name: "HKDF", hash: "SHA-256", salt, info: encoder.encode("REEP Messages v1 AES-GCM")
    }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

function parameters(id, sender, receiver, iv) {
    return { name: "AES-GCM", iv, additionalData: encoder.encode(JSON.stringify([id, sender, receiver])) };
}

export async function encryptMessage(key, text, sender, receiver) {
    const id = crypto.randomUUID();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(parameters(id, sender, receiver, iv), key, encoder.encode(text));
    return { id, iv: b64(iv), ciphertext: b64(ciphertext) };
}

export async function decryptMessage(key, row, receiver) {
    const plaintext = await crypto.subtle.decrypt(parameters(row.id, row.sender, receiver, fromB64(row.iv)), key,
        fromB64(row.ciphertext));
    return decoder.decode(plaintext);
}
