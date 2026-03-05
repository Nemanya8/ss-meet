/**
 * SS-Meet: WebRTC Video Conferencing via Statement Store
 *
 * A decentralized WebRTC signaling library using Substrate Statement Store.
 *
 * @example
 * ```typescript
 * import { SSMeet, generateRandomMnemonic } from 'ss-meet'
 *
 * const meeting = new SSMeet({
 *   roomId: 'my-meeting-room',
 *   endpoint: 'wss://substrate-node.example.com',
 *   identity: {
 *     peerId: 'alice',
 *     mnemonic: generateRandomMnemonic(),
 *     displayName: 'Alice'
 *   }
 * })
 *
 * meeting.on('stream', (peerId, stream) => {
 *   const video = document.getElementById(`video-${peerId}`)
 *   if (video) video.srcObject = stream
 * })
 *
 * meeting.on('peerJoined', (peer) => {
 *   console.log(`${peer.displayName} joined the meeting`)
 * })
 *
 * const localStream = await navigator.mediaDevices.getUserMedia({
 *   video: true,
 *   audio: true
 * })
 * meeting.setLocalStream(localStream)
 *
 * await meeting.connect()
 * meeting.broadcast({ type: 'chat', message: 'Hello everyone!' })
 * ```
 *
 * @packageDocumentation
 */

// ============================================================================
// Main API
// ============================================================================

export {
  SSMeet,
  type SSMeetConfig,
  type SSMeetIdentity,
  type SSMeetTurnConfig,
  type SSMeetOptions,
  type SSMeetEventMap,
  type PeerInfo
} from './SSMeet'

// ============================================================================
// Core Components (for advanced usage)
// ============================================================================

export { SSWebRTCProvider } from './core/SSWebRTCProvider'
export { StatementStore, type StatementStoreConfig } from './core/StatementStore'
export { SignalingManager, type SignalingConfig, type SignalingEvents } from './core/SignalingManager'
export { PeerManager, type PeerEvents } from './core/PeerManager'
export { TurnCredentials, type TurnConfig } from './core/TurnCredentials'

// ============================================================================
// Meeting Optimizations (Phase 1 & 2)
// ============================================================================

export {
  // Phase 1: Quick Wins
  ActiveSpeakerDetector,
  VideoVisibilityManager,
  AdaptiveBitrateController,
  // Phase 2: Significant Impact
  SimulcastManager,
  LastNVideoManager,
  // Combined Manager
  QualityTierManager,
  // Types
  type AudioLevelConfig,
  type AdaptiveBitrateConfig,
  type SimulcastConfig,
  type LastNConfig,
  type QualityTier,
  type PeerQualityState
} from './core/MeetingOptimizations'

// ============================================================================
// Types
// ============================================================================

export type {
  SSWebRTCConfig,
  ConnectionStatus,
  LogType,
  LogEntry,
  ChannelType,
  ChannelValue,
  PresenceValue,
  OfferValue,
  AnswerValue,
  ScreenShareMessage,
  GossipPeerInfo,
  PeerSyncMessage
} from './core/types'

// ============================================================================
// Utility Functions
// ============================================================================

export {
  generatePeerId,
  isOfferer,
  calculateExpiry,
  getPresenceChannel,
  getHandshakeChannel,
  isPeerSyncMessage,
  isScreenShareMessage
} from './core/types'

// ============================================================================
// Wallet/Crypto
// ============================================================================

export {
  generateRandomMnemonic,
  generateSecureMnemonic,
  deriveWallet,
  validateMnemonic,
  createWallet,
  type WalletInfo
} from './crypto/wallet'

// ============================================================================
// Room Encryption (E2E)
// ============================================================================

export {
  generateRoomKey,
  importRoomKey,
  encryptChannelData,
  decryptChannelData,
  isEncryptedData,
  isValidRoomKey,
  extractRoomKeyFromUrl,
  createShareableUrl
} from './crypto/roomEncryption'

// ============================================================================
// Error Handling
// ============================================================================

export {
  SSMeetError,
  type SSMeetErrorCode
} from './errors/SSMeetError'
