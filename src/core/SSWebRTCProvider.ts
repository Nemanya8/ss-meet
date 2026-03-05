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

import { PeerManager } from './PeerManager'
import { SignalingManager } from './SignalingManager'
import { StatementStore } from './StatementStore'
import { TurnCredentials } from './TurnCredentials'
import { QualityTierManager } from './MeetingOptimizations'
import {
  type ConnectionStatus,
  type GossipPeerInfo,
  type LogType,
  type PeerSyncMessage,
  type ScreenShareMessage,
  type StreamTypeMessage,
  type SSWebRTCConfig,
  isPeerSyncMessage,
  isScreenShareMessage,
  isStreamTypeMessage
} from './types'

export class SSWebRTCProvider {
  private documentId: string
  private peerId: string
  private config: SSWebRTCConfig

  private store: StatementStore
  private signaling: SignalingManager
  private peerManager: PeerManager
  private turnCredentials: TurnCredentials

  private status: ConnectionStatus = 'disconnected'

  // Local media stream for video conferencing
  private localStream: MediaStream | null = null

  // Track peers we're currently connecting to (to avoid duplicate attempts)
  private connectingPeers: Set<string> = new Set()

  // Retry management
  private readonly MAX_RETRIES = 3
  private retryAttempts: Map<string, number> = new Map()
  private retryTimers: Map<string, ReturnType<typeof setTimeout>> = new Map()

  // Peer sync (gossip) management
  private readonly PEER_SYNC_INTERVAL = 15000 // 15 seconds
  private peerSyncTimer: ReturnType<typeof setInterval> | null = null
  private pendingPresenceRefresh: boolean = false

  // Screen share state
  private screenShareStream: MediaStream | null = null
  private screenSharerPeerId: string | null = null
  private screenSharerUsername: string | undefined = undefined
  // Screen share heartbeat (prevents stale state if stop message is lost)
  private screenShareHeartbeatTimer: ReturnType<typeof setInterval> | null = null
  private screenShareLastHeartbeat: number = 0
  private readonly DEFAULT_SCREEN_SHARE_HEARTBEAT_INTERVAL = 5000 // 5 seconds

  // Stream type metadata for reliable identification (peerId -> cameraStreamId)
  private peerCameraStreamIds: Map<string, string> = new Map()

  // Meeting optimizations (quality tiers, active speaker, etc.)
  private qualityManager: QualityTierManager | null = null
  private optimizationsEnabled: boolean = false

  constructor(documentId: string, config: SSWebRTCConfig) {
    this.documentId = documentId
    this.peerId = config.peerId
    this.config = config

    const onLog = config.onLog || (() => {})

    // Initialize TURN credentials
    this.turnCredentials = new TurnCredentials({
      keyId: config.turnKeyId,
      apiToken: config.turnApiToken,
      onLog: (msg, type) => onLog(msg, type as any)
    })

    // Initialize statement store
    this.store = new StatementStore({
      endpoint: config.substrateEndpoint,
      documentId,
      mnemonic: config.mnemonic,
      appTopic: config.appTopic,
      roomKey: config.roomKey,
      onLog
    })

    // Initialize peer manager
    this.peerManager = new PeerManager(
      this.turnCredentials,
      {
        onConnect: this.handlePeerConnect.bind(this),
        onClose: this.handlePeerClose.bind(this),
        onError: this.handlePeerError.bind(this),
        onData: this.handlePeerData.bind(this),
        onStream: this.handlePeerStream.bind(this),
        onScreenShare: this.handleScreenShareStream.bind(this),
        onOfferReady: this.handleOfferReady.bind(this),
        onAnswerReady: this.handleAnswerReady.bind(this),
        onRenegotiationOffer: this.handleRenegotiationOfferReady.bind(this),
        onRenegotiationAnswer: this.handleRenegotiationAnswerReady.bind(this),
        onLog
      },
      {
        iceGatheringTimeout: config.iceGatheringTimeout
      }
    )

    // Initialize signaling manager
    this.signaling = new SignalingManager({
      store: this.store,
      documentId,
      peerId: this.peerId,
      username: config.username,
      presenceExpiry: config.presenceExpiry,
      events: {
        onPeerDiscovered: this.handlePeerDiscovered.bind(this),
        onOfferReceived: this.handleOfferReceived.bind(this),
        onAnswerReceived: this.handleAnswerReceived.bind(this),
        onLog
      }
    })
  }

  /**
   * Get current connection status
   */
  getStatus(): ConnectionStatus {
    return this.status
  }

  /**
   * Get peer ID
   */
  getPeerId(): string {
    return this.peerId
  }

  /**
   * Get room ID
   */
  getDocumentId(): string {
    return this.documentId
  }

  /**
   * Get connected peers
   */
  getConnectedPeers(): string[] {
    return this.peerManager.getConnectedPeers()
  }

  /**
   * Get our join time (session identifier)
   */
  getJoinTime(): number {
    return this.signaling.getJoinTime()
  }

  /**
   * Get the peer manager for direct access
   */
  getPeerManager(): PeerManager {
    return this.peerManager
  }

  /**
   * Set local media stream for video conferencing
   * Call this before connect() to include media in initial offers
   */
  setLocalStream(stream: MediaStream | null): void {
    this.localStream = stream
    this.log(`Local stream ${stream ? 'set' : 'cleared'}`, 'info')
  }

  /**
   * Get local media stream
   */
  getLocalStream(): MediaStream | null {
    return this.localStream
  }

  /**
   * Start screen sharing
   * Returns false if someone else is already sharing
   */
  async startScreenShare(): Promise<MediaStream | null> {
    // Check if someone else is already sharing
    if (this.screenSharerPeerId && this.screenSharerPeerId !== this.peerId) {
      // Check if the supposed sharer is still connected - if not, clear stale state
      const connectedPeers = this.peerManager.getConnectedPeers()
      if (!connectedPeers.includes(this.screenSharerPeerId)) {
        this.log(`Clearing stale screen share state (${this.screenSharerPeerId} no longer connected)`, 'info')
        this.screenSharerPeerId = null
        this.screenSharerUsername = undefined
        this.config.onScreenShareStateChange?.(null)
      } else {
        this.log(`Cannot start screen share: ${this.screenSharerUsername || this.screenSharerPeerId} is already sharing`, 'warning')
        return null
      }
    }

    try {
      // Get screen share stream
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      })

      this.screenShareStream = stream
      this.screenSharerPeerId = this.peerId
      this.screenSharerUsername = this.config.username

      // Broadcast screen share start message
      this.broadcastScreenShareState('start')

      // Start heartbeat to prevent stale state if stop message is lost
      this.startScreenShareHeartbeat()

      // Add tracks to all peers
      await this.peerManager.addScreenShareTracks(stream)

      // Handle stream ending (user clicks "Stop sharing")
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.stopScreenShare()
      })

      this.log('Screen sharing started', 'success')
      this.config.onScreenShareStateChange?.(this.peerId, this.config.username)

      return stream
    } catch (error) {
      this.log(`Failed to start screen share: ${error}`, 'error')
      return null
    }
  }

  /**
   * Stop screen sharing
   */
  async stopScreenShare(): Promise<void> {
    if (this.screenSharerPeerId !== this.peerId) {
      this.log('Not currently sharing screen', 'warning')
      return
    }

    // Stop heartbeat timer
    this.stopScreenShareHeartbeat()

    // Stop tracks
    if (this.screenShareStream) {
      this.screenShareStream.getTracks().forEach(track => track.stop())
    }

    // Remove tracks from peers
    await this.peerManager.removeScreenShareTracks()

    // Broadcast screen share stop message
    this.broadcastScreenShareState('stop')

    this.screenShareStream = null
    this.screenSharerPeerId = null
    this.screenSharerUsername = undefined

    this.log('Screen sharing stopped', 'info')
    this.config.onScreenShareStateChange?.(null)
  }

  /**
   * Start screen share heartbeat timer (called when we start sharing)
   */
  private startScreenShareHeartbeat(): void {
    this.stopScreenShareHeartbeat() // Clear any existing timer

    const interval = this.config.screenShareHeartbeatInterval ?? this.DEFAULT_SCREEN_SHARE_HEARTBEAT_INTERVAL
    if (interval <= 0) {
      this.log('Screen share heartbeat disabled', 'info')
      return
    }

    this.screenShareHeartbeatTimer = setInterval(() => {
      if (this.screenSharerPeerId === this.peerId) {
        this.broadcastScreenShareState('heartbeat')
      }
    }, interval)

    this.log(`Screen share heartbeat started (${interval}ms interval)`, 'info')
  }

  /**
   * Stop screen share heartbeat timer
   */
  private stopScreenShareHeartbeat(): void {
    if (this.screenShareHeartbeatTimer) {
      clearInterval(this.screenShareHeartbeatTimer)
      this.screenShareHeartbeatTimer = null
    }
  }

  /**
   * Check if screen sharing is active
   */
  isScreenSharing(): boolean {
    return this.screenSharerPeerId !== null
  }

  /**
   * Check if we are the one sharing
   */
  isLocalScreenSharing(): boolean {
    return this.screenSharerPeerId === this.peerId
  }

  /**
   * Get current screen sharer info
   */
  getScreenSharer(): { peerId: string; username?: string } | null {
    if (!this.screenSharerPeerId) return null
    return {
      peerId: this.screenSharerPeerId,
      username: this.screenSharerUsername
    }
  }

  /**
   * Get the local screen share stream (if we're sharing)
   */
  getScreenShareStream(): MediaStream | null {
    return this.screenShareStream
  }

  // ============================================================================
  // Meeting Optimizations
  // ============================================================================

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
  enableOptimizations(): void {
    if (this.optimizationsEnabled) {
      this.log('Optimizations already enabled', 'warning')
      return
    }

    this.qualityManager = new QualityTierManager((msg, type) => this.log(msg, type))

    // Set up callbacks for quality tier changes
    this.qualityManager.onTierChange((peerId, tier) => {
      this.config.onQualityChange?.(peerId, tier)
    })

    this.qualityManager.start()
    this.optimizationsEnabled = true

    this.log('Meeting optimizations enabled', 'success')
  }

  /**
   * Disable meeting optimizations
   */
  disableOptimizations(): void {
    if (!this.optimizationsEnabled || !this.qualityManager) {
      return
    }

    this.qualityManager.stop()
    this.qualityManager = null
    this.optimizationsEnabled = false

    this.log('Meeting optimizations disabled', 'info')
  }

  /**
   * Check if optimizations are enabled
   */
  isOptimizationsEnabled(): boolean {
    return this.optimizationsEnabled
  }

  /**
   * Get the quality tier manager for advanced control
   */
  getQualityManager(): QualityTierManager | null {
    return this.qualityManager
  }

  /**
   * Set visibility for a peer (call when peer video is scrolled out of view)
   */
  setPeerVisible(peerId: string, visible: boolean): void {
    this.qualityManager?.setPeerVisible(peerId, visible)
  }

  /**
   * Pin a peer (always show their video in high quality)
   */
  pinPeer(peerId: string): void {
    this.qualityManager?.setPeerPinned(peerId, true)
  }

  /**
   * Unpin a peer
   */
  unpinPeer(peerId: string): void {
    this.qualityManager?.setPeerPinned(peerId, false)
  }

  /**
   * Connect to the network
   */
  async connect(): Promise<void> {
    if (this.status !== 'disconnected') {
      throw new Error('Already connected or connecting')
    }

    this.setStatus('connecting', 'Connecting to Substrate...')

    try {
      // Connect to blockchain (also starts subscription)
      await this.store.connect()

      // Start signaling (publishes presence, registers for updates)
      await this.signaling.start()

      // Start peer sync timer (gossip protocol)
      this.startPeerSyncTimer()

      this.setStatus('connected', `Connected as ${this.peerId}`)
      this.log(`Connected to room: ${this.documentId}`, 'success')
    } catch (error) {
      this.setStatus('disconnected', 'Connection failed')
      throw error
    }
  }

  /**
   * Disconnect from the network
   */
  async disconnect(): Promise<void> {
    this.log('Disconnecting...', 'info')

    // Stop meeting optimizations
    this.disableOptimizations()

    // Stop screen share heartbeat timer
    this.stopScreenShareHeartbeat()

    // Stop screen share if active and broadcast stop message to peers
    if (this.screenSharerPeerId === this.peerId && this.screenShareStream) {
      // Broadcast stop message BEFORE closing connections so peers get notified
      this.broadcastScreenShareState('stop')
      this.screenShareStream.getTracks().forEach(track => track.stop())
      this.screenShareStream = null
    }
    this.screenSharerPeerId = null
    this.screenSharerUsername = undefined
    this.screenShareLastHeartbeat = 0

    // Stop peer sync timer
    this.stopPeerSyncTimer()

    // Clear retry timers
    for (const timer of this.retryTimers.values()) {
      clearTimeout(timer)
    }
    this.retryTimers.clear()
    this.retryAttempts.clear()
    this.connectingPeers.clear()
    this.peerCameraStreamIds.clear()

    // Stop signaling
    this.signaling.stop()

    // Close all peer connections
    this.peerManager.closeAll()

    // Disconnect from blockchain (async)
    await this.store.disconnect()

    this.setStatus('disconnected', 'Disconnected')
  }

  /**
   * Send data to a specific peer via data channel
   */
  send(peerId: string, data: Uint8Array | string): boolean {
    return this.peerManager.send(peerId, data)
  }

  /**
   * Broadcast data to all connected peers via data channel
   */
  broadcast(data: Uint8Array | string): void {
    this.peerManager.broadcast(data)
  }

  // ============================================================================
  // Signaling Event Handlers
  // ============================================================================

  /**
   * Handle peer discovery via presence channel
   * With "older peer offers" rule: the peer who joined first sends the offer
   */
  private async handlePeerDiscovered(peerId: string, joinTime: number, username?: string): Promise<void> {
    this.log(`Peer discovered: ${username || peerId} (joined at ${joinTime})`, 'info')

    // Skip if already connected or connecting
    if (this.peerManager.hasPeer(peerId) || this.connectingPeers.has(peerId)) {
      return
    }

    // Determine our role using "older peer offers" rule
    if (this.signaling.shouldOffer(peerId)) {
      // We are older - initiate connection
      this.log(`I am offerer for ${peerId} (I joined first)`, 'info')
      await this.initiateConnection(peerId)
    } else {
      // We are newer - wait for offer
      this.log(`I am answerer for ${peerId} (they joined first)`, 'info')
      // Connection will be initiated when we receive an offer
    }
  }

  /**
   * Handle incoming offer (we are the answerer/newer peer)
   */
  private async handleOfferReceived(from: string, sdp: string): Promise<void> {
    this.log(`Received offer from ${from}`, 'info')

    // Skip if already connected
    if (this.peerManager.isConnected(from)) {
      this.log(`Already connected to ${from}, ignoring offer`, 'info')
      return
    }

    this.connectingPeers.add(from)

    try {
      // Check if we should use relay mode
      const attempts = this.retryAttempts.get(from) || 0
      const forceRelay = this.config.forceRelay || attempts >= 1 // Use relay if configured or after first failure

      if (forceRelay) {
        if (this.config.forceRelay) {
          this.log(`Handling offer from ${from} with TURN relay (forced)`, 'info')
        } else {
          this.log(`Handling offer from ${from} with TURN relay (previous failures: ${attempts})`, 'info')
        }
      }

      // Pass local stream for media exchange
      await this.peerManager.handleOffer(from, sdp, this.localStream || undefined, forceRelay)
    } catch (error) {
      this.log(`Failed to handle offer from ${from}: ${error}`, 'error')
      this.connectingPeers.delete(from)
      // Track failure for answerer too
      const attempts = this.retryAttempts.get(from) || 0
      this.retryAttempts.set(from, attempts + 1)
    }
  }

  /**
   * Handle incoming answer (we are the offerer/older peer)
   */
  private async handleAnswerReceived(from: string, sdp: string): Promise<void> {
    this.log(`Received answer from ${from}`, 'info')

    try {
      await this.peerManager.handleAnswer(from, sdp)
    } catch (error) {
      this.log(`Failed to handle answer from ${from}: ${error}`, 'error')
      this.scheduleRetry(from)
    }
  }

  // ============================================================================
  // Peer Manager Event Handlers
  // ============================================================================

  /**
   * Handle peer connection established
   */
  private handlePeerConnect(peerId: string): void {
    this.log(`Connected to peer: ${peerId}`, 'success')

    this.connectingPeers.delete(peerId)
    this.clearRetryState(peerId)

    this.config.onPeerConnect?.(peerId)

    // Send our camera stream ID for reliable stream identification
    if (this.localStream) {
      this.sendStreamTypeMessage(peerId, this.localStream.id, 'camera')
    }

    // If we're sharing screen, send it to the new peer
    if (this.screenSharerPeerId === this.peerId && this.screenShareStream) {
      this.log(`Adding screen share to late joiner ${peerId}`, 'info')

      // Send screen share state message to the new peer
      const message: ScreenShareMessage = {
        type: '__screen-share__',
        action: 'start',
        peerId: this.peerId,
        username: this.config.username,
        timestamp: Date.now()
      }
      const data = new TextEncoder().encode(JSON.stringify(message))
      this.peerManager.send(peerId, data)

      // Add screen share tracks (will trigger renegotiation)
      this.peerManager.addScreenShareTracksToPeer(peerId, this.screenShareStream)
    }
  }

  /**
   * Send stream type message to a peer for reliable stream identification
   */
  private sendStreamTypeMessage(peerId: string, streamId: string, streamType: 'camera' | 'screen-share'): void {
    const message: StreamTypeMessage = {
      type: '__stream-type__',
      streamId,
      streamType,
      peerId: this.peerId,
      timestamp: Date.now()
    }
    const data = new TextEncoder().encode(JSON.stringify(message))
    this.peerManager.send(peerId, data)
    this.log(`Sent stream type (${streamType}) to ${peerId}`, 'info')
  }

  /**
   * Handle stream type message from peer for reliable stream identification
   */
  private handleStreamTypeMessage(fromPeerId: string, message: StreamTypeMessage): void {
    if (message.streamType === 'camera') {
      this.peerCameraStreamIds.set(fromPeerId, message.streamId)
      this.log(`Received camera stream ID from ${fromPeerId}: ${message.streamId}`, 'info')
    }
    // Note: screen-share type is already handled by screen share messages
  }

  /**
   * Check if a stream from a peer is their camera stream (vs screen share)
   */
  isPeerCameraStream(peerId: string, streamId: string): boolean {
    const knownCameraId = this.peerCameraStreamIds.get(peerId)
    if (knownCameraId) {
      return knownCameraId === streamId
    }
    // Fallback to PeerManager's initial stream tracking
    return true // Assume camera if unknown (first stream received)
  }

  /**
   * Handle peer connection closed
   */
  private handlePeerClose(peerId: string): void {
    this.log(`Disconnected from peer: ${peerId}`, 'warning')

    this.connectingPeers.delete(peerId)
    this.config.onPeerDisconnect?.(peerId)

    // Clean up stream type metadata
    this.peerCameraStreamIds.delete(peerId)

    // Unregister from quality manager
    this.qualityManager?.unregisterPeer(peerId)

    // Clean up screen share if the sharer disconnected
    if (this.screenSharerPeerId === peerId) {
      this.screenSharerPeerId = null
      this.screenSharerUsername = undefined
      this.screenShareLastHeartbeat = 0
      this.config.onScreenShareStateChange?.(null)
      this.log(`Screen sharer ${peerId} disconnected, clearing screen share state`, 'info')
    }

    // Schedule retry if peer is still known
    const knownPeerIds = this.signaling.getKnownPeerIds()
    if (knownPeerIds.includes(peerId)) {
      this.scheduleRetry(peerId)
    }
  }

  /**
   * Handle peer error
   */
  private handlePeerError(peerId: string, error: Error): void {
    this.log(`Peer error with ${peerId}: ${error.message}`, 'error')
    this.scheduleRetry(peerId)
  }

  /**
   * Handle data received from peer
   */
  private handlePeerData(peerId: string, data: Uint8Array): void {
    // Try to parse as internal message
    try {
      const text = new TextDecoder().decode(data)
      const parsed = JSON.parse(text)

      if (isPeerSyncMessage(parsed)) {
        // Internal message - handle peer sync
        this.handlePeerSyncMessage(peerId, parsed)
        return // Don't pass to user callback
      }

      if (isScreenShareMessage(parsed)) {
        // Internal message - handle screen share state
        this.handleScreenShareMessage(peerId, parsed)
        return // Don't pass to user callback
      }

      if (isStreamTypeMessage(parsed)) {
        // Internal message - handle stream type identification
        this.handleStreamTypeMessage(peerId, parsed)
        return // Don't pass to user callback
      }

      if (parsed.type === '__renegotiation-offer__' || parsed.type === '__renegotiation-answer__') {
        // Internal message - handle renegotiation
        this.handleRenegotiationMessage(peerId, parsed)
        return // Don't pass to user callback
      }
    } catch {
      // Not JSON or not an internal message - pass through
    }

    // Pass to user callback
    this.config.onData?.(peerId, data)
  }

  /**
   * Handle remote media stream received
   */
  private handlePeerStream(peerId: string, stream: MediaStream): void {
    this.log(`Received stream from ${peerId}`, 'success')

    // Register with quality manager if optimizations are enabled
    if (this.qualityManager) {
      const peer = this.peerManager.getPeer(peerId)
      if (peer) {
        const videoSender = peer.pc.getSenders().find(s => s.track?.kind === 'video')
        if (videoSender) {
          this.qualityManager.registerPeer(peerId, stream, videoSender, peer.pc)
        }
      }
    }

    this.config.onStream?.(peerId, stream)
  }

  /**
   * Handle offer SDP ready to send
   */
  private async handleOfferReady(peerId: string, sdp: string): Promise<void> {
    await this.signaling.sendOffer(peerId, sdp)
  }

  /**
   * Handle answer SDP ready to send
   */
  private async handleAnswerReady(peerId: string, sdp: string): Promise<void> {
    await this.signaling.sendAnswer(peerId, sdp)
  }

  // ============================================================================
  // Connection Management
  // ============================================================================

  /**
   * Initiate a connection to a peer (we are the offerer)
   */
  private async initiateConnection(peerId: string): Promise<void> {
    if (this.connectingPeers.has(peerId) || this.peerManager.hasPeer(peerId)) {
      return
    }

    this.connectingPeers.add(peerId)

    try {
      // Check if we should use relay mode
      const attempts = this.retryAttempts.get(peerId) || 0
      const forceRelay = this.config.forceRelay || attempts >= 1 // Use relay if configured or after first failure

      if (forceRelay) {
        if (this.config.forceRelay) {
          this.log(`Creating offer for ${peerId} with TURN relay (forced)`, 'info')
        } else {
          this.log(`Creating offer for ${peerId} with TURN relay (retry ${attempts})`, 'info')
        }
      }

      // Pass local stream for media exchange
      await this.peerManager.createOffer(peerId, this.localStream || undefined, forceRelay)
    } catch (error) {
      this.log(`Failed to create offer for ${peerId}: ${error}`, 'error')
      this.connectingPeers.delete(peerId)
      this.scheduleRetry(peerId)
    }
  }

  /**
   * Schedule a retry for a failed connection
   */
  private scheduleRetry(peerId: string): void {
    // Clear any existing retry timer
    const existingTimer = this.retryTimers.get(peerId)
    if (existingTimer) {
      clearTimeout(existingTimer)
      this.retryTimers.delete(peerId)
    }

    const attempts = this.retryAttempts.get(peerId) || 0

    if (attempts >= this.MAX_RETRIES) {
      this.log(`Max retries (${this.MAX_RETRIES}) reached for ${peerId}`, 'error')
      this.retryAttempts.delete(peerId)
      return
    }

    // Only retry if we're the offerer (older peer)
    if (!this.signaling.shouldOffer(peerId)) {
      return
    }

    this.retryAttempts.set(peerId, attempts + 1)

    // Exponential backoff: 2s, 4s, 8s
    const delay = Math.min(2000 * Math.pow(2, attempts), 10000)

    this.log(`Scheduling retry ${attempts + 1}/${this.MAX_RETRIES} for ${peerId} in ${delay}ms`, 'info')

    const timer = setTimeout(async () => {
      this.retryTimers.delete(peerId)

      // Check if peer is still known and we're not already connected
      const knownPeerIds = this.signaling.getKnownPeerIds()
      if (knownPeerIds.includes(peerId) && !this.peerManager.hasPeer(peerId)) {
        await this.initiateConnection(peerId)
      }
    }, delay)

    this.retryTimers.set(peerId, timer)
  }

  /**
   * Clear retry state for a peer
   */
  private clearRetryState(peerId: string): void {
    const timer = this.retryTimers.get(peerId)
    if (timer) {
      clearTimeout(timer)
      this.retryTimers.delete(peerId)
    }
    this.retryAttempts.delete(peerId)
  }

  // ============================================================================
  // Utility Methods
  // ============================================================================

  /**
   * Set connection status
   */
  private setStatus(status: ConnectionStatus, message: string): void {
    this.status = status
    this.config.onStatus?.(status, message)
  }

  /**
   * Log a message
   */
  private log(message: string, type: LogType): void {
    this.config.onLog?.(message, type)
  }

  // ============================================================================
  // Peer Sync (Gossip Protocol)
  // ============================================================================

  /**
   * Start the peer sync timer
   * Broadcasts our peer list periodically to enable mesh healing
   */
  private startPeerSyncTimer(): void {
    if (this.peerSyncTimer) return

    // Initial broadcast after a short delay (let connections establish)
    setTimeout(() => {
      this.broadcastPeerSync()
    }, 2000)

    // Periodic broadcasts
    this.peerSyncTimer = setInterval(() => {
      this.broadcastPeerSync()
    }, this.PEER_SYNC_INTERVAL)

    this.log('Peer sync timer started', 'info')
  }

  /**
   * Stop the peer sync timer
   */
  private stopPeerSyncTimer(): void {
    if (this.peerSyncTimer) {
      clearInterval(this.peerSyncTimer)
      this.peerSyncTimer = null
      this.log('Peer sync timer stopped', 'info')
    }
  }

  /**
   * Broadcast our peer list to all connected peers
   * This enables mesh network healing when peers miss presence announcements
   */
  private broadcastPeerSync(): void {
    const connectedPeers = this.peerManager.getConnectedPeers()
    if (connectedPeers.length === 0) return

    // Build list of peers we're connected to (for gossip)
    const peers: GossipPeerInfo[] = connectedPeers.map((peerId) => {
      const presence = this.signaling.getKnownPeers().get(peerId)
      return {
        peerId,
        joinTime: presence?.timestamp || 0,
        username: presence?.username
      }
    })

    // Create peer sync message
    const message: PeerSyncMessage = {
      type: '__peer-sync__',
      peerId: this.peerId,
      joinTime: this.signaling.getJoinTime(),
      username: this.config.username,
      peers
    }

    // Broadcast to all connected peers
    const data = new TextEncoder().encode(JSON.stringify(message))
    this.peerManager.broadcast(data)

    this.log(`Broadcast peer sync: ${peers.length} peers`, 'info')
  }

  /**
   * Handle an incoming peer sync message
   * Discovers unknown peers and triggers presence refresh if needed
   */
  private async handlePeerSyncMessage(fromPeerId: string, message: PeerSyncMessage): Promise<void> {
    this.log(`Received peer sync from ${fromPeerId}: ${message.peers.length} peers`, 'info')

    let discoveredNewPeers = false

    // Add sender as a known peer (if not already)
    const senderInfo: GossipPeerInfo = {
      peerId: message.peerId,
      joinTime: message.joinTime,
      username: message.username
    }
    if (this.signaling.addPeerFromGossip(senderInfo)) {
      discoveredNewPeers = true
      // Trigger peer discovery flow
      await this.handlePeerDiscovered(message.peerId, message.joinTime, message.username)
    }

    // Process each peer in the gossip message
    for (const peerInfo of message.peers) {
      // Skip ourselves
      if (peerInfo.peerId === this.peerId) continue

      // Skip peers we're already connected to
      if (this.peerManager.isConnected(peerInfo.peerId)) continue

      // Try to add this peer via gossip
      if (this.signaling.addPeerFromGossip(peerInfo)) {
        discoveredNewPeers = true
        // Trigger peer discovery flow
        await this.handlePeerDiscovered(peerInfo.peerId, peerInfo.joinTime, peerInfo.username)
      }
    }

    // If we discovered new peers via gossip, republish our presence
    // so those peers can discover us via Statement Store
    if (discoveredNewPeers && !this.pendingPresenceRefresh) {
      this.pendingPresenceRefresh = true
      this.log('Discovered new peers via gossip, republishing presence...', 'info')

      // Small delay to batch multiple discoveries
      setTimeout(async () => {
        this.pendingPresenceRefresh = false
        await this.signaling.republishPresence()
      }, 1000)
    }
  }

  // ============================================================================
  // Screen Share Methods
  // ============================================================================

  /**
   * Broadcast screen share state to all peers
   */
  private broadcastScreenShareState(action: 'start' | 'stop' | 'heartbeat'): void {
    const message: ScreenShareMessage = {
      type: '__screen-share__',
      action,
      peerId: this.peerId,
      username: this.config.username,
      timestamp: Date.now()
    }

    const data = new TextEncoder().encode(JSON.stringify(message))
    this.peerManager.broadcast(data)

    this.log(`Broadcast screen share ${action}`, 'info')
  }

  /**
   * Handle incoming screen share stream from a peer
   */
  private handleScreenShareStream(peerId: string, stream: MediaStream | null): void {
    this.log(`Screen share stream ${stream ? 'received' : 'ended'} from ${peerId}`, 'info')
    this.config.onScreenShare?.(peerId, stream)
  }

  /**
   * Handle screen share message from peer
   */
  private handleScreenShareMessage(fromPeerId: string, message: ScreenShareMessage): void {
    this.log(`Screen share ${message.action} from ${message.username || fromPeerId}`, 'info')

    if (message.action === 'start') {
      // Someone started sharing
      this.screenSharerPeerId = message.peerId
      this.screenSharerUsername = message.username
      this.screenShareLastHeartbeat = Date.now()
      this.config.onScreenShareStateChange?.(message.peerId, message.username)

      // Get the screen share stream from this peer and notify the UI
      // The stream was received earlier during connection setup (as placeholder),
      // but now it contains the actual screen content
      const screenShareStream = this.peerManager.getScreenShareStream(fromPeerId)
      if (screenShareStream) {
        this.log(`Providing screen share stream from ${fromPeerId}`, 'info')
        this.config.onScreenShare?.(fromPeerId, screenShareStream)
      } else {
        this.log(`No screen share stream available from ${fromPeerId} yet`, 'warning')
      }
    } else if (message.action === 'heartbeat') {
      // Heartbeat from sharer - update last heartbeat time
      if (this.screenSharerPeerId === message.peerId) {
        this.screenShareLastHeartbeat = Date.now()
      }
    } else {
      // Someone stopped sharing - always clear state regardless of who sent the stop
      // This ensures state is always cleared even if there's a mismatch
      this.log(`Clearing screen share state (was: ${this.screenSharerPeerId || 'none'})`, 'info')
      this.screenSharerPeerId = null
      this.screenSharerUsername = undefined
      this.screenShareLastHeartbeat = 0
      this.config.onScreenShareStateChange?.(null)
      // Also clear the screen share stream
      this.config.onScreenShare?.(fromPeerId, null)
    }
  }

  /**
   * Force clear screen share state - useful for recovery from stuck states
   */
  clearScreenShareState(): void {
    this.log('Force clearing screen share state', 'info')
    this.stopScreenShareHeartbeat()
    this.screenSharerPeerId = null
    this.screenSharerUsername = undefined
    this.screenShareLastHeartbeat = 0
    this.config.onScreenShareStateChange?.(null)
  }

  /**
   * Check if screen share state is stale (sharer no longer connected or heartbeat timeout)
   * If stale, automatically clears the state and returns true
   */
  checkAndClearStaleScreenShare(): boolean {
    if (!this.screenSharerPeerId || this.screenSharerPeerId === this.peerId) {
      return false // No sharer or we are sharing - not stale
    }

    const connectedPeers = this.peerManager.getConnectedPeers()
    if (!connectedPeers.includes(this.screenSharerPeerId)) {
      this.log(`Detected stale screen share state (${this.screenSharerPeerId} not connected), clearing`, 'warning')
      this.screenSharerPeerId = null
      this.screenSharerUsername = undefined
      this.screenShareLastHeartbeat = 0
      this.config.onScreenShareStateChange?.(null)
      return true
    }

    // Check heartbeat staleness (3x the heartbeat interval = stale)
    const heartbeatInterval = this.config.screenShareHeartbeatInterval ?? this.DEFAULT_SCREEN_SHARE_HEARTBEAT_INTERVAL
    if (heartbeatInterval > 0 && this.screenShareLastHeartbeat > 0) {
      const timeSinceHeartbeat = Date.now() - this.screenShareLastHeartbeat
      const staleThreshold = heartbeatInterval * 3
      if (timeSinceHeartbeat > staleThreshold) {
        this.log(`Detected stale screen share state (no heartbeat for ${Math.round(timeSinceHeartbeat / 1000)}s), clearing`, 'warning')
        this.screenSharerPeerId = null
        this.screenSharerUsername = undefined
        this.screenShareLastHeartbeat = 0
        this.config.onScreenShareStateChange?.(null)
        return true
      }
    }

    return false
  }

  /**
   * Handle renegotiation offer ready (for sending screen share)
   */
  private handleRenegotiationOfferReady(peerId: string, sdp: string): void {
    // Send via data channel for speed
    const message = {
      type: '__renegotiation-offer__',
      sdp,
      timestamp: Date.now()
    }
    const data = new TextEncoder().encode(JSON.stringify(message))
    this.peerManager.send(peerId, data)
    this.log(`Sent renegotiation offer to ${peerId}`, 'info')
  }

  /**
   * Handle renegotiation answer ready (for receiving screen share)
   */
  private handleRenegotiationAnswerReady(peerId: string, sdp: string): void {
    // Send via data channel for speed
    const message = {
      type: '__renegotiation-answer__',
      sdp,
      timestamp: Date.now()
    }
    const data = new TextEncoder().encode(JSON.stringify(message))
    this.peerManager.send(peerId, data)
    this.log(`Sent renegotiation answer to ${peerId}`, 'info')
  }

  /**
   * Handle renegotiation message from peer
   */
  private async handleRenegotiationMessage(fromPeerId: string, parsed: { type: string; sdp: string }): Promise<void> {
    if (parsed.type === '__renegotiation-offer__') {
      await this.peerManager.handleRenegotiationOffer(fromPeerId, parsed.sdp)
    } else if (parsed.type === '__renegotiation-answer__') {
      await this.peerManager.handleRenegotiationAnswer(fromPeerId, parsed.sdp)
    }
  }
}
