/**
 * SignalingManager: WebRTC signaling via statement store channels
 *
 * New model:
 * - No heartbeats: Presence written once with store-level expiry
 * - No epochs: Presence timestamp serves as session identifier
 * - Older peer offers: Peer who joined first initiates connections
 * - Subscribe API: Real-time updates via statement store subscription
 *
 * Channel structure:
 * - presence/peer-{peerId}: Peer discovery (written once by owner)
 * - handshake/{peerA}-{peerB}: Offer/answer SDP (shared channel per peer pair)
 */
import type { StatementStore } from './StatementStore';
import { type GossipPeerInfo, type LogType, type PresenceValue } from './types';
export interface SignalingEvents {
    /** Called when a new peer is discovered via presence */
    onPeerDiscovered: (peerId: string, joinTime: number, username?: string) => void;
    /** Called when an offer is received (we are the answerer) */
    onOfferReceived: (from: string, sdp: string) => void;
    /** Called when an answer is received (we are the offerer) */
    onAnswerReceived: (from: string, sdp: string) => void;
    /** Logging callback */
    onLog: (message: string, type: LogType) => void;
}
export interface SignalingConfig {
    store: StatementStore;
    documentId: string;
    peerId: string;
    username?: string;
    events: SignalingEvents;
}
/**
 * SignalingManager coordinates peer discovery and WebRTC signaling.
 *
 * Key principles:
 * 1. Presence written once with expiry (no heartbeats)
 * 2. Older peer (lower join timestamp) sends offer
 * 3. Presence timestamp change indicates reconnection
 * 4. Uses subscribe API for real-time updates
 */
export declare class SignalingManager {
    private store;
    private documentId;
    private peerId;
    private username?;
    private events;
    private joinTime;
    private knownPeers;
    private processedOffers;
    private processedAnswers;
    private unsubscribe;
    constructor(config: SignalingConfig);
    /**
     * Get our join time
     */
    getJoinTime(): number;
    /**
     * Get known peers
     */
    getKnownPeers(): Map<string, PresenceValue>;
    /**
     * Get known peer IDs
     */
    getKnownPeerIds(): string[];
    /**
     * Check if we should be the offerer for a peer (older peer offers)
     */
    shouldOffer(otherPeerId: string): boolean;
    /**
     * Check if a peer is known
     */
    hasPeer(peerId: string): boolean;
    /**
     * Add a peer discovered via gossip (data channel)
     * Returns true if this is a new peer we didn't know about
     */
    addPeerFromGossip(peerInfo: GossipPeerInfo): boolean;
    /**
     * Republish presence to Statement Store
     * Called when we discover unknown peers via gossip
     */
    republishPresence(): Promise<boolean>;
    /**
     * Start the signaling manager
     */
    start(): Promise<void>;
    /**
     * Stop the signaling manager
     */
    stop(): void;
    /**
     * Publish our presence (once, with store-level expiry)
     */
    publishPresence(): Promise<boolean>;
    /**
     * Send an offer to a peer (we are the older peer)
     * Writes to shared handshake channel
     */
    sendOffer(to: string, sdp: string): Promise<boolean>;
    /**
     * Send an answer to a peer (we are the newer peer)
     * Writes to same handshake channel (overwrites the offer)
     */
    sendAnswer(to: string, sdp: string): Promise<boolean>;
    /**
     * Process existing cached statements (from subscription replay)
     */
    private processExistingStatements;
    /**
     * Handle an incoming statement from subscription
     */
    private handleStatement;
    /**
     * Handle a presence statement
     */
    private handlePresence;
    /**
     * Handle a handshake statement (offer or answer)
     */
    private handleHandshake;
    /**
     * Handle an incoming offer
     */
    private handleOffer;
    /**
     * Handle an incoming answer
     */
    private handleAnswer;
    /**
     * Clear processed offers/answers for a peer (when they reconnect)
     */
    private clearProcessedForPeer;
}
//# sourceMappingURL=SignalingManager.d.ts.map