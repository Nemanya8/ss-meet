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

import type { StatementStore } from './StatementStore'
import {
  getHandshakeChannel,
  getPresenceChannel,
  isOfferer,
  type AnswerValue,
  type ChannelValue,
  type GossipPeerInfo,
  type LogType,
  type OfferValue,
  type PresenceValue
} from './types'

export interface SignalingEvents {
  /** Called when a new peer is discovered via presence */
  onPeerDiscovered: (peerId: string, joinTime: number, username?: string) => void
  /** Called when an offer is received (we are the answerer) */
  onOfferReceived: (from: string, sdp: string) => void
  /** Called when an answer is received (we are the offerer) */
  onAnswerReceived: (from: string, sdp: string) => void
  /** Logging callback */
  onLog: (message: string, type: LogType) => void
}

export interface SignalingConfig {
  store: StatementStore
  documentId: string
  peerId: string
  username?: string
  events: SignalingEvents
  /** Presence expiry in seconds (default: 600 = 10 minutes). Used for cleanup. */
  presenceExpiry?: number
}

/** Extended presence with tracking info */
interface TrackedPresence extends PresenceValue {
  /** When we last received/confirmed this presence */
  lastSeenAt: number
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
export class SignalingManager {
  private store: StatementStore
  private documentId: string
  private peerId: string
  private username?: string
  private events: SignalingEvents

  // Our join timestamp (set when we publish presence)
  private joinTime: number = 0

  // Known peers from presence (peerId -> TrackedPresence)
  private knownPeers: Map<string, TrackedPresence> = new Map()

  // Processed offers/answers (to avoid duplicate handling)
  private processedOffers: Set<string> = new Set()
  private processedAnswers: Set<string> = new Set()

  // Subscription cleanup function
  private unsubscribe: (() => void) | null = null

  // Peer cleanup timer
  private cleanupTimer: ReturnType<typeof setInterval> | null = null
  private readonly CLEANUP_INTERVAL = 30000 // 30 seconds
  private readonly DEFAULT_PRESENCE_EXPIRY = 600 // 10 minutes in seconds

  // Configured presence expiry
  private presenceExpiry: number

  constructor(config: SignalingConfig) {
    this.store = config.store
    this.documentId = config.documentId
    this.peerId = config.peerId
    this.username = config.username
    this.events = config.events
    this.presenceExpiry = config.presenceExpiry ?? this.DEFAULT_PRESENCE_EXPIRY
  }

  /**
   * Get our join time
   */
  getJoinTime(): number {
    return this.joinTime
  }

  /**
   * Get known peers
   */
  getKnownPeers(): Map<string, PresenceValue> {
    return new Map(this.knownPeers)
  }

  /**
   * Get known peer IDs
   */
  getKnownPeerIds(): string[] {
    return Array.from(this.knownPeers.keys())
  }

  /**
   * Check if we should be the offerer for a peer (older peer offers)
   */
  shouldOffer(otherPeerId: string): boolean {
    const otherPresence = this.knownPeers.get(otherPeerId)
    if (!otherPresence) return false

    return isOfferer(this.joinTime, otherPresence.timestamp, this.peerId, otherPeerId)
  }

  /**
   * Check if a peer is known
   */
  hasPeer(peerId: string): boolean {
    return this.knownPeers.has(peerId)
  }

  /**
   * Add a peer discovered via gossip (data channel)
   * Returns true if this is a new peer we didn't know about
   */
  addPeerFromGossip(peerInfo: GossipPeerInfo): boolean {
    // Skip our own peer ID
    if (peerInfo.peerId === this.peerId) return false

    // Check if we already know this peer
    const existingPresence = this.knownPeers.get(peerInfo.peerId)
    const now = Date.now()

    if (!existingPresence) {
      // New peer discovered via gossip
      const tracked: TrackedPresence = {
        type: 'presence',
        peerId: peerInfo.peerId,
        timestamp: peerInfo.joinTime,
        username: peerInfo.username,
        lastSeenAt: now
      }
      this.knownPeers.set(peerInfo.peerId, tracked)
      this.events.onLog(`Discovered peer via gossip: ${peerInfo.username || peerInfo.peerId}`, 'success')
      return true
    } else if (peerInfo.joinTime !== existingPresence.timestamp) {
      // Peer reconnected (different join time)
      const tracked: TrackedPresence = {
        type: 'presence',
        peerId: peerInfo.peerId,
        timestamp: peerInfo.joinTime,
        username: peerInfo.username,
        lastSeenAt: now
      }
      this.knownPeers.set(peerInfo.peerId, tracked)
      this.clearProcessedForPeer(peerInfo.peerId)
      this.events.onLog(`Peer reconnected (via gossip): ${peerInfo.username || peerInfo.peerId}`, 'info')
      return true
    } else {
      // Same presence, just update lastSeenAt
      existingPresence.lastSeenAt = now
    }

    return false
  }

  /**
   * Republish presence to Statement Store
   * Called when we discover unknown peers via gossip
   */
  async republishPresence(): Promise<boolean> {
    this.events.onLog('Republishing presence for peer discovery', 'info')
    return this.publishPresence()
  }

  /**
   * Start the signaling manager
   */
  async start(): Promise<void> {
    // Set join time and publish presence (once, with expiry)
    this.joinTime = Date.now()
    await this.publishPresence()

    // Subscribe to incoming statements
    this.unsubscribe = this.store.onStatement((value) => {
      this.handleStatement(value)
    })

    // Process any cached statements (replay from subscription)
    await this.processExistingStatements()

    // Start periodic cleanup of expired peers
    this.startCleanupTimer()

    this.events.onLog('Signaling manager started (subscribe mode)', 'success')
  }

  /**
   * Stop the signaling manager
   */
  stop(): void {
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }

    this.stopCleanupTimer()

    this.knownPeers.clear()
    this.processedOffers.clear()
    this.processedAnswers.clear()

    this.events.onLog('Signaling manager stopped', 'info')
  }

  /**
   * Publish our presence (once, with store-level expiry)
   */
  async publishPresence(): Promise<boolean> {
    const channel = getPresenceChannel(this.documentId, this.peerId)
    const value: PresenceValue = {
      type: 'presence',
      peerId: this.peerId,
      timestamp: this.joinTime,
      username: this.username
    }

    try {
      const result = await this.store.write(channel, value)
      if (result) {
        this.events.onLog(`Published presence (expires in 30s)`, 'blockchain')
      }
      return result
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error'
      this.events.onLog(`Presence write error: ${msg}`, 'error')
      return false
    }
  }

  /**
   * Send an offer to a peer (we are the older peer)
   * Writes to shared handshake channel
   */
  async sendOffer(to: string, sdp: string): Promise<boolean> {
    const otherPresence = this.knownPeers.get(to)
    if (!otherPresence) {
      this.events.onLog(`Cannot send offer to ${to}: peer not known`, 'error')
      return false
    }

    if (!this.shouldOffer(to)) {
      this.events.onLog(`Cannot send offer to ${to}: we are not the offerer`, 'error')
      return false
    }

    // Use shared handshake channel (sorted alphabetically)
    const channel = getHandshakeChannel(this.documentId, this.peerId, to)
    const value: OfferValue = {
      type: 'offer',
      from: this.peerId,
      to,
      sdp,
      timestamp: Date.now()
    }

    this.events.onLog(`Sending offer to ${to}`, 'blockchain')
    return this.store.write(channel, value)
  }

  /**
   * Send an answer to a peer (we are the newer peer)
   * Writes to same handshake channel (overwrites the offer)
   */
  async sendAnswer(to: string, sdp: string): Promise<boolean> {
    if (this.shouldOffer(to)) {
      this.events.onLog(`Cannot send answer to ${to}: we are not the answerer`, 'error')
      return false
    }

    // Use same handshake channel as the offer (sorted alphabetically)
    const channel = getHandshakeChannel(this.documentId, this.peerId, to)
    const value: AnswerValue = {
      type: 'answer',
      from: this.peerId,
      to,
      sdp,
      timestamp: Date.now()
    }

    this.events.onLog(`Sending answer to ${to}`, 'blockchain')
    return this.store.write(channel, value)
  }

  /**
   * Process existing cached statements (from subscription replay)
   */
  private async processExistingStatements(): Promise<void> {
    // Process presences
    const presences = await this.store.readPresences()
    for (const [, value] of presences) {
      if (value.type === 'presence') {
        this.handlePresence(value)
      }
    }

    // Process handshakes
    const handshakes = await this.store.readHandshakes()
    for (const [, value] of handshakes) {
      if (value.type === 'offer' || value.type === 'answer') {
        this.handleHandshake(value)
      }
    }
  }

  /**
   * Handle an incoming statement from subscription
   */
  private handleStatement(value: ChannelValue): void {
    if (value.type === 'presence') {
      this.handlePresence(value)
    } else if (value.type === 'offer' || value.type === 'answer') {
      this.handleHandshake(value)
    }
  }

  /**
   * Handle a presence statement
   */
  private handlePresence(presence: PresenceValue): void {
    // Skip our own presence
    if (presence.peerId === this.peerId) return

    // Check if this is a new peer or a reconnected peer
    const existingPresence = this.knownPeers.get(presence.peerId)
    const now = Date.now()

    if (!existingPresence) {
      // New peer discovered
      const tracked: TrackedPresence = { ...presence, lastSeenAt: now }
      this.knownPeers.set(presence.peerId, tracked)
      this.events.onLog(`Discovered peer: ${presence.username || presence.peerId}`, 'success')
      this.events.onPeerDiscovered(presence.peerId, presence.timestamp, presence.username)
    } else if (presence.timestamp !== existingPresence.timestamp) {
      // Peer reconnected (timestamp changed = new session)
      const tracked: TrackedPresence = { ...presence, lastSeenAt: now }
      this.knownPeers.set(presence.peerId, tracked)
      this.clearProcessedForPeer(presence.peerId)
      this.events.onLog(`Peer reconnected: ${presence.username || presence.peerId}`, 'info')
      this.events.onPeerDiscovered(presence.peerId, presence.timestamp, presence.username)
    } else {
      // Same presence, just update lastSeenAt
      existingPresence.lastSeenAt = now
    }
  }

  /**
   * Handle a handshake statement (offer or answer)
   */
  private handleHandshake(value: OfferValue | AnswerValue): void {
    if (value.type === 'offer') {
      this.handleOffer(value)
    } else {
      this.handleAnswer(value)
    }
  }

  /**
   * Handle an incoming offer
   */
  private handleOffer(offer: OfferValue): void {
    // Only process messages addressed to us
    if (offer.to !== this.peerId) return

    // Check for duplicate processing
    const processKey = `offer:${offer.from}:${offer.timestamp}`
    if (this.processedOffers.has(processKey)) return

    // Verify the sender should be the offerer (they are older)
    const senderPresence = this.knownPeers.get(offer.from)
    if (senderPresence && !isOfferer(senderPresence.timestamp, this.joinTime, offer.from, this.peerId)) {
      this.events.onLog(`Ignoring invalid offer from ${offer.from}: they should not be offerer`, 'warning')
      return
    }

    // Mark as processed
    this.processedOffers.add(processKey)

    this.events.onLog(`Received offer from ${offer.from}`, 'blockchain')
    this.events.onOfferReceived(offer.from, offer.sdp)
  }

  /**
   * Handle an incoming answer
   */
  private handleAnswer(answer: AnswerValue): void {
    // Only process messages addressed to us
    if (answer.to !== this.peerId) return

    // Check for duplicate processing
    const processKey = `answer:${answer.from}:${answer.timestamp}`
    if (this.processedAnswers.has(processKey)) return

    // Verify we should be the offerer (we are older)
    const senderPresence = this.knownPeers.get(answer.from)
    if (senderPresence && !isOfferer(this.joinTime, senderPresence.timestamp, this.peerId, answer.from)) {
      this.events.onLog(`Ignoring invalid answer from ${answer.from}: we should not be offerer`, 'warning')
      return
    }

    // Mark as processed
    this.processedAnswers.add(processKey)

    this.events.onLog(`Received answer from ${answer.from}`, 'blockchain')
    this.events.onAnswerReceived(answer.from, answer.sdp)
  }

  /**
   * Clear processed offers/answers for a peer (when they reconnect)
   */
  private clearProcessedForPeer(peerId: string): void {
    const toRemove: string[] = []

    for (const key of this.processedOffers) {
      if (key.startsWith(`offer:${peerId}:`)) {
        toRemove.push(key)
      }
    }
    for (const key of toRemove) {
      this.processedOffers.delete(key)
    }

    toRemove.length = 0
    for (const key of this.processedAnswers) {
      if (key.startsWith(`answer:${peerId}:`)) {
        toRemove.push(key)
      }
    }
    for (const key of toRemove) {
      this.processedAnswers.delete(key)
    }
  }

  /**
   * Start the periodic cleanup timer for expired peers
   */
  private startCleanupTimer(): void {
    this.stopCleanupTimer()
    this.cleanupTimer = setInterval(() => {
      this.cleanupExpiredPeers()
    }, this.CLEANUP_INTERVAL)
  }

  /**
   * Stop the cleanup timer
   */
  private stopCleanupTimer(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
      this.cleanupTimer = null
    }
  }

  /**
   * Remove peers that haven't been seen for longer than presence expiry.
   * This prevents the knownPeers map from growing unbounded.
   */
  private cleanupExpiredPeers(): void {
    const now = Date.now()
    const expiryMs = this.presenceExpiry * 1000
    const toRemove: Array<{ peerId: string; lastSeenAt: number }> = []

    for (const [peerId, presence] of this.knownPeers) {
      const timeSinceLastSeen = now - presence.lastSeenAt
      if (timeSinceLastSeen > expiryMs) {
        toRemove.push({ peerId, lastSeenAt: presence.lastSeenAt })
      }
    }

    for (const { peerId, lastSeenAt } of toRemove) {
      this.knownPeers.delete(peerId)
      this.clearProcessedForPeer(peerId)
      this.events.onLog(`Removed expired peer: ${peerId} (not seen for ${Math.round((now - lastSeenAt) / 1000)}s)`, 'info')
    }

    if (toRemove.length > 0) {
      this.events.onLog(`Cleaned up ${toRemove.length} expired peer(s)`, 'info')
    }
  }

  /**
   * Manually remove a peer from known peers (e.g., when they explicitly leave)
   */
  removePeer(peerId: string): void {
    if (this.knownPeers.has(peerId)) {
      this.knownPeers.delete(peerId)
      this.clearProcessedForPeer(peerId)
      this.events.onLog(`Manually removed peer: ${peerId}`, 'info')
    }
  }
}
