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
import { SSWebRTCProvider } from './core/SSWebRTCProvider';
import { SSMeetError } from './errors/SSMeetError';
// ============================================================================
// SSMeet Class
// ============================================================================
export class SSMeet {
    config;
    provider = null;
    localStream = null;
    eventListeners = new Map();
    peerInfoMap = new Map();
    constructor(config) {
        this.validateConfig(config);
        this.config = config;
    }
    // ============================================================================
    // Event Emitter
    // ============================================================================
    /**
     * Subscribe to an event
     */
    on(event, callback) {
        if (!this.eventListeners.has(event)) {
            this.eventListeners.set(event, new Set());
        }
        this.eventListeners.get(event).add(callback);
        // Return unsubscribe function
        return () => {
            this.eventListeners.get(event)?.delete(callback);
        };
    }
    /**
     * Unsubscribe from an event
     */
    off(event, callback) {
        this.eventListeners.get(event)?.delete(callback);
    }
    /**
     * Subscribe to an event once
     */
    once(event, callback) {
        const wrappedCallback = ((...args) => {
            this.off(event, wrappedCallback);
            callback(...args);
        });
        return this.on(event, wrappedCallback);
    }
    emit(event, ...args) {
        const listeners = this.eventListeners.get(event);
        if (listeners) {
            for (const callback of listeners) {
                try {
                    callback(...args);
                }
                catch (error) {
                    console.error(`Error in ${event} event handler:`, error);
                }
            }
        }
    }
    // ============================================================================
    // Connection Management
    // ============================================================================
    /**
     * Set local media stream before connecting
     */
    setLocalStream(stream) {
        this.localStream = stream;
        if (this.provider) {
            this.provider.setLocalStream(stream);
        }
    }
    /**
     * Get current local media stream
     */
    getLocalStream() {
        return this.localStream;
    }
    /**
     * Connect to the meeting
     */
    async connect() {
        if (this.provider) {
            throw SSMeetError.alreadyConnected();
        }
        try {
            this.provider = new SSWebRTCProvider(this.config.roomId, {
                substrateEndpoint: this.config.endpoint,
                peerId: this.config.identity.peerId,
                documentId: this.config.roomId,
                mnemonic: this.config.identity.mnemonic,
                username: this.config.identity.displayName,
                roomKey: this.config.options?.roomKey,
                appTopic: this.config.options?.appTopic,
                turnKeyId: this.config.turn?.keyId,
                turnApiToken: this.config.turn?.apiToken,
                forceRelay: this.config.options?.forceRelay,
                presenceExpiry: this.config.options?.presenceExpiry,
                onStatus: (status, message) => {
                    this.emit('status', status, message);
                },
                onPeerConnect: (peerId) => {
                    this.emit('peerConnected', peerId);
                },
                onPeerDisconnect: (peerId) => {
                    this.emit('peerDisconnected', peerId);
                    // Check if peer left entirely
                    const knownPeers = this.provider?.getPeerManager().getConnectedPeers() || [];
                    if (!knownPeers.includes(peerId)) {
                        this.peerInfoMap.delete(peerId);
                        this.emit('peerLeft', peerId);
                    }
                },
                onStream: (peerId, stream) => {
                    this.emit('stream', peerId, stream);
                },
                onData: (peerId, data) => {
                    try {
                        const decoded = new TextDecoder().decode(data);
                        const parsed = JSON.parse(decoded);
                        this.emit('data', peerId, parsed);
                    }
                    catch {
                        // If not JSON, emit raw data
                        this.emit('data', peerId, data);
                    }
                },
                onLog: (message, type) => {
                    if (this.config.options?.debug || type === 'error') {
                        this.emit('log', message, type);
                    }
                    // Handle peer discovery from logs
                    if (message.startsWith('Discovered peer:') || message.startsWith('Peer reconnected:')) {
                        // Peer info will be updated via the signaling layer
                    }
                }
            });
            // Set local stream if already set
            if (this.localStream) {
                this.provider.setLocalStream(this.localStream);
            }
            await this.provider.connect();
        }
        catch (error) {
            this.provider = null;
            throw SSMeetError.connectionFailed(error instanceof Error ? error.message : 'Connection failed', error instanceof Error ? error : undefined);
        }
    }
    /**
     * Disconnect from the meeting
     */
    async disconnect() {
        if (!this.provider) {
            return;
        }
        try {
            await this.provider.disconnect();
        }
        finally {
            this.provider = null;
            this.peerInfoMap.clear();
            this.eventListeners.clear();
        }
    }
    /**
     * Remove all event listeners
     */
    removeAllListeners() {
        this.eventListeners.clear();
    }
    /**
     * Check if connected
     */
    isConnected() {
        return this.provider?.getStatus() === 'connected';
    }
    /**
     * Get current connection status
     */
    getStatus() {
        return this.provider?.getStatus() ?? 'disconnected';
    }
    // ============================================================================
    // Peer Information
    // ============================================================================
    /**
     * Get list of connected peer IDs
     */
    getConnectedPeers() {
        return this.provider?.getConnectedPeers() ?? [];
    }
    /**
     * Get peer information
     */
    getPeerInfo(peerId) {
        return this.peerInfoMap.get(peerId);
    }
    /**
     * Get all peer information
     */
    getAllPeers() {
        return Array.from(this.peerInfoMap.values());
    }
    // ============================================================================
    // Data Transmission
    // ============================================================================
    /**
     * Send data to a specific peer
     */
    send(peerId, data) {
        if (!this.provider) {
            throw SSMeetError.notConnected();
        }
        const encoded = typeof data === 'string' ? data : JSON.stringify(data);
        return this.provider.send(peerId, encoded);
    }
    /**
     * Broadcast data to all connected peers
     */
    broadcast(data) {
        if (!this.provider) {
            throw SSMeetError.notConnected();
        }
        const encoded = typeof data === 'string' ? data : JSON.stringify(data);
        this.provider.broadcast(encoded);
    }
    // ============================================================================
    // Room Information
    // ============================================================================
    /**
     * Get room ID
     */
    getRoomId() {
        return this.config.roomId;
    }
    /**
     * Get peer ID
     */
    getPeerId() {
        return this.config.identity.peerId;
    }
    /**
     * Get display name
     */
    getDisplayName() {
        return this.config.identity.displayName;
    }
    // ============================================================================
    // Internal Helpers
    // ============================================================================
    validateConfig(config) {
        if (!config.roomId) {
            throw SSMeetError.invalidConfig('roomId is required');
        }
        if (!config.endpoint) {
            throw SSMeetError.invalidConfig('endpoint is required');
        }
        if (!config.identity?.peerId) {
            throw SSMeetError.invalidConfig('identity.peerId is required');
        }
        if (!config.identity?.mnemonic) {
            throw SSMeetError.invalidConfig('identity.mnemonic is required');
        }
    }
}
//# sourceMappingURL=SSMeet.js.map