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
import { getHandshakeChannel, getPresenceChannel, isOfferer } from './types';
/**
 * SignalingManager coordinates peer discovery and WebRTC signaling.
 *
 * Key principles:
 * 1. Presence written once with expiry (no heartbeats)
 * 2. Older peer (lower join timestamp) sends offer
 * 3. Presence timestamp change indicates reconnection
 * 4. Uses subscribe API for real-time updates
 */
export class SignalingManager {
    store;
    documentId;
    peerId;
    username;
    events;
    // Our join timestamp (set when we publish presence)
    joinTime = 0;
    // Known peers from presence (peerId -> PresenceValue)
    knownPeers = new Map();
    // Processed offers/answers (to avoid duplicate handling)
    processedOffers = new Set();
    processedAnswers = new Set();
    // Subscription cleanup function
    unsubscribe = null;
    constructor(config) {
        this.store = config.store;
        this.documentId = config.documentId;
        this.peerId = config.peerId;
        this.username = config.username;
        this.events = config.events;
    }
    /**
     * Get our join time
     */
    getJoinTime() {
        return this.joinTime;
    }
    /**
     * Get known peers
     */
    getKnownPeers() {
        return new Map(this.knownPeers);
    }
    /**
     * Get known peer IDs
     */
    getKnownPeerIds() {
        return Array.from(this.knownPeers.keys());
    }
    /**
     * Check if we should be the offerer for a peer (older peer offers)
     */
    shouldOffer(otherPeerId) {
        const otherPresence = this.knownPeers.get(otherPeerId);
        if (!otherPresence)
            return false;
        return isOfferer(this.joinTime, otherPresence.timestamp, this.peerId, otherPeerId);
    }
    /**
     * Check if a peer is known
     */
    hasPeer(peerId) {
        return this.knownPeers.has(peerId);
    }
    /**
     * Add a peer discovered via gossip (data channel)
     * Returns true if this is a new peer we didn't know about
     */
    addPeerFromGossip(peerInfo) {
        // Skip our own peer ID
        if (peerInfo.peerId === this.peerId)
            return false;
        // Check if we already know this peer
        const existingPresence = this.knownPeers.get(peerInfo.peerId);
        if (!existingPresence) {
            // New peer discovered via gossip
            const presence = {
                type: 'presence',
                peerId: peerInfo.peerId,
                timestamp: peerInfo.joinTime,
                username: peerInfo.username
            };
            this.knownPeers.set(peerInfo.peerId, presence);
            this.events.onLog(`Discovered peer via gossip: ${peerInfo.username || peerInfo.peerId}`, 'success');
            return true;
        }
        else if (peerInfo.joinTime !== existingPresence.timestamp) {
            // Peer reconnected (different join time)
            const presence = {
                type: 'presence',
                peerId: peerInfo.peerId,
                timestamp: peerInfo.joinTime,
                username: peerInfo.username
            };
            this.knownPeers.set(peerInfo.peerId, presence);
            this.clearProcessedForPeer(peerInfo.peerId);
            this.events.onLog(`Peer reconnected (via gossip): ${peerInfo.username || peerInfo.peerId}`, 'info');
            return true;
        }
        return false;
    }
    /**
     * Republish presence to Statement Store
     * Called when we discover unknown peers via gossip
     */
    async republishPresence() {
        this.events.onLog('Republishing presence for peer discovery', 'info');
        return this.publishPresence();
    }
    /**
     * Start the signaling manager
     */
    async start() {
        // Set join time and publish presence (once, with expiry)
        this.joinTime = Date.now();
        await this.publishPresence();
        // Subscribe to incoming statements
        this.unsubscribe = this.store.onStatement((value) => {
            this.handleStatement(value);
        });
        // Process any cached statements (replay from subscription)
        await this.processExistingStatements();
        this.events.onLog('Signaling manager started (subscribe mode)', 'success');
    }
    /**
     * Stop the signaling manager
     */
    stop() {
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        this.knownPeers.clear();
        this.processedOffers.clear();
        this.processedAnswers.clear();
        this.events.onLog('Signaling manager stopped', 'info');
    }
    /**
     * Publish our presence (once, with store-level expiry)
     */
    async publishPresence() {
        const channel = getPresenceChannel(this.documentId, this.peerId);
        const value = {
            type: 'presence',
            peerId: this.peerId,
            timestamp: this.joinTime,
            username: this.username
        };
        try {
            const result = await this.store.write(channel, value);
            if (result) {
                this.events.onLog(`Published presence (expires in 30s)`, 'blockchain');
            }
            return result;
        }
        catch (error) {
            const msg = error instanceof Error ? error.message : 'Unknown error';
            this.events.onLog(`Presence write error: ${msg}`, 'error');
            return false;
        }
    }
    /**
     * Send an offer to a peer (we are the older peer)
     * Writes to shared handshake channel
     */
    async sendOffer(to, sdp) {
        const otherPresence = this.knownPeers.get(to);
        if (!otherPresence) {
            this.events.onLog(`Cannot send offer to ${to}: peer not known`, 'error');
            return false;
        }
        if (!this.shouldOffer(to)) {
            this.events.onLog(`Cannot send offer to ${to}: we are not the offerer`, 'error');
            return false;
        }
        // Use shared handshake channel (sorted alphabetically)
        const channel = getHandshakeChannel(this.documentId, this.peerId, to);
        const value = {
            type: 'offer',
            from: this.peerId,
            to,
            sdp,
            timestamp: Date.now()
        };
        this.events.onLog(`Sending offer to ${to}`, 'blockchain');
        return this.store.write(channel, value);
    }
    /**
     * Send an answer to a peer (we are the newer peer)
     * Writes to same handshake channel (overwrites the offer)
     */
    async sendAnswer(to, sdp) {
        if (this.shouldOffer(to)) {
            this.events.onLog(`Cannot send answer to ${to}: we are not the answerer`, 'error');
            return false;
        }
        // Use same handshake channel as the offer (sorted alphabetically)
        const channel = getHandshakeChannel(this.documentId, this.peerId, to);
        const value = {
            type: 'answer',
            from: this.peerId,
            to,
            sdp,
            timestamp: Date.now()
        };
        this.events.onLog(`Sending answer to ${to}`, 'blockchain');
        return this.store.write(channel, value);
    }
    /**
     * Process existing cached statements (from subscription replay)
     */
    async processExistingStatements() {
        // Process presences
        const presences = await this.store.readPresences();
        for (const [, value] of presences) {
            if (value.type === 'presence') {
                this.handlePresence(value);
            }
        }
        // Process handshakes
        const handshakes = await this.store.readHandshakes();
        for (const [, value] of handshakes) {
            if (value.type === 'offer' || value.type === 'answer') {
                this.handleHandshake(value);
            }
        }
    }
    /**
     * Handle an incoming statement from subscription
     */
    handleStatement(value) {
        if (value.type === 'presence') {
            this.handlePresence(value);
        }
        else if (value.type === 'offer' || value.type === 'answer') {
            this.handleHandshake(value);
        }
    }
    /**
     * Handle a presence statement
     */
    handlePresence(presence) {
        // Skip our own presence
        if (presence.peerId === this.peerId)
            return;
        // Check if this is a new peer or a reconnected peer
        const existingPresence = this.knownPeers.get(presence.peerId);
        if (!existingPresence) {
            // New peer discovered
            this.knownPeers.set(presence.peerId, presence);
            this.events.onLog(`Discovered peer: ${presence.username || presence.peerId}`, 'success');
            this.events.onPeerDiscovered(presence.peerId, presence.timestamp, presence.username);
        }
        else if (presence.timestamp !== existingPresence.timestamp) {
            // Peer reconnected (timestamp changed = new session)
            this.knownPeers.set(presence.peerId, presence);
            this.clearProcessedForPeer(presence.peerId);
            this.events.onLog(`Peer reconnected: ${presence.username || presence.peerId}`, 'info');
            this.events.onPeerDiscovered(presence.peerId, presence.timestamp, presence.username);
        }
    }
    /**
     * Handle a handshake statement (offer or answer)
     */
    handleHandshake(value) {
        if (value.type === 'offer') {
            this.handleOffer(value);
        }
        else {
            this.handleAnswer(value);
        }
    }
    /**
     * Handle an incoming offer
     */
    handleOffer(offer) {
        // Only process messages addressed to us
        if (offer.to !== this.peerId)
            return;
        // Check for duplicate processing
        const processKey = `offer:${offer.from}:${offer.timestamp}`;
        if (this.processedOffers.has(processKey))
            return;
        // Verify the sender should be the offerer (they are older)
        const senderPresence = this.knownPeers.get(offer.from);
        if (senderPresence && !isOfferer(senderPresence.timestamp, this.joinTime, offer.from, this.peerId)) {
            this.events.onLog(`Ignoring invalid offer from ${offer.from}: they should not be offerer`, 'warning');
            return;
        }
        // Mark as processed
        this.processedOffers.add(processKey);
        this.events.onLog(`Received offer from ${offer.from}`, 'blockchain');
        this.events.onOfferReceived(offer.from, offer.sdp);
    }
    /**
     * Handle an incoming answer
     */
    handleAnswer(answer) {
        // Only process messages addressed to us
        if (answer.to !== this.peerId)
            return;
        // Check for duplicate processing
        const processKey = `answer:${answer.from}:${answer.timestamp}`;
        if (this.processedAnswers.has(processKey))
            return;
        // Verify we should be the offerer (we are older)
        const senderPresence = this.knownPeers.get(answer.from);
        if (senderPresence && !isOfferer(this.joinTime, senderPresence.timestamp, this.peerId, answer.from)) {
            this.events.onLog(`Ignoring invalid answer from ${answer.from}: we should not be offerer`, 'warning');
            return;
        }
        // Mark as processed
        this.processedAnswers.add(processKey);
        this.events.onLog(`Received answer from ${answer.from}`, 'blockchain');
        this.events.onAnswerReceived(answer.from, answer.sdp);
    }
    /**
     * Clear processed offers/answers for a peer (when they reconnect)
     */
    clearProcessedForPeer(peerId) {
        const toRemove = [];
        for (const key of this.processedOffers) {
            if (key.startsWith(`offer:${peerId}:`)) {
                toRemove.push(key);
            }
        }
        for (const key of toRemove) {
            this.processedOffers.delete(key);
        }
        toRemove.length = 0;
        for (const key of this.processedAnswers) {
            if (key.startsWith(`answer:${peerId}:`)) {
                toRemove.push(key);
            }
        }
        for (const key of toRemove) {
            this.processedAnswers.delete(key);
        }
    }
}
//# sourceMappingURL=SignalingManager.js.map