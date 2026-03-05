/**
 * SS-Meet Core Types
 *
 * Type definitions for the WebRTC signaling system using Statement Store.
 *
 * Key design principles:
 * - Subscribe API: Real-time message delivery (replay + live updates)
 * - Store-level expiry: Statements auto-expire, no heartbeats needed
 * - Older peer offers: The peer who joined first initiates connections
 * - Single handshake channel: Offer and answer on the same channel per peer pair
 */

// ============================================================================
// Logging Types
// ============================================================================

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export type LogType = 'info' | 'success' | 'error' | 'warning' | 'blockchain'

export interface LogEntry {
  timestamp: Date
  message: string
  type: LogType
}

// ============================================================================
// Connection Types
// ============================================================================

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected'

// ============================================================================
// Channel Types
// ============================================================================

/**
 * Channel namespace structure:
 * {documentId}/
 * ├── presence/peer-{peerId}     - One per peer, written once on join
 * └── handshake/{peerA}-{peerB}  - One per peer pair (sorted alphabetically)
 *
 * With subscribe API:
 * - Presence: Announces "I'm here", others react to it
 * - Handshake: Offer and answer on same channel, older peer sends offer
 *
 * Store-level expiry handles cleanup (no heartbeats needed).
 */

export type ChannelType = 'presence' | 'handshake'

/**
 * Presence channel value - written once by peer on join
 * Store-level expiry handles cleanup (no heartbeats needed)
 */
export interface PresenceValue {
  type: 'presence'
  peerId: string
  /** Timestamp when peer joined (used for "older peer offers" rule) */
  timestamp: number
  username?: string
}

/**
 * Offer value - written by older peer to handshake channel
 */
export interface OfferValue {
  type: 'offer'
  from: string
  to: string
  sdp: string
  timestamp: number
}

/**
 * Answer value - written by newer peer to same handshake channel
 */
export interface AnswerValue {
  type: 'answer'
  from: string
  to: string
  sdp: string
  timestamp: number
}

export type ChannelValue = PresenceValue | OfferValue | AnswerValue

// ============================================================================
// Peer Sync (Gossip) Types
// ============================================================================

/**
 * Internal message prefix to distinguish peer-sync from user data
 */
export const PEER_SYNC_PREFIX = '__ss-meet__'

/**
 * Peer info shared via gossip
 */
export interface GossipPeerInfo {
  peerId: string
  joinTime: number
  username?: string
}

/**
 * Peer sync message - broadcast via data channels to share known peers
 * This enables mesh network healing when peers miss presence announcements
 */
export interface PeerSyncMessage {
  type: '__peer-sync__'
  /** Sender's peer ID */
  peerId: string
  /** Sender's join timestamp */
  joinTime: number
  /** Sender's username */
  username?: string
  /** List of peers the sender is connected to */
  peers: GossipPeerInfo[]
}

/**
 * Check if a data message is an internal peer-sync message
 */
export function isPeerSyncMessage(data: unknown): data is PeerSyncMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as PeerSyncMessage).type === '__peer-sync__'
  )
}

// ============================================================================
// Screen Share Types
// ============================================================================

/**
 * Screen share state message - broadcast via data channels
 * Used to coordinate single-user screen sharing
 */
export interface ScreenShareMessage {
  type: '__screen-share__'
  /** Action: start, stop, or heartbeat (periodic confirmation while sharing) */
  action: 'start' | 'stop' | 'heartbeat'
  /** Peer ID of the sharer */
  peerId: string
  /** Username of the sharer */
  username?: string
  /** Timestamp for ordering */
  timestamp: number
}

/**
 * Check if a data message is an internal screen-share message
 */
export function isScreenShareMessage(data: unknown): data is ScreenShareMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as ScreenShareMessage).type === '__screen-share__'
  )
}

/**
 * Stream type metadata message - sent when adding streams to identify their purpose
 * This provides reliable stream identification instead of relying on stream ID ordering
 */
export interface StreamTypeMessage {
  type: '__stream-type__'
  /** The stream ID this metadata refers to */
  streamId: string
  /** Purpose of the stream */
  streamType: 'camera' | 'screen-share'
  /** Peer ID of the stream owner */
  peerId: string
  /** Timestamp */
  timestamp: number
}

/**
 * Check if a data message is a stream type message
 */
export function isStreamTypeMessage(data: unknown): data is StreamTypeMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as StreamTypeMessage).type === '__stream-type__'
  )
}

// ============================================================================
// Configuration Types
// ============================================================================

/**
 * Internal provider configuration (used by SSWebRTCProvider)
 */
export interface SSWebRTCConfig {
  /** WebSocket endpoint to Substrate node */
  substrateEndpoint: string
  /** Unique peer identifier (generated once per session) */
  peerId: string
  /** Document/room name for channel namespace */
  documentId: string
  /** BIP39 mnemonic for signing statements */
  mnemonic: string
  /** Optional display username */
  username?: string
  /**
   * Room encryption key (CryptoKey) for end-to-end encryption.
   * When provided, all signaling data (SDPs, presence) is encrypted before
   * being written to the Statement Store. Only participants with this key
   * can decrypt and join the room.
   *
   * Generate with `generateRoomKey()` and share via URL fragment.
   */
  roomKey?: CryptoKey
  /** Presence expiry in seconds (default: 600 = 10 minutes) */
  presenceExpiry?: number
  /** Handshake expiry in seconds (default: 300 = 5 minutes) */
  handshakeExpiry?: number
  /** Cloudflare TURN key ID */
  turnKeyId?: string
  /** Cloudflare TURN API token */
  turnApiToken?: string
  /** Force TURN relay mode from first attempt (useful behind restrictive firewalls) */
  forceRelay?: boolean
  /**
   * ICE gathering timeout in milliseconds (default: 10000).
   * On restrictive networks, you may need to increase this to 15000-20000.
   * The quick timeout (30% of this value) proceeds early if candidates are found.
   */
  iceGatheringTimeout?: number
  /**
   * Screen share heartbeat interval in milliseconds (default: 5000).
   * While sharing, heartbeats are sent to prevent stale state if stop message is lost.
   * Set to 0 to disable heartbeats.
   */
  screenShareHeartbeatInterval?: number
  /**
   * Application topic for filtering statements.
   * This isolates your application's messages from other apps using the same Statement Store.
   * Default: 'ss-meet'
   */
  appTopic?: string
  /** Callbacks */
  onStatus?: (status: ConnectionStatus, message: string) => void
  onPeerConnect?: (peerId: string) => void
  onPeerDisconnect?: (peerId: string) => void
  onPeerLeft?: (peerId: string) => void
  onLog?: (message: string, type: LogType) => void
  onData?: (peerId: string, data: Uint8Array) => void
  /** Called when a remote media stream is received */
  onStream?: (peerId: string, stream: MediaStream) => void
  /** Called when a remote screen share stream is received */
  onScreenShare?: (peerId: string, stream: MediaStream | null) => void
  /** Called when screen share state changes (who is sharing) */
  onScreenShareStateChange?: (sharerPeerId: string | null, sharerUsername?: string) => void
  /** Called when a peer's quality tier changes (requires enableOptimizations()) */
  onQualityChange?: (peerId: string, tier: 'high' | 'medium' | 'low' | 'audio-only') => void
}

// ============================================================================
// Channel Naming Functions
// ============================================================================

/**
 * Generate presence channel name for a peer
 */
export function getPresenceChannel(documentId: string, peerId: string): string {
  return `${documentId}/presence/peer-${peerId}`
}

/**
 * Generate handshake channel name for a peer pair
 * Channel is shared by both peers (offer and answer on same channel)
 * Peers are sorted alphabetically to ensure consistent channel name
 */
export function getHandshakeChannel(documentId: string, peerA: string, peerB: string): string {
  const [first, second] = [peerA, peerB].sort()
  return `${documentId}/handshake/${first}-${second}`
}

// ============================================================================
// Offerer Selection (Older Peer Offers)
// ============================================================================

/**
 * Determine if this peer should be the offerer for a connection.
 * The peer who joined FIRST (older timestamp) is the offerer.
 *
 * This rule ensures:
 * - Only active peers send offers (older peers are still polling/subscribed)
 * - New peers don't waste writes trying to connect to stale presences
 * - Reconnecting peers become "newer" and receive offers from existing peers
 *
 * @param myJoinTime - When I joined (my presence timestamp)
 * @param otherJoinTime - When the other peer joined (their presence timestamp)
 * @param myPeerId - My peer ID (tiebreaker)
 * @param otherPeerId - Other peer ID (tiebreaker)
 */
export function isOfferer(
  myJoinTime: number,
  otherJoinTime: number,
  myPeerId: string,
  otherPeerId: string
): boolean {
  // Older peer (lower timestamp) is the offerer
  if (myJoinTime !== otherJoinTime) {
    return myJoinTime < otherJoinTime
  }
  // Tiebreaker: lower peerId offers (for simultaneous joins)
  return myPeerId < otherPeerId
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Generate a random peer ID
 */
export function generatePeerId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let result = ''
  for (let i = 0; i < 16; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return result
}

/**
 * Calculate expiry value for statement store
 * Upper 32 bits: expiration timestamp in seconds since UNIX epoch
 * Lower 32 bits: sequence number for ordering within same expiry time
 *
 * @param expirySeconds - How many seconds until expiry
 * @param sequence - Optional sequence number (default: 0)
 */
export function calculateExpiry(expirySeconds: number, sequence: number = 0): bigint {
  const expiryTimestamp = Math.floor(Date.now() / 1000) + expirySeconds
  // Combine: upper 32 bits = expiry timestamp, lower 32 bits = sequence
  return (BigInt(expiryTimestamp) << BigInt(32)) | BigInt(sequence & 0xffffffff)
}
