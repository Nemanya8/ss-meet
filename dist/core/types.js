/**
 * SS-Meet Core Types
 *
 * Type definitions for the WebRTC signaling system using Statement Store.
 *
 * Key design principles:
 * - Subscribe API: Real-time message delivery (replay + live updates)
 * - Store-level expiry: Statements auto-expire, no heartbeats needed
 * - Older peer offers: The peer who joined first initiates connections
 * - Single handshake channel: Offer and answer on the same channel per peer pair
 */
// ============================================================================
// Peer Sync (Gossip) Types
// ============================================================================
/**
 * Internal message prefix to distinguish peer-sync from user data
 */
export const PEER_SYNC_PREFIX = '__ss-meet__';
/**
 * Check if a data message is an internal peer-sync message
 */
export function isPeerSyncMessage(data) {
    return (typeof data === 'object' &&
        data !== null &&
        data.type === '__peer-sync__');
}
/**
 * Check if a data message is an internal screen-share message
 */
export function isScreenShareMessage(data) {
    return (typeof data === 'object' &&
        data !== null &&
        data.type === '__screen-share__');
}
// ============================================================================
// Channel Naming Functions
// ============================================================================
/**
 * Generate presence channel name for a peer
 */
export function getPresenceChannel(documentId, peerId) {
    return `${documentId}/presence/peer-${peerId}`;
}
/**
 * Generate handshake channel name for a peer pair
 * Channel is shared by both peers (offer and answer on same channel)
 * Peers are sorted alphabetically to ensure consistent channel name
 */
export function getHandshakeChannel(documentId, peerA, peerB) {
    const [first, second] = [peerA, peerB].sort();
    return `${documentId}/handshake/${first}-${second}`;
}
// ============================================================================
// Offerer Selection (Older Peer Offers)
// ============================================================================
/**
 * Determine if this peer should be the offerer for a connection.
 * The peer who joined FIRST (older timestamp) is the offerer.
 *
 * This rule ensures:
 * - Only active peers send offers (older peers are still polling/subscribed)
 * - New peers don't waste writes trying to connect to stale presences
 * - Reconnecting peers become "newer" and receive offers from existing peers
 *
 * @param myJoinTime - When I joined (my presence timestamp)
 * @param otherJoinTime - When the other peer joined (their presence timestamp)
 * @param myPeerId - My peer ID (tiebreaker)
 * @param otherPeerId - Other peer ID (tiebreaker)
 */
export function isOfferer(myJoinTime, otherJoinTime, myPeerId, otherPeerId) {
    // Older peer (lower timestamp) is the offerer
    if (myJoinTime !== otherJoinTime) {
        return myJoinTime < otherJoinTime;
    }
    // Tiebreaker: lower peerId offers (for simultaneous joins)
    return myPeerId < otherPeerId;
}
// ============================================================================
// Utility Functions
// ============================================================================
/**
 * Generate a random peer ID
 */
export function generatePeerId() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < 16; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}
/**
 * Calculate expiry value for statement store
 * Upper 32 bits: expiration timestamp in seconds since UNIX epoch
 * Lower 32 bits: sequence number for ordering within same expiry time
 *
 * @param expirySeconds - How many seconds until expiry
 * @param sequence - Optional sequence number (default: 0)
 */
export function calculateExpiry(expirySeconds, sequence = 0) {
    const expiryTimestamp = Math.floor(Date.now() / 1000) + expirySeconds;
    // Combine: upper 32 bits = expiry timestamp, lower 32 bits = sequence
    return (BigInt(expiryTimestamp) << BigInt(32)) | BigInt(sequence & 0xffffffff);
}
//# sourceMappingURL=types.js.map