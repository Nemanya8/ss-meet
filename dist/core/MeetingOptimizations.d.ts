/**
 * MeetingOptimizations: Bandwidth and quality optimizations for meeting mode
 *
 * Phase 1 (Quick Wins):
 * - Active speaker detection using audio levels
 * - Video pause for hidden/background participants
 * - Basic adaptive bitrate with resolution fallback
 *
 * Phase 2 (Significant Impact):
 * - Simulcast encoding (3 quality layers)
 * - Last-N video streams
 * - Bandwidth estimation + quality tiers
 */
import type { LogType } from './types';
export interface AudioLevelConfig {
    /** Threshold for considering someone as speaking (0-255, default: 30) */
    speakingThreshold: number;
    /** How long someone must be silent before no longer "speaking" (ms, default: 1500) */
    silenceDelay: number;
    /** How often to check audio levels (ms, default: 100) */
    checkInterval: number;
}
export interface AdaptiveBitrateConfig {
    /** Maximum video bitrate in bps (default: 1500000 = 1.5 Mbps) */
    maxBitrate: number;
    /** Minimum video bitrate in bps (default: 150000 = 150 kbps) */
    minBitrate: number;
    /** RTT threshold to start reducing quality (ms, default: 150) */
    rttThreshold: number;
    /** Packet loss threshold to reduce quality (%, default: 5) */
    packetLossThreshold: number;
}
export interface SimulcastConfig {
    /** Enable simulcast encoding (default: true) */
    enabled: boolean;
    /** High quality layer settings */
    high: {
        maxBitrate: number;
        scaleResolutionDownBy: number;
    };
    /** Medium quality layer settings */
    medium: {
        maxBitrate: number;
        scaleResolutionDownBy: number;
    };
    /** Low quality layer settings */
    low: {
        maxBitrate: number;
        scaleResolutionDownBy: number;
    };
}
export interface LastNConfig {
    /** Maximum number of video streams to receive (default: 4) */
    maxVideoStreams: number;
    /** Peer IDs that should always receive video (pinned) */
    pinnedPeers: string[];
    /** Time window to consider for "recent" speakers (ms, default: 10000) */
    recentSpeakerWindow: number;
}
export interface QualityTier {
    name: 'high' | 'medium' | 'low' | 'audio-only';
    maxBitrate: number;
    maxFramerate: number;
    scaleResolutionDownBy: number;
}
export interface PeerQualityState {
    peerId: string;
    currentTier: QualityTier['name'];
    isSpeaking: boolean;
    lastSpokeAt: number;
    isVisible: boolean;
    isPinned: boolean;
}
export declare class ActiveSpeakerDetector {
    private config;
    private audioContexts;
    private speakingState;
    private checkIntervalId;
    private onSpeakerChange?;
    private onLog;
    constructor(config: Partial<AudioLevelConfig> | undefined, onLog: (message: string, type: LogType) => void);
    /**
     * Add a stream to monitor for audio levels
     */
    addStream(peerId: string, stream: MediaStream): void;
    /**
     * Remove a stream from monitoring
     */
    removeStream(peerId: string): void;
    /**
     * Start monitoring audio levels
     */
    start(onSpeakerChange: (activeSpeakers: string[]) => void): void;
    /**
     * Stop monitoring
     */
    stop(): void;
    /**
     * Get current active speakers (ordered by most recent)
     */
    getActiveSpeakers(): string[];
    /**
     * Check if a specific peer is speaking
     */
    isSpeaking(peerId: string): boolean;
    private checkAudioLevels;
}
export declare class VideoVisibilityManager {
    private visibilityState;
    private senders;
    private onVisibilityChange?;
    private documentHidden;
    private onLog;
    constructor(onLog: (message: string, type: LogType) => void);
    private setupDocumentVisibility;
    /**
     * Register a video sender for a peer
     */
    registerSender(peerId: string, sender: RTCRtpSender): void;
    /**
     * Unregister a peer
     */
    unregister(peerId: string): void;
    /**
     * Set visibility for a specific peer (e.g., when scrolled out of view)
     */
    setVisible(peerId: string, visible: boolean): void;
    /**
     * Set callback for visibility changes
     */
    onVisibility(callback: (peerId: string, visible: boolean) => void): void;
    private updateVideoState;
    /**
     * Check if video is currently enabled for a peer
     */
    isEnabled(peerId: string): boolean;
}
export declare class AdaptiveBitrateController {
    private config;
    private senders;
    private peerConnections;
    private currentBitrates;
    private monitorIntervalId;
    private onLog;
    constructor(config: Partial<AdaptiveBitrateConfig> | undefined, onLog: (message: string, type: LogType) => void);
    /**
     * Register a video sender and its peer connection for monitoring
     */
    register(peerId: string, sender: RTCRtpSender, pc: RTCPeerConnection): void;
    /**
     * Unregister a peer
     */
    unregister(peerId: string): void;
    /**
     * Start monitoring network conditions
     */
    startMonitoring(intervalMs?: number): void;
    /**
     * Stop monitoring
     */
    stopMonitoring(): void;
    /**
     * Manually set bitrate for a peer
     */
    setBitrate(peerId: string, bitrate: number): Promise<void>;
    /**
     * Get current bitrate for a peer
     */
    getBitrate(peerId: string): number;
    private checkAllConnections;
    private checkConnection;
}
export declare class SimulcastManager {
    private config;
    private onLog;
    constructor(config: Partial<SimulcastConfig> | undefined, onLog: (message: string, type: LogType) => void);
    /**
     * Configure a sender for simulcast
     */
    enableSimulcast(sender: RTCRtpSender): Promise<boolean>;
    /**
     * Disable specific encoding layers to save bandwidth
     */
    setActiveLayers(sender: RTCRtpSender, layers: {
        high?: boolean;
        medium?: boolean;
        low?: boolean;
    }): Promise<void>;
}
export declare class LastNVideoManager {
    private config;
    private recentSpeakers;
    private videoEnabled;
    private onVideoStateChange?;
    private onLog;
    constructor(config: Partial<LastNConfig> | undefined, onLog: (message: string, type: LogType) => void);
    /**
     * Update when a peer speaks
     */
    onPeerSpoke(peerId: string): void;
    /**
     * Add a peer to the pinned list (always receive their video)
     */
    pinPeer(peerId: string): void;
    /**
     * Remove a peer from the pinned list
     */
    unpinPeer(peerId: string): void;
    /**
     * Set the maximum number of video streams
     */
    setMaxStreams(max: number): void;
    /**
     * Register a peer
     */
    addPeer(peerId: string): void;
    /**
     * Remove a peer
     */
    removePeer(peerId: string): void;
    /**
     * Set callback for video state changes
     */
    onStateChange(callback: (peerId: string, enabled: boolean) => void): void;
    /**
     * Check if video should be enabled for a peer
     */
    isVideoEnabled(peerId: string): boolean;
    /**
     * Get list of peers with video enabled
     */
    getEnabledPeers(): string[];
    private recalculateVideoStates;
}
export declare class QualityTierManager {
    private activeSpeaker;
    private visibility;
    private adaptiveBitrate;
    private simulcast;
    private lastN;
    private peerStates;
    private onQualityChange?;
    private onLog;
    readonly tiers: Record<QualityTier['name'], QualityTier>;
    constructor(onLog: (message: string, type: LogType) => void);
    /**
     * Register a peer with their streams and connections
     */
    registerPeer(peerId: string, stream: MediaStream, sender: RTCRtpSender, pc: RTCPeerConnection): void;
    /**
     * Unregister a peer
     */
    unregisterPeer(peerId: string): void;
    /**
     * Set visibility for a peer
     */
    setPeerVisible(peerId: string, visible: boolean): void;
    /**
     * Pin/unpin a peer (always show their video)
     */
    setPeerPinned(peerId: string, pinned: boolean): void;
    /**
     * Set callback for quality tier changes
     */
    onTierChange(callback: (peerId: string, tier: QualityTier['name']) => void): void;
    /**
     * Get current tier for a peer
     */
    getTier(peerId: string): QualityTier['name'];
    /**
     * Start all monitoring
     */
    start(): void;
    /**
     * Stop all monitoring
     */
    stop(): void;
    private setTier;
    private recalculateTiers;
}
//# sourceMappingURL=MeetingOptimizations.d.ts.map