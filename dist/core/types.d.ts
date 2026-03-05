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
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogType = 'info' | 'success' | 'error' | 'warning' | 'blockchain';
export interface LogEntry {
    timestamp: Date;
    message: string;
    type: LogType;
}
export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';
/**
 * Channel namespace structure:
 * {documentId}/
 * ├── presence/peer-{peerId}     - One per peer, written once on join
 * └── handshake/{peerA}-{peerB}  - One per peer pair (sorted alphabetically)
 *
 * With subscribe API:
 * - Presence: Announces "I'm here", others react to it
 * - Handshake: Offer and answer on same channel, older peer sends offer
 *
 * Store-level expiry handles cleanup (no heartbeats needed).
 */
export type ChannelType = 'presence' | 'handshake';
/**
 * Presence channel value - written once by peer on join
 * Store-level expiry handles cleanup (no heartbeats needed)
 */
export interface PresenceValue {
    type: 'presence';
    peerId: string;
    /** Timestamp when peer joined (used for "older peer offers" rule) */
    timestamp: number;
    username?: string;
}
/**
 * Offer value - written by older peer to handshake channel
 */
export interface OfferValue {
    type: 'offer';
    from: string;
    to: string;
    sdp: string;
    timestamp: number;
}
/**
 * Answer value - written by newer peer to same handshake channel
 */
export interface AnswerValue {
    type: 'answer';
    from: string;
    to: string;
    sdp: string;
    timestamp: number;
}
export type ChannelValue = PresenceValue | OfferValue | AnswerValue;
/**
 * Internal message prefix to distinguish peer-sync from user data
 */
export declare const PEER_SYNC_PREFIX = "__ss-meet__";
/**
 * Peer info shared via gossip
 */
export interface GossipPeerInfo {
    peerId: string;
    joinTime: number;
    username?: string;
}
/**
 * Peer sync message - broadcast via data channels to share known peers
 * This enables mesh network healing when peers miss presence announcements
 */
export interface PeerSyncMessage {
    type: '__peer-sync__';
    /** Sender's peer ID */
    peerId: string;
    /** Sender's join timestamp */
    joinTime: number;
    /** Sender's username */
    username?: string;
    /** List of peers the sender is connected to */
    peers: GossipPeerInfo[];
}
/**
 * Check if a data message is an internal peer-sync message
 */
export declare function isPeerSyncMessage(data: unknown): data is PeerSyncMessage;
/**
 * Screen share state message - broadcast via data channels
 * Used to coordinate single-user screen sharing
 */
export interface ScreenShareMessage {
    type: '__screen-share__';
    /** Action: start or stop sharing */
    action: 'start' | 'stop';
    /** Peer ID of the sharer */
    peerId: string;
    /** Username of the sharer */
    username?: string;
    /** Timestamp for ordering */
    timestamp: number;
}
/**
 * Check if a data message is an internal screen-share message
 */
export declare function isScreenShareMessage(data: unknown): data is ScreenShareMessage;
/**
 * Internal provider configuration (used by SSWebRTCProvider)
 */
export interface SSWebRTCConfig {
    /** WebSocket endpoint to Substrate node */
    substrateEndpoint: string;
    /** Unique peer identifier (generated once per session) */
    peerId: string;
    /** Document/room name for channel namespace */
    documentId: string;
    /** BIP39 mnemonic for signing statements */
    mnemonic: string;
    /** Optional display username */
    username?: string;
    /**
     * Room encryption key (CryptoKey) for end-to-end encryption.
     * When provided, all signaling data (SDPs, presence) is encrypted before
     * being written to the Statement Store. Only participants with this key
     * can decrypt and join the room.
     *
     * Generate with `generateRoomKey()` and share via URL fragment.
     */
    roomKey?: CryptoKey;
    /** Presence expiry in seconds (default: 600 = 10 minutes) */
    presenceExpiry?: number;
    /** Handshake expiry in seconds (default: 300 = 5 minutes) */
    handshakeExpiry?: number;
    /** Cloudflare TURN key ID */
    turnKeyId?: string;
    /** Cloudflare TURN API token */
    turnApiToken?: string;
    /** Force TURN relay mode from first attempt (useful behind restrictive firewalls) */
    forceRelay?: boolean;
    /**
     * Application topic for filtering statements.
     * This isolates your application's messages from other apps using the same Statement Store.
     * Default: 'ss-meet'
     */
    appTopic?: string;
    /** Callbacks */
    onStatus?: (status: ConnectionStatus, message: string) => void;
    onPeerConnect?: (peerId: string) => void;
    onPeerDisconnect?: (peerId: string) => void;
    onPeerLeft?: (peerId: string) => void;
    onLog?: (message: string, type: LogType) => void;
    onData?: (peerId: string, data: Uint8Array) => void;
    /** Called when a remote media stream is received */
    onStream?: (peerId: string, stream: MediaStream) => void;
    /** Called when a remote screen share stream is received */
    onScreenShare?: (peerId: string, stream: MediaStream | null) => void;
    /** Called when screen share state changes (who is sharing) */
    onScreenShareStateChange?: (sharerPeerId: string | null, sharerUsername?: string) => void;
    /** Called when a peer's quality tier changes (requires enableOptimizations()) */
    onQualityChange?: (peerId: string, tier: 'high' | 'medium' | 'low' | 'audio-only') => void;
}
/**
 * Generate presence channel name for a peer
 */
export declare function getPresenceChannel(documentId: string, peerId: string): string;
/**
 * Generate handshake channel name for a peer pair
 * Channel is shared by both peers (offer and answer on same channel)
 * Peers are sorted alphabetically to ensure consistent channel name
 */
export declare function getHandshakeChannel(documentId: string, peerA: string, peerB: string): string;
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
export declare function isOfferer(myJoinTime: number, otherJoinTime: number, myPeerId: string, otherPeerId: string): boolean;
/**
 * Generate a random peer ID
 */
export declare function generatePeerId(): string;
/**
 * Calculate expiry value for statement store
 * Upper 32 bits: expiration timestamp in seconds since UNIX epoch
 * Lower 32 bits: sequence number for ordering within same expiry time
 *
 * @param expirySeconds - How many seconds until expiry
 * @param sequence - Optional sequence number (default: 0)
 */
export declare function calculateExpiry(expirySeconds: number, sequence?: number): bigint;
//# sourceMappingURL=types.d.ts.map