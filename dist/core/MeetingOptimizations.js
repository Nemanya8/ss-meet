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
// ============================================================================
// Active Speaker Detection
// ============================================================================
export class ActiveSpeakerDetector {
    config;
    audioContexts = new Map();
    speakingState = new Map();
    checkIntervalId = null;
    onSpeakerChange;
    onLog;
    constructor(config = {}, onLog) {
        this.config = {
            speakingThreshold: 30,
            silenceDelay: 1500,
            checkInterval: 100,
            ...config
        };
        this.onLog = onLog;
    }
    /**
     * Add a stream to monitor for audio levels
     */
    addStream(peerId, stream) {
        // Clean up existing if any
        this.removeStream(peerId);
        const audioTracks = stream.getAudioTracks();
        if (audioTracks.length === 0) {
            this.onLog(`No audio track in stream for ${peerId}`, 'warning');
            return;
        }
        try {
            const context = new AudioContext();
            const analyser = context.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.5;
            const source = context.createMediaStreamSource(stream);
            source.connect(analyser);
            const dataArray = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
            this.audioContexts.set(peerId, { context, analyser, source, dataArray });
            this.speakingState.set(peerId, { isSpeaking: false, lastSpokeAt: 0 });
            this.onLog(`Added audio level detection for ${peerId}`, 'info');
        }
        catch (error) {
            this.onLog(`Failed to setup audio detection for ${peerId}: ${error}`, 'error');
        }
    }
    /**
     * Remove a stream from monitoring
     */
    removeStream(peerId) {
        const ctx = this.audioContexts.get(peerId);
        if (ctx) {
            ctx.source.disconnect();
            ctx.context.close().catch(() => { });
            this.audioContexts.delete(peerId);
            this.speakingState.delete(peerId);
        }
    }
    /**
     * Start monitoring audio levels
     */
    start(onSpeakerChange) {
        this.onSpeakerChange = onSpeakerChange;
        if (this.checkIntervalId)
            return;
        this.checkIntervalId = setInterval(() => {
            this.checkAudioLevels();
        }, this.config.checkInterval);
        this.onLog('Started active speaker detection', 'info');
    }
    /**
     * Stop monitoring
     */
    stop() {
        if (this.checkIntervalId) {
            clearInterval(this.checkIntervalId);
            this.checkIntervalId = null;
        }
        // Clean up all audio contexts
        for (const peerId of this.audioContexts.keys()) {
            this.removeStream(peerId);
        }
        this.onLog('Stopped active speaker detection', 'info');
    }
    /**
     * Get current active speakers (ordered by most recent)
     */
    getActiveSpeakers() {
        const now = Date.now();
        return Array.from(this.speakingState.entries())
            .filter(([_, state]) => state.isSpeaking || (now - state.lastSpokeAt) < this.config.silenceDelay)
            .sort((a, b) => b[1].lastSpokeAt - a[1].lastSpokeAt)
            .map(([peerId]) => peerId);
    }
    /**
     * Check if a specific peer is speaking
     */
    isSpeaking(peerId) {
        const state = this.speakingState.get(peerId);
        if (!state)
            return false;
        const now = Date.now();
        return state.isSpeaking || (now - state.lastSpokeAt) < this.config.silenceDelay;
    }
    checkAudioLevels() {
        const now = Date.now();
        let changed = false;
        for (const [peerId, ctx] of this.audioContexts) {
            ctx.analyser.getByteFrequencyData(ctx.dataArray);
            // Calculate average audio level
            const sum = ctx.dataArray.reduce((a, b) => a + b, 0);
            const average = sum / ctx.dataArray.length;
            const state = this.speakingState.get(peerId);
            if (!state)
                continue;
            const wasSpeaking = state.isSpeaking;
            if (average > this.config.speakingThreshold) {
                state.isSpeaking = true;
                state.lastSpokeAt = now;
            }
            else if (now - state.lastSpokeAt > this.config.silenceDelay) {
                state.isSpeaking = false;
            }
            if (wasSpeaking !== state.isSpeaking) {
                changed = true;
            }
        }
        if (changed && this.onSpeakerChange) {
            this.onSpeakerChange(this.getActiveSpeakers());
        }
    }
}
// ============================================================================
// Video Visibility Manager (pause hidden videos)
// ============================================================================
export class VideoVisibilityManager {
    visibilityState = new Map();
    senders = new Map();
    onVisibilityChange;
    documentHidden = false;
    onLog;
    constructor(onLog) {
        this.onLog = onLog;
        this.setupDocumentVisibility();
    }
    setupDocumentVisibility() {
        if (typeof document === 'undefined')
            return;
        document.addEventListener('visibilitychange', () => {
            this.documentHidden = document.hidden;
            this.onLog(`Document visibility changed: ${document.hidden ? 'hidden' : 'visible'}`, 'info');
            // Pause/resume all videos based on document visibility
            for (const peerId of this.visibilityState.keys()) {
                this.updateVideoState(peerId);
            }
        });
    }
    /**
     * Register a video sender for a peer
     */
    registerSender(peerId, sender) {
        this.senders.set(peerId, sender);
        this.visibilityState.set(peerId, true); // Default visible
    }
    /**
     * Unregister a peer
     */
    unregister(peerId) {
        this.senders.delete(peerId);
        this.visibilityState.delete(peerId);
    }
    /**
     * Set visibility for a specific peer (e.g., when scrolled out of view)
     */
    setVisible(peerId, visible) {
        const wasVisible = this.visibilityState.get(peerId);
        this.visibilityState.set(peerId, visible);
        if (wasVisible !== visible) {
            this.updateVideoState(peerId);
        }
    }
    /**
     * Set callback for visibility changes
     */
    onVisibility(callback) {
        this.onVisibilityChange = callback;
    }
    updateVideoState(peerId) {
        const sender = this.senders.get(peerId);
        if (!sender?.track)
            return;
        const peerVisible = this.visibilityState.get(peerId) ?? true;
        const shouldBeEnabled = peerVisible && !this.documentHidden;
        if (sender.track.enabled !== shouldBeEnabled) {
            sender.track.enabled = shouldBeEnabled;
            this.onLog(`Video for ${peerId}: ${shouldBeEnabled ? 'enabled' : 'paused'}`, 'info');
            this.onVisibilityChange?.(peerId, shouldBeEnabled);
        }
    }
    /**
     * Check if video is currently enabled for a peer
     */
    isEnabled(peerId) {
        const sender = this.senders.get(peerId);
        return sender?.track?.enabled ?? false;
    }
}
// ============================================================================
// Adaptive Bitrate Controller
// ============================================================================
export class AdaptiveBitrateController {
    config;
    senders = new Map();
    peerConnections = new Map();
    currentBitrates = new Map();
    monitorIntervalId = null;
    onLog;
    constructor(config = {}, onLog) {
        this.config = {
            maxBitrate: 1500000,
            minBitrate: 150000,
            rttThreshold: 150,
            packetLossThreshold: 5,
            ...config
        };
        this.onLog = onLog;
    }
    /**
     * Register a video sender and its peer connection for monitoring
     */
    register(peerId, sender, pc) {
        this.senders.set(peerId, sender);
        this.peerConnections.set(peerId, pc);
        this.currentBitrates.set(peerId, this.config.maxBitrate);
        // Set initial bitrate
        this.setBitrate(peerId, this.config.maxBitrate);
    }
    /**
     * Unregister a peer
     */
    unregister(peerId) {
        this.senders.delete(peerId);
        this.peerConnections.delete(peerId);
        this.currentBitrates.delete(peerId);
    }
    /**
     * Start monitoring network conditions
     */
    startMonitoring(intervalMs = 2000) {
        if (this.monitorIntervalId)
            return;
        this.monitorIntervalId = setInterval(() => {
            this.checkAllConnections();
        }, intervalMs);
        this.onLog('Started adaptive bitrate monitoring', 'info');
    }
    /**
     * Stop monitoring
     */
    stopMonitoring() {
        if (this.monitorIntervalId) {
            clearInterval(this.monitorIntervalId);
            this.monitorIntervalId = null;
        }
    }
    /**
     * Manually set bitrate for a peer
     */
    async setBitrate(peerId, bitrate) {
        const sender = this.senders.get(peerId);
        if (!sender)
            return;
        const clampedBitrate = Math.max(this.config.minBitrate, Math.min(this.config.maxBitrate, bitrate));
        try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
                params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = clampedBitrate;
            await sender.setParameters(params);
            this.currentBitrates.set(peerId, clampedBitrate);
            this.onLog(`Set bitrate for ${peerId}: ${Math.round(clampedBitrate / 1000)} kbps`, 'info');
        }
        catch (error) {
            this.onLog(`Failed to set bitrate for ${peerId}: ${error}`, 'error');
        }
    }
    /**
     * Get current bitrate for a peer
     */
    getBitrate(peerId) {
        return this.currentBitrates.get(peerId) ?? this.config.maxBitrate;
    }
    async checkAllConnections() {
        for (const [peerId, pc] of this.peerConnections) {
            await this.checkConnection(peerId, pc);
        }
    }
    async checkConnection(peerId, pc) {
        try {
            const stats = await pc.getStats();
            let rtt = 0;
            let packetLoss = 0;
            stats.forEach(report => {
                // Get RTT from candidate pair
                if (report.type === 'candidate-pair' && report.state === 'succeeded') {
                    rtt = (report.currentRoundTripTime ?? 0) * 1000; // Convert to ms
                }
                // Get packet loss from outbound RTP
                if (report.type === 'outbound-rtp' && report.kind === 'video') {
                    const packetsLost = report.packetsLost ?? 0;
                    const packetsSent = report.packetsSent ?? 1;
                    packetLoss = (packetsLost / (packetsSent + packetsLost)) * 100;
                }
            });
            // Adjust bitrate based on conditions
            const currentBitrate = this.currentBitrates.get(peerId) ?? this.config.maxBitrate;
            let newBitrate = currentBitrate;
            if (rtt > this.config.rttThreshold || packetLoss > this.config.packetLossThreshold) {
                // Reduce bitrate by 20%
                newBitrate = Math.max(this.config.minBitrate, currentBitrate * 0.8);
                this.onLog(`Network degraded for ${peerId} (RTT: ${Math.round(rtt)}ms, Loss: ${packetLoss.toFixed(1)}%)`, 'warning');
            }
            else if (rtt < this.config.rttThreshold * 0.5 && packetLoss < this.config.packetLossThreshold * 0.5) {
                // Increase bitrate by 10% (slower increase than decrease)
                newBitrate = Math.min(this.config.maxBitrate, currentBitrate * 1.1);
            }
            if (Math.abs(newBitrate - currentBitrate) > 50000) { // Only change if significant
                await this.setBitrate(peerId, newBitrate);
            }
        }
        catch (error) {
            this.onLog(`Failed to check connection stats for ${peerId}: ${error}`, 'error');
        }
    }
}
// ============================================================================
// Simulcast Manager
// ============================================================================
export class SimulcastManager {
    config;
    onLog;
    constructor(config = {}, onLog) {
        this.config = {
            enabled: true,
            high: { maxBitrate: 1500000, scaleResolutionDownBy: 1 },
            medium: { maxBitrate: 500000, scaleResolutionDownBy: 2 },
            low: { maxBitrate: 150000, scaleResolutionDownBy: 4 },
            ...config
        };
        this.onLog = onLog;
    }
    /**
     * Configure a sender for simulcast
     */
    async enableSimulcast(sender) {
        if (!this.config.enabled)
            return false;
        try {
            const params = sender.getParameters();
            // Set up 3 encoding layers
            params.encodings = [
                {
                    rid: 'h',
                    maxBitrate: this.config.high.maxBitrate,
                    scaleResolutionDownBy: this.config.high.scaleResolutionDownBy,
                    maxFramerate: 30
                },
                {
                    rid: 'm',
                    maxBitrate: this.config.medium.maxBitrate,
                    scaleResolutionDownBy: this.config.medium.scaleResolutionDownBy,
                    maxFramerate: 20
                },
                {
                    rid: 'l',
                    maxBitrate: this.config.low.maxBitrate,
                    scaleResolutionDownBy: this.config.low.scaleResolutionDownBy,
                    maxFramerate: 15
                }
            ];
            await sender.setParameters(params);
            this.onLog('Enabled simulcast encoding (high/medium/low)', 'success');
            return true;
        }
        catch (error) {
            this.onLog(`Failed to enable simulcast: ${error}`, 'error');
            return false;
        }
    }
    /**
     * Disable specific encoding layers to save bandwidth
     */
    async setActiveLayers(sender, layers) {
        try {
            const params = sender.getParameters();
            params.encodings.forEach(encoding => {
                if (encoding.rid === 'h')
                    encoding.active = layers.high ?? true;
                if (encoding.rid === 'm')
                    encoding.active = layers.medium ?? true;
                if (encoding.rid === 'l')
                    encoding.active = layers.low ?? true;
            });
            await sender.setParameters(params);
            const activeList = Object.entries(layers)
                .filter(([_, active]) => active)
                .map(([layer]) => layer)
                .join(', ');
            this.onLog(`Active simulcast layers: ${activeList || 'none'}`, 'info');
        }
        catch (error) {
            this.onLog(`Failed to set simulcast layers: ${error}`, 'error');
        }
    }
}
// ============================================================================
// Last-N Video Manager
// ============================================================================
export class LastNVideoManager {
    config;
    recentSpeakers = new Map(); // peerId -> lastSpokeAt
    videoEnabled = new Map();
    onVideoStateChange;
    onLog;
    constructor(config = {}, onLog) {
        this.config = {
            maxVideoStreams: 4,
            pinnedPeers: [],
            recentSpeakerWindow: 10000,
            ...config
        };
        this.onLog = onLog;
    }
    /**
     * Update when a peer speaks
     */
    onPeerSpoke(peerId) {
        this.recentSpeakers.set(peerId, Date.now());
        this.recalculateVideoStates();
    }
    /**
     * Add a peer to the pinned list (always receive their video)
     */
    pinPeer(peerId) {
        if (!this.config.pinnedPeers.includes(peerId)) {
            this.config.pinnedPeers.push(peerId);
            this.recalculateVideoStates();
        }
    }
    /**
     * Remove a peer from the pinned list
     */
    unpinPeer(peerId) {
        this.config.pinnedPeers = this.config.pinnedPeers.filter(id => id !== peerId);
        this.recalculateVideoStates();
    }
    /**
     * Set the maximum number of video streams
     */
    setMaxStreams(max) {
        this.config.maxVideoStreams = max;
        this.recalculateVideoStates();
    }
    /**
     * Register a peer
     */
    addPeer(peerId) {
        this.videoEnabled.set(peerId, true); // Start enabled
        this.recalculateVideoStates();
    }
    /**
     * Remove a peer
     */
    removePeer(peerId) {
        this.recentSpeakers.delete(peerId);
        this.videoEnabled.delete(peerId);
    }
    /**
     * Set callback for video state changes
     */
    onStateChange(callback) {
        this.onVideoStateChange = callback;
    }
    /**
     * Check if video should be enabled for a peer
     */
    isVideoEnabled(peerId) {
        return this.videoEnabled.get(peerId) ?? false;
    }
    /**
     * Get list of peers with video enabled
     */
    getEnabledPeers() {
        return Array.from(this.videoEnabled.entries())
            .filter(([_, enabled]) => enabled)
            .map(([peerId]) => peerId);
    }
    recalculateVideoStates() {
        const now = Date.now();
        // Get all peers sorted by priority
        const allPeers = Array.from(this.videoEnabled.keys());
        const prioritized = allPeers
            .map(peerId => ({
            peerId,
            isPinned: this.config.pinnedPeers.includes(peerId),
            lastSpokeAt: this.recentSpeakers.get(peerId) ?? 0,
            isRecentSpeaker: (now - (this.recentSpeakers.get(peerId) ?? 0)) < this.config.recentSpeakerWindow
        }))
            .sort((a, b) => {
            // Pinned peers first
            if (a.isPinned && !b.isPinned)
                return -1;
            if (!a.isPinned && b.isPinned)
                return 1;
            // Then by recency of speaking
            return b.lastSpokeAt - a.lastSpokeAt;
        });
        // Enable video for top N peers
        const enabledPeers = new Set(prioritized.slice(0, this.config.maxVideoStreams).map(p => p.peerId));
        // Update states and notify changes
        for (const peerId of allPeers) {
            const shouldBeEnabled = enabledPeers.has(peerId);
            const wasEnabled = this.videoEnabled.get(peerId);
            if (shouldBeEnabled !== wasEnabled) {
                this.videoEnabled.set(peerId, shouldBeEnabled);
                this.onLog(`Last-N: Video for ${peerId} ${shouldBeEnabled ? 'enabled' : 'disabled'}`, 'info');
                this.onVideoStateChange?.(peerId, shouldBeEnabled);
            }
        }
    }
}
// ============================================================================
// Quality Tier Manager (combines everything)
// ============================================================================
export class QualityTierManager {
    activeSpeaker;
    visibility;
    adaptiveBitrate;
    simulcast;
    lastN;
    peerStates = new Map();
    onQualityChange;
    onLog;
    tiers = {
        'high': { name: 'high', maxBitrate: 1500000, maxFramerate: 30, scaleResolutionDownBy: 1 },
        'medium': { name: 'medium', maxBitrate: 500000, maxFramerate: 20, scaleResolutionDownBy: 2 },
        'low': { name: 'low', maxBitrate: 150000, maxFramerate: 15, scaleResolutionDownBy: 4 },
        'audio-only': { name: 'audio-only', maxBitrate: 0, maxFramerate: 0, scaleResolutionDownBy: 0 }
    };
    constructor(onLog) {
        this.onLog = onLog;
        this.activeSpeaker = new ActiveSpeakerDetector({}, onLog);
        this.visibility = new VideoVisibilityManager(onLog);
        this.adaptiveBitrate = new AdaptiveBitrateController({}, onLog);
        this.simulcast = new SimulcastManager({}, onLog);
        this.lastN = new LastNVideoManager({}, onLog);
        // Wire up active speaker to Last-N
        this.activeSpeaker.start((speakers) => {
            speakers.forEach(peerId => this.lastN.onPeerSpoke(peerId));
            this.recalculateTiers();
        });
        // Wire up Last-N changes to quality updates
        this.lastN.onStateChange((peerId, enabled) => {
            if (!enabled) {
                this.setTier(peerId, 'audio-only');
            }
            else {
                this.recalculateTiers();
            }
        });
    }
    /**
     * Register a peer with their streams and connections
     */
    registerPeer(peerId, stream, sender, pc) {
        this.peerStates.set(peerId, {
            peerId,
            currentTier: 'medium',
            isSpeaking: false,
            lastSpokeAt: 0,
            isVisible: true,
            isPinned: false
        });
        this.activeSpeaker.addStream(peerId, stream);
        this.visibility.registerSender(peerId, sender);
        this.adaptiveBitrate.register(peerId, sender, pc);
        this.lastN.addPeer(peerId);
        // Try to enable simulcast
        this.simulcast.enableSimulcast(sender);
        this.onLog(`Registered peer ${peerId} with quality management`, 'info');
    }
    /**
     * Unregister a peer
     */
    unregisterPeer(peerId) {
        this.peerStates.delete(peerId);
        this.activeSpeaker.removeStream(peerId);
        this.visibility.unregister(peerId);
        this.adaptiveBitrate.unregister(peerId);
        this.lastN.removePeer(peerId);
    }
    /**
     * Set visibility for a peer
     */
    setPeerVisible(peerId, visible) {
        const state = this.peerStates.get(peerId);
        if (state) {
            state.isVisible = visible;
        }
        this.visibility.setVisible(peerId, visible);
        this.recalculateTiers();
    }
    /**
     * Pin/unpin a peer (always show their video)
     */
    setPeerPinned(peerId, pinned) {
        const state = this.peerStates.get(peerId);
        if (state) {
            state.isPinned = pinned;
        }
        if (pinned) {
            this.lastN.pinPeer(peerId);
        }
        else {
            this.lastN.unpinPeer(peerId);
        }
    }
    /**
     * Set callback for quality tier changes
     */
    onTierChange(callback) {
        this.onQualityChange = callback;
    }
    /**
     * Get current tier for a peer
     */
    getTier(peerId) {
        return this.peerStates.get(peerId)?.currentTier ?? 'medium';
    }
    /**
     * Start all monitoring
     */
    start() {
        this.adaptiveBitrate.startMonitoring();
        this.onLog('Quality tier management started', 'success');
    }
    /**
     * Stop all monitoring
     */
    stop() {
        this.activeSpeaker.stop();
        this.adaptiveBitrate.stopMonitoring();
        this.onLog('Quality tier management stopped', 'info');
    }
    setTier(peerId, tier) {
        const state = this.peerStates.get(peerId);
        if (!state || state.currentTier === tier)
            return;
        state.currentTier = tier;
        this.onLog(`Quality tier for ${peerId}: ${tier}`, 'info');
        this.onQualityChange?.(peerId, tier);
    }
    recalculateTiers() {
        const activeSpeakers = this.activeSpeaker.getActiveSpeakers();
        const primarySpeaker = activeSpeakers[0];
        for (const [peerId, state] of this.peerStates) {
            const isVideoEnabled = this.lastN.isVideoEnabled(peerId);
            if (!isVideoEnabled) {
                this.setTier(peerId, 'audio-only');
            }
            else if (peerId === primarySpeaker || state.isPinned) {
                this.setTier(peerId, 'high');
            }
            else if (activeSpeakers.includes(peerId)) {
                this.setTier(peerId, 'medium');
            }
            else {
                this.setTier(peerId, 'low');
            }
        }
    }
}
//# sourceMappingURL=MeetingOptimizations.js.map