/**
 * PeerManager: WebRTC peer connection management with non-trickle ICE
 *
 * Implements WebRTC connections where ICE candidates are embedded in the SDP.
 * This means we wait for ICE gathering to complete before sending offers/answers.
 *
 * Supports both data channels and media streams for video conferencing.
 */
/**
 * PeerManager handles WebRTC connections using non-trickle ICE.
 *
 * Non-trickle ICE means:
 * - ICE candidates are gathered before sending SDP
 * - Offers/answers contain all ICE candidates embedded
 * - SDP is sent exactly once per connection attempt
 */
export class PeerManager {
    turnCredentials;
    events;
    // Active peer connections
    peers = new Map();
    // ICE gathering timeout (10 seconds - shorter to avoid stale connections)
    ICE_GATHERING_TIMEOUT = 10000;
    // Placeholder stream for pre-allocated screen share track
    placeholderStream = null;
    // Keep canvas reference to prevent garbage collection
    placeholderCanvas = null;
    constructor(turnCredentials, events) {
        this.turnCredentials = turnCredentials;
        this.events = events;
    }
    /**
     * Create a black video track placeholder for screen share slot.
     * This allows us to use replaceTrack() later without renegotiation.
     */
    getPlaceholderStream() {
        if (this.placeholderStream) {
            return this.placeholderStream;
        }
        // Create a small canvas with black pixels
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            ctx.fillStyle = 'black';
            ctx.fillRect(0, 0, 2, 2);
        }
        // Capture stream from canvas at minimal framerate to save resources
        const stream = canvas.captureStream(1);
        // Keep references to prevent garbage collection
        this.placeholderCanvas = canvas;
        this.placeholderStream = stream;
        this.events.onLog('Created placeholder stream for screen share slot', 'info');
        return stream;
    }
    /**
     * Add the pre-allocated screen share track slot to a peer connection.
     * Returns the sender so we can use replaceTrack() later.
     */
    addScreenShareSlot(pc) {
        const placeholderStream = this.getPlaceholderStream();
        const videoTrack = placeholderStream.getVideoTracks()[0];
        if (!videoTrack) {
            this.events.onLog('No video track in placeholder stream', 'error');
            return undefined;
        }
        const sender = pc.addTrack(videoTrack, placeholderStream);
        this.events.onLog('Added pre-allocated screen share slot', 'info');
        return sender;
    }
    /**
     * Get connected peer IDs
     */
    getConnectedPeers() {
        const connected = [];
        for (const [peerId, conn] of this.peers) {
            if (conn.connected) {
                connected.push(peerId);
            }
        }
        return connected;
    }
    /**
     * Check if we have a connection with a peer
     */
    hasPeer(peerId) {
        return this.peers.has(peerId);
    }
    /**
     * Check if a peer is connected
     */
    isConnected(peerId) {
        const conn = this.peers.get(peerId);
        return conn?.connected ?? false;
    }
    /**
     * Get a peer connection
     */
    getPeer(peerId) {
        return this.peers.get(peerId);
    }
    /**
     * Get the screen share stream received from a peer (if any)
     */
    getScreenShareStream(peerId) {
        const conn = this.peers.get(peerId);
        return conn?.screenShareStream;
    }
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
    async createOffer(peerId, localStream, forceRelay = false) {
        if (this.peers.has(peerId)) {
            this.events.onLog(`Connection to ${peerId} already exists`, 'warning');
            return;
        }
        if (forceRelay) {
            this.events.onLog(`Creating offer for ${peerId} (TURN relay mode)`, 'info');
        }
        else {
            this.events.onLog(`Creating offer for ${peerId}`, 'info');
        }
        const iceServers = await this.turnCredentials.getIceServers();
        const pc = new RTCPeerConnection({
            iceServers,
            iceCandidatePoolSize: 10,
            ...(forceRelay && { iceTransportPolicy: 'relay' })
        });
        // Add local media tracks if provided
        if (localStream) {
            localStream.getTracks().forEach((track) => {
                pc.addTrack(track, localStream);
                this.events.onLog(`Added ${track.kind} track to offer`, 'info');
            });
        }
        // Add pre-allocated screen share slot (placeholder track)
        // This allows us to use replaceTrack() later without renegotiation
        const screenShareSender = this.addScreenShareSlot(pc);
        // Create data channel (offerer creates the channel)
        const dc = pc.createDataChannel('data', {
            ordered: true
        });
        const conn = {
            pc,
            dc,
            role: 'offerer',
            connected: false,
            createdAt: Date.now(),
            localStream,
            hasInitialStream: false,
            screenShareVideoSender: screenShareSender
        };
        this.peers.set(peerId, conn);
        this.setupPeerConnectionEvents(peerId, pc);
        this.setupDataChannelEvents(peerId, dc);
        try {
            // Create and set local description
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            // Wait for ICE gathering to complete
            const completeSdp = await this.waitForIceGathering(pc);
            this.events.onLog(`Offer ready for ${peerId}`, 'success');
            this.events.onOfferReady(peerId, completeSdp);
        }
        catch (error) {
            this.events.onLog(`Failed to create offer for ${peerId}: ${error}`, 'error');
            this.cleanupPeer(peerId);
            throw error;
        }
    }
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
    async handleOffer(peerId, offerSdp, localStream, forceRelay = false) {
        // If we already have a connection, ignore
        if (this.peers.has(peerId)) {
            const existing = this.peers.get(peerId);
            if (existing.connected) {
                this.events.onLog(`Already connected to ${peerId}, ignoring offer`, 'info');
                return;
            }
            // If we have a pending connection, clean it up and accept the new offer
            this.cleanupPeer(peerId);
        }
        if (forceRelay) {
            this.events.onLog(`Handling offer from ${peerId} (TURN relay mode)`, 'info');
        }
        else {
            this.events.onLog(`Handling offer from ${peerId}`, 'info');
        }
        const iceServers = await this.turnCredentials.getIceServers();
        const pc = new RTCPeerConnection({
            iceServers,
            iceCandidatePoolSize: 10,
            ...(forceRelay && { iceTransportPolicy: 'relay' })
        });
        // Add local media tracks if provided
        if (localStream) {
            localStream.getTracks().forEach((track) => {
                pc.addTrack(track, localStream);
                this.events.onLog(`Added ${track.kind} track to answer`, 'info');
            });
        }
        // Add pre-allocated screen share slot (placeholder track)
        // This allows us to use replaceTrack() later without renegotiation
        const screenShareSender = this.addScreenShareSlot(pc);
        const conn = {
            pc,
            dc: null, // Will be set when data channel is received
            role: 'answerer',
            connected: false,
            createdAt: Date.now(),
            localStream,
            hasInitialStream: false,
            screenShareVideoSender: screenShareSender
        };
        this.peers.set(peerId, conn);
        this.setupPeerConnectionEvents(peerId, pc);
        // Answerer receives data channel from offerer
        pc.ondatachannel = (event) => {
            const dc = event.channel;
            conn.dc = dc;
            this.setupDataChannelEvents(peerId, dc);
        };
        try {
            // Set remote description (the offer)
            await pc.setRemoteDescription({
                type: 'offer',
                sdp: offerSdp
            });
            // Create and set local description (the answer)
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            // Wait for ICE gathering to complete
            const completeSdp = await this.waitForIceGathering(pc);
            this.events.onLog(`Answer ready for ${peerId}`, 'success');
            this.events.onAnswerReady(peerId, completeSdp);
        }
        catch (error) {
            this.events.onLog(`Failed to handle offer from ${peerId}: ${error}`, 'error');
            this.cleanupPeer(peerId);
            throw error;
        }
    }
    /**
     * Handle an incoming answer (we are the offerer)
     *
     * This completes the connection:
     * - Set remote description with the answer SDP
     * - ICE connectivity checks will run
     * - DataChannel will open
     */
    async handleAnswer(peerId, answerSdp) {
        const conn = this.peers.get(peerId);
        if (!conn) {
            this.events.onLog(`No pending connection for ${peerId}, ignoring answer`, 'warning');
            return;
        }
        if (conn.role !== 'offerer') {
            this.events.onLog(`Received answer but we are not the offerer for ${peerId}`, 'warning');
            return;
        }
        this.events.onLog(`Handling answer from ${peerId}`, 'info');
        // Check if we're in the correct state to receive an answer
        if (conn.pc.signalingState !== 'have-local-offer') {
            this.events.onLog(`Ignoring answer from ${peerId}: wrong signaling state (${conn.pc.signalingState})`, 'warning');
            return;
        }
        try {
            await conn.pc.setRemoteDescription({
                type: 'answer',
                sdp: answerSdp
            });
            // Connection will complete via ICE and DataChannel events
        }
        catch (error) {
            this.events.onLog(`Failed to handle answer from ${peerId}: ${error}`, 'error');
            this.cleanupPeer(peerId);
            throw error;
        }
    }
    /**
     * Send data to a peer via data channel
     */
    send(peerId, data) {
        const conn = this.peers.get(peerId);
        if (!conn || !conn.dc || conn.dc.readyState !== 'open') {
            return false;
        }
        try {
            if (typeof data === 'string') {
                conn.dc.send(data);
            }
            else {
                // Create a new ArrayBuffer from the Uint8Array
                const buffer = new ArrayBuffer(data.length);
                new Uint8Array(buffer).set(data);
                conn.dc.send(buffer);
            }
            return true;
        }
        catch (error) {
            this.events.onLog(`Failed to send data to ${peerId}: ${error}`, 'error');
            return false;
        }
    }
    /**
     * Broadcast data to all connected peers
     */
    broadcast(data) {
        // Pre-convert data if it's a Uint8Array
        let buffer = null;
        if (typeof data !== 'string') {
            buffer = new ArrayBuffer(data.length);
            new Uint8Array(buffer).set(data);
        }
        for (const [, conn] of this.peers) {
            if (conn.connected && conn.dc?.readyState === 'open') {
                try {
                    if (typeof data === 'string') {
                        conn.dc.send(data);
                    }
                    else {
                        conn.dc.send(buffer);
                    }
                }
                catch {
                    // Ignore errors on broadcast
                }
            }
        }
    }
    /**
     * Close connection to a peer
     */
    closePeer(peerId) {
        this.cleanupPeer(peerId);
    }
    /**
     * Close all connections
     */
    closeAll() {
        for (const peerId of this.peers.keys()) {
            this.cleanupPeer(peerId);
        }
    }
    /**
     * Replace the placeholder track with the actual screen share track.
     * Uses replaceTrack() which requires NO renegotiation - instant and seamless.
     * Returns true if tracks were replaced on at least one peer.
     */
    async addScreenShareTracks(screenStream) {
        let replacedAny = false;
        const videoTrack = screenStream.getVideoTracks()[0];
        if (!videoTrack) {
            this.events.onLog('No video track in screen share stream', 'error');
            return false;
        }
        for (const [peerId, conn] of this.peers) {
            if (!conn.connected || !conn.screenShareVideoSender)
                continue;
            try {
                // Replace placeholder with actual screen share track - NO renegotiation needed!
                await conn.screenShareVideoSender.replaceTrack(videoTrack);
                this.events.onLog(`Replaced screen share track for ${peerId} (no renegotiation)`, 'success');
                replacedAny = true;
            }
            catch (error) {
                this.events.onLog(`Failed to replace screen share track for ${peerId}: ${error}`, 'error');
            }
        }
        return replacedAny;
    }
    /**
     * Replace the screen share track back with the placeholder (black video).
     * Uses replaceTrack() which requires NO renegotiation.
     */
    async removeScreenShareTracks() {
        const placeholderStream = this.getPlaceholderStream();
        const placeholderTrack = placeholderStream.getVideoTracks()[0];
        if (!placeholderTrack) {
            this.events.onLog('No placeholder track available', 'error');
            return;
        }
        for (const [peerId, conn] of this.peers) {
            if (!conn.screenShareVideoSender)
                continue;
            try {
                // Replace back with placeholder - NO renegotiation needed!
                await conn.screenShareVideoSender.replaceTrack(placeholderTrack);
                this.events.onLog(`Restored placeholder track for ${peerId} (no renegotiation)`, 'info');
            }
            catch (error) {
                this.events.onLog(`Failed to restore placeholder for ${peerId}: ${error}`, 'error');
            }
        }
    }
    /**
     * Replace placeholder with screen share track for a specific peer (for late joiners).
     * Uses replaceTrack() which requires NO renegotiation.
     */
    async addScreenShareTracksToPeer(peerId, screenStream) {
        const conn = this.peers.get(peerId);
        if (!conn || !conn.connected || !conn.screenShareVideoSender)
            return false;
        const videoTrack = screenStream.getVideoTracks()[0];
        if (!videoTrack) {
            this.events.onLog('No video track in screen share stream', 'error');
            return false;
        }
        try {
            await conn.screenShareVideoSender.replaceTrack(videoTrack);
            this.events.onLog(`Replaced screen share track for late joiner ${peerId} (no renegotiation)`, 'success');
            return true;
        }
        catch (error) {
            this.events.onLog(`Failed to replace screen share track for ${peerId}: ${error}`, 'error');
            return false;
        }
    }
    /**
     * Handle a renegotiation offer (kept for backwards compatibility)
     * With the new replaceTrack approach, this should rarely be called.
     */
    async handleRenegotiationOffer(peerId, offerSdp) {
        const conn = this.peers.get(peerId);
        if (!conn || !conn.connected) {
            this.events.onLog(`No connection for renegotiation from ${peerId}`, 'warning');
            return;
        }
        try {
            await conn.pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
            const answer = await conn.pc.createAnswer();
            await conn.pc.setLocalDescription(answer);
            // For renegotiation, we can send immediately - ICE is already established
            await new Promise(resolve => setTimeout(resolve, 100));
            const sdp = conn.pc.localDescription?.sdp;
            if (!sdp) {
                throw new Error('No local description after setLocalDescription');
            }
            this.events.onLog(`Renegotiation answer ready for ${peerId}`, 'info');
            this.events.onRenegotiationAnswer(peerId, sdp);
        }
        catch (error) {
            this.events.onLog(`Failed to handle renegotiation offer from ${peerId}: ${error}`, 'error');
        }
    }
    /**
     * Handle a renegotiation answer (kept for backwards compatibility)
     * With the new replaceTrack approach, this should rarely be called.
     */
    async handleRenegotiationAnswer(peerId, answerSdp) {
        const conn = this.peers.get(peerId);
        if (!conn) {
            this.events.onLog(`No connection for renegotiation answer from ${peerId}`, 'warning');
            return;
        }
        try {
            await conn.pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
            this.events.onLog(`Renegotiation complete with ${peerId}`, 'success');
        }
        catch (error) {
            this.events.onLog(`Failed to handle renegotiation answer from ${peerId}: ${error}`, 'error');
        }
    }
    /**
     * Wait for ICE gathering to complete
     *
     * Returns the complete SDP with all ICE candidates embedded.
     * Uses a two-phase approach:
     * 1. Quick timeout (3s) - if we have candidates, proceed
     * 2. Full timeout (10s) - fallback if still gathering
     */
    waitForIceGathering(pc) {
        return new Promise((resolve, reject) => {
            let resolved = false;
            let candidateCount = 0;
            let quickTimeout;
            let fullTimeout;
            const doResolve = (reason) => {
                if (resolved)
                    return;
                resolved = true;
                if (quickTimeout)
                    clearTimeout(quickTimeout);
                if (fullTimeout)
                    clearTimeout(fullTimeout);
                if (pc.localDescription) {
                    this.events.onLog(`ICE gathering done (${reason}), ${candidateCount} candidates`, 'info');
                    resolve(pc.localDescription.sdp);
                }
                else {
                    reject(new Error('ICE gathering failed - no local description'));
                }
            };
            // Check if already complete
            if (pc.iceGatheringState === 'complete') {
                doResolve('already complete');
                return;
            }
            // Quick timeout - proceed if we have at least some candidates
            quickTimeout = setTimeout(() => {
                if (candidateCount > 0) {
                    doResolve('quick timeout with candidates');
                }
            }, 3000);
            // Full timeout - fallback
            fullTimeout = setTimeout(() => {
                doResolve('full timeout');
            }, this.ICE_GATHERING_TIMEOUT);
            pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === 'complete') {
                    doResolve('gathering complete');
                }
            };
            // Count candidates and detect end of gathering
            pc.onicecandidate = (event) => {
                if (event.candidate) {
                    candidateCount++;
                    this.events.onLog(`ICE candidate gathered: ${event.candidate.type || 'unknown'}`, 'info');
                }
                else {
                    // Null candidate = end of gathering
                    doResolve('null candidate');
                }
            };
        });
    }
    /**
     * Setup event handlers for RTCPeerConnection
     */
    setupPeerConnectionEvents(peerId, pc) {
        // Handle incoming remote media streams
        pc.ontrack = (event) => {
            const conn = this.peers.get(peerId);
            if (!conn)
                return;
            const stream = event.streams?.[0] || new MediaStream([event.track]);
            const streamId = stream.id;
            this.events.onLog(`Received ${event.track.kind} track from ${peerId}, stream: ${streamId}`, 'success');
            // First stream we receive is the camera stream
            if (!conn.hasInitialStream) {
                conn.hasInitialStream = true;
                conn.initialStreamId = streamId;
                this.events.onLog(`Initial camera stream from ${peerId}: ${streamId}`, 'info');
                this.events.onStream(peerId, stream);
            }
            else if (streamId === conn.initialStreamId) {
                // Same stream as initial (e.g., additional track on same stream)
                this.events.onLog(`Additional track on camera stream from ${peerId}`, 'info');
                this.events.onStream(peerId, stream);
            }
            else {
                // Different stream = screen share (placeholder or actual)
                conn.screenShareStream = stream;
                this.events.onLog(`Screen share stream from ${peerId}: ${streamId}`, 'info');
                // Note: We don't call onScreenShare here - it will be called when we receive
                // the screen share 'start' message via data channel. This ensures we only
                // show the screen share UI when someone is actually sharing.
            }
        };
        pc.oniceconnectionstatechange = () => {
            const state = pc.iceConnectionState;
            this.events.onLog(`ICE state for ${peerId}: ${state}`, 'info');
            const conn = this.peers.get(peerId);
            if (!conn)
                return;
            if (state === 'connected' || state === 'completed') {
                // Clear any disconnect timer
                if (conn.disconnectTimer) {
                    clearTimeout(conn.disconnectTimer);
                    conn.disconnectTimer = undefined;
                }
                // Log the selected ICE candidate pair for debugging
                this.logSelectedCandidatePair(pc, peerId);
                if (!conn.connected) {
                    conn.connected = true;
                    this.events.onConnect(peerId);
                }
            }
            else if (state === 'disconnected') {
                // Don't fail immediately - give it 5 seconds to reconnect
                if (!conn.disconnectTimer) {
                    this.events.onLog(`Peer ${peerId} disconnected, waiting for reconnection...`, 'warning');
                    conn.disconnectTimer = setTimeout(() => {
                        this.handleConnectionFailure(peerId, 'disconnected-timeout');
                    }, 5000);
                }
            }
            else if (state === 'failed' || state === 'closed') {
                // Clear disconnect timer if any
                if (conn.disconnectTimer) {
                    clearTimeout(conn.disconnectTimer);
                    conn.disconnectTimer = undefined;
                }
                this.handleConnectionFailure(peerId, state);
            }
        };
        pc.onconnectionstatechange = () => {
            const state = pc.connectionState;
            this.events.onLog(`Connection state for ${peerId}: ${state}`, 'info');
            const conn = this.peers.get(peerId);
            if (!conn)
                return;
            if (state === 'connected') {
                // Clear any disconnect timer
                if (conn.disconnectTimer) {
                    clearTimeout(conn.disconnectTimer);
                    conn.disconnectTimer = undefined;
                }
                if (!conn.connected) {
                    conn.connected = true;
                    this.events.onConnect(peerId);
                }
            }
            else if (state === 'failed' || state === 'closed') {
                // If ICE already set a disconnect timer, let it handle the failure
                // This gives the connection a chance to recover
                if (conn.disconnectTimer) {
                    this.events.onLog(`Connection state ${state} but waiting for ICE timeout`, 'info');
                    return;
                }
                // Only fail immediately if we were never connected (initial connection failed)
                // If we were connected before, give it a grace period
                if (conn.connected) {
                    this.events.onLog(`Connection state ${state}, waiting for reconnection...`, 'warning');
                    conn.disconnectTimer = setTimeout(() => {
                        this.handleConnectionFailure(peerId, `${state}-timeout`);
                    }, 5000);
                }
                else {
                    this.handleConnectionFailure(peerId, state);
                }
            }
        };
    }
    /**
     * Setup event handlers for RTCDataChannel
     */
    setupDataChannelEvents(peerId, dc) {
        dc.onopen = () => {
            this.events.onLog(`DataChannel opened with ${peerId}`, 'success');
            const conn = this.peers.get(peerId);
            if (conn && !conn.connected) {
                conn.connected = true;
                this.events.onConnect(peerId);
            }
        };
        dc.onclose = () => {
            this.events.onLog(`DataChannel closed with ${peerId}`, 'warning');
            // If already waiting on a disconnect timer, don't trigger another failure
            const conn = this.peers.get(peerId);
            if (conn?.disconnectTimer) {
                return;
            }
            this.handleConnectionFailure(peerId, 'datachannel-closed');
        };
        dc.onerror = () => {
            this.events.onLog(`DataChannel error with ${peerId}`, 'error');
            this.events.onError(peerId, new Error('DataChannel error'));
        };
        dc.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                this.events.onData(peerId, new Uint8Array(event.data));
            }
            else if (typeof event.data === 'string') {
                this.events.onData(peerId, new TextEncoder().encode(event.data));
            }
        };
        // Set binary type
        dc.binaryType = 'arraybuffer';
    }
    /**
     * Handle connection failure
     */
    handleConnectionFailure(peerId, reason) {
        const conn = this.peers.get(peerId);
        if (!conn)
            return;
        this.events.onLog(`Connection failure for ${peerId}: ${reason}`, 'warning');
        const wasConnected = conn.connected;
        this.cleanupPeer(peerId);
        if (wasConnected) {
            this.events.onClose(peerId);
        }
    }
    /**
     * Cleanup a peer connection
     */
    cleanupPeer(peerId) {
        const conn = this.peers.get(peerId);
        if (!conn)
            return;
        // Clear disconnect timer if any
        if (conn.disconnectTimer) {
            clearTimeout(conn.disconnectTimer);
            conn.disconnectTimer = undefined;
        }
        try {
            if (conn.dc) {
                conn.dc.close();
            }
            conn.pc.close();
        }
        catch {
            // Ignore errors during cleanup
        }
        this.peers.delete(peerId);
    }
    /**
     * Log selected ICE candidate pair for debugging connection issues
     */
    async logSelectedCandidatePair(pc, peerId) {
        try {
            const stats = await pc.getStats();
            stats.forEach((report) => {
                if (report.type === 'candidate-pair' && report.state === 'succeeded') {
                    const localId = report.localCandidateId;
                    const remoteId = report.remoteCandidateId;
                    let localCandidate = null;
                    let remoteCandidate = null;
                    stats.forEach((s) => {
                        if (s.id === localId)
                            localCandidate = s;
                        if (s.id === remoteId)
                            remoteCandidate = s;
                    });
                    if (localCandidate && remoteCandidate) {
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const local = localCandidate;
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const remote = remoteCandidate;
                        this.events.onLog(`ICE pair for ${peerId}: local=${local.candidateType}(${local.protocol}:${local.address}:${local.port}) ` +
                            `remote=${remote.candidateType}(${remote.protocol}:${remote.address}:${remote.port})`, 'info');
                    }
                }
            });
        }
        catch (e) {
            // Ignore stats errors
        }
    }
}
//# sourceMappingURL=PeerManager.js.map