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

import { SSWebRTCProvider } from './core/SSWebRTCProvider'
import { SSMeetError } from './errors/SSMeetError'
import type { ConnectionStatus, LogType } from './core/types'

// ============================================================================
// Configuration Types
// ============================================================================

export interface SSMeetIdentity {
  /** Unique peer identifier */
  peerId: string
  /** BIP39 mnemonic for signing (required for write operations) */
  mnemonic: string
  /** Display name shown to other participants */
  displayName?: string
}

export interface SSMeetTurnConfig {
  /** Cloudflare TURN key ID */
  keyId?: string
  /** Cloudflare TURN API token */
  apiToken?: string
}

export interface SSMeetOptions {
  /** Force TURN relay mode (useful behind restrictive firewalls) */
  forceRelay?: boolean
  /** Presence expiry in seconds (default: 600) */
  presenceExpiry?: number
  /** Enable debug logging */
  debug?: boolean
  /**
   * Room encryption key for end-to-end encryption.
   * When provided, all signaling data (SDPs with IPs, presence info) is encrypted
   * before being stored in the Statement Store.
   *
   * Generate with `generateRoomKey()` and import with `importRoomKey()`.
   * Share via URL fragment (e.g., https://app.com/room/abc#keyHere) - the fragment
   * is never sent to servers.
   */
  roomKey?: CryptoKey
  /**
   * Application topic for filtering statements.
   * This isolates your application's messages from other apps using the same Statement Store.
   * Default: 'ss-meet'
   */
  appTopic?: string
}

export interface SSMeetConfig {
  /** Room/meeting identifier */
  roomId: string
  /** WebSocket endpoint to Substrate node with Statement Store */
  endpoint: string
  /** Identity configuration */
  identity: SSMeetIdentity
  /** Optional TURN server configuration */
  turn?: SSMeetTurnConfig
  /** Optional advanced options */
  options?: SSMeetOptions
}

// ============================================================================
// Event Types
// ============================================================================

export interface PeerInfo {
  peerId: string
  displayName?: string
  joinedAt: number
}

export type SSMeetEventMap = {
  /** Connection status changed */
  status: [status: ConnectionStatus, message: string]
  /** A peer joined the meeting */
  peerJoined: [peer: PeerInfo]
  /** A peer left the meeting */
  peerLeft: [peerId: string]
  /** A peer's connection state changed */
  peerConnected: [peerId: string]
  /** A peer disconnected */
  peerDisconnected: [peerId: string]
  /** Received a media stream from a peer */
  stream: [peerId: string, stream: MediaStream]
  /** Received data from a peer */
  data: [peerId: string, data: unknown]
  /** Log message (for debugging) */
  log: [message: string, type: LogType]
  /** An error occurred */
  error: [error: SSMeetError]
}

type EventCallback<T extends keyof SSMeetEventMap> = (...args: SSMeetEventMap[T]) => void

// ============================================================================
// SSMeet Class
// ============================================================================

export class SSMeet {
  private config: SSMeetConfig
  private provider: SSWebRTCProvider | null = null
  private localStream: MediaStream | null = null
  private eventListeners: Map<string, Set<EventCallback<any>>> = new Map()
  private peerInfoMap: Map<string, PeerInfo> = new Map()

  constructor(config: SSMeetConfig) {
    this.validateConfig(config)
    this.config = config
  }

  // ============================================================================
  // Event Emitter
  // ============================================================================

  /**
   * Subscribe to an event
   */
  on<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): () => void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set())
    }
    this.eventListeners.get(event)!.add(callback)

    // Return unsubscribe function
    return () => {
      this.eventListeners.get(event)?.delete(callback)
    }
  }

  /**
   * Unsubscribe from an event
   */
  off<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): void {
    this.eventListeners.get(event)?.delete(callback)
  }

  /**
   * Subscribe to an event once
   */
  once<T extends keyof SSMeetEventMap>(event: T, callback: EventCallback<T>): () => void {
    const wrappedCallback = ((...args: SSMeetEventMap[T]) => {
      this.off(event, wrappedCallback as EventCallback<T>)
      callback(...args)
    }) as EventCallback<T>

    return this.on(event, wrappedCallback)
  }

  private emit<T extends keyof SSMeetEventMap>(event: T, ...args: SSMeetEventMap[T]): void {
    const listeners = this.eventListeners.get(event)
    if (listeners) {
      for (const callback of listeners) {
        try {
          callback(...args)
        } catch (error) {
          console.error(`Error in ${event} event handler:`, error)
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
  setLocalStream(stream: MediaStream | null): void {
    this.localStream = stream
    if (this.provider) {
      this.provider.setLocalStream(stream)
    }
  }

  /**
   * Get current local media stream
   */
  getLocalStream(): MediaStream | null {
    return this.localStream
  }

  /**
   * Connect to the meeting
   */
  async connect(): Promise<void> {
    if (this.provider) {
      throw SSMeetError.alreadyConnected()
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
          this.emit('status', status, message)
        },
        onPeerConnect: (peerId) => {
          this.emit('peerConnected', peerId)
        },
        onPeerDisconnect: (peerId) => {
          this.emit('peerDisconnected', peerId)
          // Check if peer left entirely
          const knownPeers = this.provider?.getPeerManager().getConnectedPeers() || []
          if (!knownPeers.includes(peerId)) {
            this.peerInfoMap.delete(peerId)
            this.emit('peerLeft', peerId)
          }
        },
        onStream: (peerId, stream) => {
          this.emit('stream', peerId, stream)
        },
        onData: (peerId, data) => {
          try {
            const decoded = new TextDecoder().decode(data)
            const parsed = JSON.parse(decoded)
            this.emit('data', peerId, parsed)
          } catch {
            // If not JSON, emit raw data
            this.emit('data', peerId, data)
          }
        },
        onLog: (message, type) => {
          if (this.config.options?.debug || type === 'error') {
            this.emit('log', message, type)
          }
          // Handle peer discovery from logs
          if (message.startsWith('Discovered peer:') || message.startsWith('Peer reconnected:')) {
            // Peer info will be updated via the signaling layer
          }
        }
      })

      // Set local stream if already set
      if (this.localStream) {
        this.provider.setLocalStream(this.localStream)
      }

      await this.provider.connect()
    } catch (error) {
      this.provider = null
      throw SSMeetError.connectionFailed(
        error instanceof Error ? error.message : 'Connection failed',
        error instanceof Error ? error : undefined
      )
    }
  }

  /**
   * Disconnect from the meeting
   */
  async disconnect(): Promise<void> {
    if (!this.provider) {
      return
    }

    try {
      await this.provider.disconnect()
    } finally {
      this.provider = null
      this.peerInfoMap.clear()
      this.eventListeners.clear()
    }
  }

  /**
   * Remove all event listeners
   */
  removeAllListeners(): void {
    this.eventListeners.clear()
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.provider?.getStatus() === 'connected'
  }

  /**
   * Get current connection status
   */
  getStatus(): ConnectionStatus {
    return this.provider?.getStatus() ?? 'disconnected'
  }

  // ============================================================================
  // Peer Information
  // ============================================================================

  /**
   * Get list of connected peer IDs
   */
  getConnectedPeers(): string[] {
    return this.provider?.getConnectedPeers() ?? []
  }

  /**
   * Get peer information
   */
  getPeerInfo(peerId: string): PeerInfo | undefined {
    return this.peerInfoMap.get(peerId)
  }

  /**
   * Get all peer information
   */
  getAllPeers(): PeerInfo[] {
    return Array.from(this.peerInfoMap.values())
  }

  // ============================================================================
  // Data Transmission
  // ============================================================================

  /**
   * Send data to a specific peer
   */
  send(peerId: string, data: unknown): boolean {
    if (!this.provider) {
      throw SSMeetError.notConnected()
    }

    const encoded = typeof data === 'string' ? data : JSON.stringify(data)
    return this.provider.send(peerId, encoded)
  }

  /**
   * Broadcast data to all connected peers
   */
  broadcast(data: unknown): void {
    if (!this.provider) {
      throw SSMeetError.notConnected()
    }

    const encoded = typeof data === 'string' ? data : JSON.stringify(data)
    this.provider.broadcast(encoded)
  }

  // ============================================================================
  // Room Information
  // ============================================================================

  /**
   * Get room ID
   */
  getRoomId(): string {
    return this.config.roomId
  }

  /**
   * Get peer ID
   */
  getPeerId(): string {
    return this.config.identity.peerId
  }

  /**
   * Get display name
   */
  getDisplayName(): string | undefined {
    return this.config.identity.displayName
  }

  // ============================================================================
  // Internal Helpers
  // ============================================================================

  private validateConfig(config: SSMeetConfig): void {
    if (!config.roomId) {
      throw SSMeetError.invalidConfig('roomId is required')
    }
    if (!config.endpoint) {
      throw SSMeetError.invalidConfig('endpoint is required')
    }
    if (!config.identity?.peerId) {
      throw SSMeetError.invalidConfig('identity.peerId is required')
    }
    if (!config.identity?.mnemonic) {
      throw SSMeetError.invalidConfig('identity.mnemonic is required')
    }
  }
}
