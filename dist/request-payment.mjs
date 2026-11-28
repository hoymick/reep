import { ADDRESS, toWei } from "./chain.mjs";

export const DIRECT_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function directPaymentData(id) {
    if (!DIRECT_REQUEST_ID.test(id ?? "")) throw Error("Invalid payment request.");
    // "REEP" and a version byte, followed by the request's 16-byte UUID.
    return "0x5245455001" + id.replaceAll("-", "").toLowerCase();
}

export function directPaymentTransaction(payment, from) {
    if (!ADDRESS.test(from ?? "") || !ADDRESS.test(payment.sender ?? "")) {
        throw Error("The payment wallet or recipient is unavailable.");
    }
    if (from.toLowerCase() === payment.sender.toLowerCase()) throw Error("Choose a wallet other than the requester’s.");
    return {from, to: payment.sender, value: "0x" + toWei(payment.amount).toString(16),
        data: directPaymentData(payment.invoice_id)};
}
