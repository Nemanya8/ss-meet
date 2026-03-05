/**
 * PeerManager: WebRTC peer connection management with non-trickle ICE
 *
 * Implements WebRTC connections where ICE candidates are embedded in the SDP.
 * This means we wait for ICE gathering to complete before sending offers/answers.
 *
 * Supports both data channels and media streams for video conferencing.
 */
import { TurnCredentials } from './TurnCredentials';
import type { LogType } from './types';
export interface PeerEvents {
    /** Called when a connection is established */
    onConnect: (peerId: string) => void;
    /** Called when a connection is closed */
    onClose: (peerId: string) => void;
    /** Called when an error occurs */
    onError: (peerId: string, error: Error) => void;
    /** Called when data is received via data channel */
    onData: (peerId: string, data: Uint8Array) => void;
    /** Called when a remote media stream is received */
    onStream: (peerId: string, stream: MediaStream) => void;
    /** Called when a remote screen share stream is received */
    onScreenShare: (peerId: string, stream: MediaStream | null) => void;
    /** Called when an offer SDP is ready to send */
    onOfferReady: (peerId: string, sdp: string) => void;
    /** Called when an answer SDP is ready to send */
    onAnswerReady: (peerId: string, sdp: string) => void;
    /** Called when a renegotiation offer is ready (for screen share) */
    onRenegotiationOffer: (peerId: string, sdp: string) => void;
    /** Called when a renegotiation answer is ready (for screen share) */
    onRenegotiationAnswer: (peerId: string, sdp: string) => void;
    /** Logging callback */
    onLog: (message: string, type: LogType) => void;
}
interface PeerConnection {
    pc: RTCPeerConnection;
    dc: RTCDataChannel | null;
    role: 'offerer' | 'answerer';
    connected: boolean;
    createdAt: number;
    localStream?: MediaStream;
    disconnectTimer?: ReturnType<typeof setTimeout>;
    /** Sender for the pre-allocated screen share video track slot */
    screenShareVideoSender?: RTCRtpSender;
    /** Sender for the pre-allocated screen share audio track slot (if needed) */
    screenShareAudioSender?: RTCRtpSender;
    /** Track the initial camera stream ID to distinguish from screen share */
    initialStreamId?: string;
    /** Track if we've received the initial stream */
    hasInitialStream: boolean;
    /** The received screen share stream (for looking up later) */
    screenShareStream?: MediaStream;
}
/**
 * PeerManager handles WebRTC connections using non-trickle ICE.
 *
 * Non-trickle ICE means:
 * - ICE candidates are gathered before sending SDP
 * - Offers/answers contain all ICE candidates embedded
 * - SDP is sent exactly once per connection attempt
 */
export declare class PeerManager {
    private turnCredentials;
    private events;
    private peers;
    private readonly ICE_GATHERING_TIMEOUT;
    private placeholderStream;
    private placeholderCanvas;
    constructor(turnCredentials: TurnCredentials, events: PeerEvents);
    /**
     * Create a black video track placeholder for screen share slot.
     * This allows us to use replaceTrack() later without renegotiation.
     */
    private getPlaceholderStream;
    /**
     * Add the pre-allocated screen share track slot to a peer connection.
     * Returns the sender so we can use replaceTrack() later.
     */
    private addScreenShareSlot;
    /**
     * Get connected peer IDs
     */
    getConnectedPeers(): string[];
    /**
     * Check if we have a connection with a peer
     */
    hasPeer(peerId: string): boolean;
    /**
     * Check if a peer is connected
     */
    isConnected(peerId: string): boolean;
    /**
     * Get a peer connection
     */
    getPeer(peerId: string): PeerConnection | undefined;
    /**
     * Get the screen share stream received from a peer (if any)
     */
    getScreenShareStream(peerId: string): MediaStream | undefined;
    /**
     * Create an offer for a peer (we are the offerer)
     *
     * This implements the Offer Creation Algorithm:
     * 1. Create RTCPeerConnection with STUN+TURN config
     * 2. Add local media tracks (if provided)
     * 3. Create data channel
     * 4. Create offer and set local description
     * 5. Wait for ICE gathering to complete
     * 6. Return the complete SDP with embedded ICE candidates
     */
    createOffer(peerId: string, localStream?: MediaStream, forceRelay?: boolean): Promise<void>;
    /**
     * Handle an incoming offer and create an answer (we are the answerer)
     *
     * This implements the Answer Creation Algorithm:
     * 1. Create RTCPeerConnection with STUN+TURN config
     * 2. Add local media tracks (if provided)
     * 3. Set remote description with the offer SDP
     * 4. Create answer and set local description
     * 5. Wait for ICE gathering to complete
     * 6. Return the complete SDP with embedded ICE candidates
     */
    handleOffer(peerId: string, offerSdp: string, localStream?: MediaStream, forceRelay?: boolean): Promise<void>;
    /**
     * Handle an incoming answer (we are the offerer)
     *
     * This completes the connection:
     * - Set remote description with the answer SDP
     * - ICE connectivity checks will run
     * - DataChannel will open
     */
    handleAnswer(peerId: string, answerSdp: string): Promise<void>;
    /**
     * Send data to a peer via data channel
     */
    send(peerId: string, data: Uint8Array | string): boolean;
    /**
     * Broadcast data to all connected peers
     */
    broadcast(data: Uint8Array | string): void;
    /**
     * Close connection to a peer
     */
    closePeer(peerId: string): void;
    /**
     * Close all connections
     */
    closeAll(): void;
    /**
     * Replace the placeholder track with the actual screen share track.
     * Uses replaceTrack() which requires NO renegotiation - instant and seamless.
     * Returns true if tracks were replaced on at least one peer.
     */
    addScreenShareTracks(screenStream: MediaStream): Promise<boolean>;
    /**
     * Replace the screen share track back with the placeholder (black video).
     * Uses replaceTrack() which requires NO renegotiation.
     */
    removeScreenShareTracks(): Promise<void>;
    /**
     * Replace placeholder with screen share track for a specific peer (for late joiners).
     * Uses replaceTrack() which requires NO renegotiation.
     */
    addScreenShareTracksToPeer(peerId: string, screenStream: MediaStream): Promise<boolean>;
    /**
     * Handle a renegotiation offer (kept for backwards compatibility)
     * With the new replaceTrack approach, this should rarely be called.
     */
    handleRenegotiationOffer(peerId: string, offerSdp: string): Promise<void>;
    /**
     * Handle a renegotiation answer (kept for backwards compatibility)
     * With the new replaceTrack approach, this should rarely be called.
     */
    handleRenegotiationAnswer(peerId: string, answerSdp: string): Promise<void>;
    /**
     * Wait for ICE gathering to complete
     *
     * Returns the complete SDP with all ICE candidates embedded.
     * Uses a two-phase approach:
     * 1. Quick timeout (3s) - if we have candidates, proceed
     * 2. Full timeout (10s) - fallback if still gathering
     */
    private waitForIceGathering;
    /**
     * Setup event handlers for RTCPeerConnection
     */
    private setupPeerConnectionEvents;
    /**
     * Setup event handlers for RTCDataChannel
     */
    private setupDataChannelEvents;
    /**
     * Handle connection failure
     */
    private handleConnectionFailure;
    /**
     * Cleanup a peer connection
     */
    private cleanupPeer;
    /**
     * Log selected ICE candidate pair for debugging connection issues
     */
    private logSelectedCandidatePair;
}
export {};
//# sourceMappingURL=PeerManager.d.ts.map