const maxInvoiceNumber = (1n << 256n) - 1n;

export function invoiceId(input) {
    const match = /^#?(\d{1,78})$/.exec(input.trim());
    if (!match) throw Error("Enter an invoice number, such as 00001.");
    const id = BigInt(match[1]);
    if (id === 0n || id > maxInvoiceNumber) throw Error("Enter a valid invoice number.");
    return id;
}

export function invoiceNumber(id) {
    return id.toString().padStart(5, "0");
}

export function invoiceActions(invoice, wallet, now = Date.now() / 1000) {
    if (!wallet || invoice.closed) return [];
    if (wallet.toLowerCase() === invoice.recipient.toLowerCase()) return ["cancel"];
    if (invoice.expiry <= now || (invoice.designatedPayer && wallet.toLowerCase() !== invoice.designatedPayer.toLowerCase())) return [];
    return ["pay"];
}
