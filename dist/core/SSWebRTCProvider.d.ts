/**
 * SSWebRTCProvider: Main orchestrator for WebRTC video calling via Statement Store
 *
 * This is the primary interface for the ss-webrtc library. It coordinates:
 * - StatementStore: Blockchain read/write operations
 * - SignalingManager: Peer discovery and offer/answer exchange
 * - PeerManager: WebRTC connection management with audio/video
 *
 * New model:
 * - No heartbeats: Presence written once with store-level expiry
 * - Older peer offers: Peer who joined first initiates connections
 * - Presence timestamp = session identifier (reconnect detection)
 *
 * Usage:
 *   const provider = new SSWebRTCProvider('room-id', config)
 *   provider.setLocalStream(mediaStream) // Required for video calls
 *   await provider.connect()
 *   // ... peer connections are established automatically
 *   provider.broadcast(data)
 *   await provider.disconnect()
 */
import { PeerManager } from './PeerManager';
import { QualityTierManager } from './MeetingOptimizations';
import { type ConnectionStatus, type SSWebRTCConfig } from './types';
export declare class SSWebRTCProvider {
    private documentId;
    private peerId;
    private config;
    private store;
    private signaling;
    private peerManager;
    private turnCredentials;
    private status;
    private localStream;
    private connectingPeers;
    private readonly MAX_RETRIES;
    private retryAttempts;
    private retryTimers;
    private readonly PEER_SYNC_INTERVAL;
    private peerSyncTimer;
    private pendingPresenceRefresh;
    private screenShareStream;
    private screenSharerPeerId;
    private screenSharerUsername;
    private qualityManager;
    private optimizationsEnabled;
    constructor(documentId: string, config: SSWebRTCConfig);
    /**
     * Get current connection status
     */
    getStatus(): ConnectionStatus;
    /**
     * Get peer ID
     */
    getPeerId(): string;
    /**
     * Get room ID
     */
    getDocumentId(): string;
    /**
     * Get connected peers
     */
    getConnectedPeers(): string[];
    /**
     * Get our join time (session identifier)
     */
    getJoinTime(): number;
    /**
     * Get the peer manager for direct access
     */
    getPeerManager(): PeerManager;
    /**
     * Set local media stream for video conferencing
     * Call this before connect() to include media in initial offers
     */
    setLocalStream(stream: MediaStream | null): void;
    /**
     * Get local media stream
     */
    getLocalStream(): MediaStream | null;
    /**
     * Start screen sharing
     * Returns false if someone else is already sharing
     */
    startScreenShare(): Promise<MediaStream | null>;
    /**
     * Stop screen sharing
     */
    stopScreenShare(): Promise<void>;
    /**
     * Check if screen sharing is active
     */
    isScreenSharing(): boolean;
    /**
     * Check if we are the one sharing
     */
    isLocalScreenSharing(): boolean;
    /**
     * Get current screen sharer info
     */
    getScreenSharer(): {
        peerId: string;
        username?: string;
    } | null;
    /**
     * Get the local screen share stream (if we're sharing)
     */
    getScreenShareStream(): MediaStream | null;
    /**
     * Enable meeting optimizations (active speaker detection, adaptive bitrate, etc.)
     * Call this after connect() to start optimizing bandwidth usage.
     *
     * Optimizations include:
     * - Active speaker detection (prioritize speaker's video quality)
     * - Adaptive bitrate (reduce quality on poor connections)
     * - Last-N video (only receive video from N most recent speakers)
     * - Video pause (pause video for hidden/background participants)
     * - Simulcast (send multiple quality layers)
     */
    enableOptimizations(): void;
    /**
     * Disable meeting optimizations
     */
    disableOptimizations(): void;
    /**
     * Check if optimizations are enabled
     */
    isOptimizationsEnabled(): boolean;
    /**
     * Get the quality tier manager for advanced control
     */
    getQualityManager(): QualityTierManager | null;
    /**
     * Set visibility for a peer (call when peer video is scrolled out of view)
     */
    setPeerVisible(peerId: string, visible: boolean): void;
    /**
     * Pin a peer (always show their video in high quality)
     */
    pinPeer(peerId: string): void;
    /**
     * Unpin a peer
     */
    unpinPeer(peerId: string): void;
    /**
     * Connect to the network
     */
    connect(): Promise<void>;
    /**
     * Disconnect from the network
     */
    disconnect(): Promise<void>;
    /**
     * Send data to a specific peer via data channel
     */
    send(peerId: string, data: Uint8Array | string): boolean;
    /**
     * Broadcast data to all connected peers via data channel
     */
    broadcast(data: Uint8Array | string): void;
    /**
     * Handle peer discovery via presence channel
     * With "older peer offers" rule: the peer who joined first sends the offer
     */
    private handlePeerDiscovered;
    /**
     * Handle incoming offer (we are the answerer/newer peer)
     */
    private handleOfferReceived;
    /**
     * Handle incoming answer (we are the offerer/older peer)
     */
    private handleAnswerReceived;
    /**
     * Handle peer connection established
     */
    private handlePeerConnect;
    /**
     * Handle peer connection closed
     */
    private handlePeerClose;
    /**
     * Handle peer error
     */
    private handlePeerError;
    /**
     * Handle data received from peer
     */
    private handlePeerData;
    /**
     * Handle remote media stream received
     */
    private handlePeerStream;
    /**
     * Handle offer SDP ready to send
     */
    private handleOfferReady;
    /**
     * Handle answer SDP ready to send
     */
    private handleAnswerReady;
    /**
     * Initiate a connection to a peer (we are the offerer)
     */
    private initiateConnection;
    /**
     * Schedule a retry for a failed connection
     */
    private scheduleRetry;
    /**
     * Clear retry state for a peer
     */
    private clearRetryState;
    /**
     * Set connection status
     */
    private setStatus;
    /**
     * Log a message
     */
    private log;
    /**
     * Start the peer sync timer
     * Broadcasts our peer list periodically to enable mesh healing
     */
    private startPeerSyncTimer;
    /**
     * Stop the peer sync timer
     */
    private stopPeerSyncTimer;
    /**
     * Broadcast our peer list to all connected peers
     * This enables mesh network healing when peers miss presence announcements
     */
    private broadcastPeerSync;
    /**
     * Handle an incoming peer sync message
     * Discovers unknown peers and triggers presence refresh if needed
     */
    private handlePeerSyncMessage;
    /**
     * Broadcast screen share state to all peers
     */
    private broadcastScreenShareState;
    /**
     * Handle incoming screen share stream from a peer
     */
    private handleScreenShareStream;
    /**
     * Handle screen share message from peer
     */
    private handleScreenShareMessage;
    /**
     * Force clear screen share state - useful for recovery from stuck states
     */
    clearScreenShareState(): void;
    /**
     * Check if screen share state is stale (sharer no longer connected)
     * If stale, automatically clears the state and returns true
     */
    checkAndClearStaleScreenShare(): boolean;
    /**
     * Handle renegotiation offer ready (for sending screen share)
     */
    private handleRenegotiationOfferReady;
    /**
     * Handle renegotiation answer ready (for receiving screen share)
     */
    private handleRenegotiationAnswerReady;
    /**
     * Handle renegotiation message from peer
     */
    private handleRenegotiationMessage;
}
//# sourceMappingURL=SSWebRTCProvider.d.ts.map