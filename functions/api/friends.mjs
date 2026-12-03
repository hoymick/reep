export function pair(wallet, peer) {
    return wallet < peer ? [wallet, peer] : [peer, wallet];
}

export async function areFriends(db, wallet, peer) {
    const [first, second] = pair(wallet, peer);
    return Boolean(await db.prepare("SELECT 1 FROM msg_friends WHERE first_wallet = ? AND second_wallet = ? AND accepted = 1")
        .bind(first, second).first());
}
