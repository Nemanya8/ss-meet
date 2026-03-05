/**
 * SSMeet: High-level API for WebRTC video conferencing via Statement Store
 *
 * This is the main entry point for applications using ss-meet.
 * It provides an event-based API wrapping the lower-level SSWebRTCProvider.
 *
 * Usage:
 * ```typescript
 * import { SSMeet } from 'ss-meet'
 *
 * const meeting = new SSMeet({
 *   roomId: 'abc-123-xyz',
 *   endpoint: 'wss://substrate-node.example.com',
 *   identity: {
 *     peerId: 'user-123',
 *     mnemonic: '...',
 *     displayName: 'Alice'
 *   }
 * })
 *
 * meeting.on('peerJoined', (peer) => console.log(`${peer.displayName} joined`))
 * meeting.on('stream', (peerId, stream) => attachVideo(stream))
 *
 * await meeting.connect()
 * meeting.broadcast({ type: 'chat', message: 'Hello!' })
 * await meeting.disconnect()
 * ```
 */
import { SSMeetError } from './errors/SSMeetError';
import type { ConnectionStatus, LogType } from './core/types';
export interface SSMeetIdentity {
    /** Unique peer identifier */
    peerId: string;
    /** BIP39 mnemonic for signing (required for write operations) */
    mnemonic: string;
    /** Display name shown to other participants */
    displayName?: string;
}
export interface SSMeetTurnConfig {
    /** Cloudflare TURN key ID */
    keyId?: string;
    /** Cloudflare TURN API token */
    apiToken?: string;
}
export interface SSMeetOptions {
    /** Force TURN relay mode (useful behind restrictive firewalls) */
    forceRelay?: boolean;
    /** Presence expiry in seconds (default: 600) */
    presenceExpiry?: number;
    /** Enable debug logging */
    debug?: boolean;
    /**
     * Room encryption key for end-to-end encryption.
     * When provided, all signaling data (SDPs with IPs, presence info) is encrypted
     * before being stored in the Statement Store.
     *
     * Generate with `generateRoomKey()` and import with `importRoomKey()`.
     * Share via URL fragment (e.g., https://app.com/room/abc#keyHere) - the fragment
     * is never sent to servers.
     */
    roomKey?: CryptoKey;
    /**
     * Application topic for filtering statements.
     * This isolates your application's messages from other apps using the same Statement Store.
     * Default: 'ss-meet'
     */
    appTopic?: string;
}
export interface SSMeetConfig {
    /** Room/meeting identifier */
    roomId: string;
    /** WebSocket endpoint to Substrate node with Statement Store */
    endpoint: string;
    /** Identity configuration */
    identity: SSMeetIdentity;
    /** Optional TURN server configuration */
    turn?: SSMeetTurnConfig;
    /** Optional advanced options */
    options?: SSMeetOptions;
}
export interface PeerInfo {
    peerId: string;
    displayName?: string;
    joinedAt: number;
}
export type SSMeetEventMap = {
    /** Connection status changed */
    status: [status: ConnectionStatus, message: string];
    /** A peer joined the meeting */
    peerJoined: [peer: PeerInfo];
    /** A peer left the meeting */
    peerLeft: [peerId: string];
    /** A peer's connection state changed */
    peerConnected: [peerId: string];
    /** A peer disconnected */
    peerDisconnected: [peerId: string];
    /** Received a media stream from a peer */
    stream: [peerId: string, stream: MediaStream];
    /** Received data from a peer */
    data: [peerId: string, data: unknown];
    /** Log message (for debugging) */
    log: [message: string, type: LogType];
    /** An error occurred */
    error: [error: SSMeetError];
};
type EventCallback<T extends keyof SSMeetEventMap> = (...args: SSMeetEventMap[T]) => void;
export declare class SSMeet {
    private config;
    private provider;
    private localStream;
    private eventListeners;
    private peerInfoMap;
    constructor(config: SSMeetConfig);
    /**
     * Subscribe to an event
     */
    on<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): () => void;
    /**
     * Unsubscribe from an event
     */
    off<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): void;
    /**
     * Subscribe to an event once
     */
    once<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): () => void;
    private emit;
    /**
     * Set local media stream before connecting
     */
    setLocalStream(stream: MediaStream | null): void;
    /**
     * Get current local media stream
     */
    getLocalStream(): MediaStream | null;
    /**
     * Connect to the meeting
     */
    connect(): Promise<void>;
    /**
     * Disconnect from the meeting
     */
    disconnect(): Promise<void>;
    /**
     * Remove all event listeners
     */
    removeAllListeners(): void;
    /**
     * Check if connected
     */
    isConnected(): boolean;
    /**
     * Get current connection status
     */
    getStatus(): ConnectionStatus;
    /**
     * Get list of connected peer IDs
     */
    getConnectedPeers(): string[];
    /**
     * Get peer information
     */
    getPeerInfo(peerId: string): PeerInfo | undefined;
    /**
     * Get all peer information
     */
    getAllPeers(): PeerInfo[];
    /**
     * Send data to a specific peer
     */
    send(peerId: string, data: unknown): boolean;
    /**
     * Broadcast data to all connected peers
     */
    broadcast(data: unknown): void;
    /**
     * Get room ID
     */
    getRoomId(): string;
    /**
     * Get peer ID
     */
    getPeerId(): string;
    /**
     * Get display name
     */
    getDisplayName(): string | undefined;
    private validateConfig;
}
export {};
//# sourceMappingURL=SSMeet.d.ts.map