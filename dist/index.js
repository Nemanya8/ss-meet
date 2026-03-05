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
export { SSMeet } from './SSMeet';
// ============================================================================
// Core Components (for advanced usage)
// ============================================================================
export { SSWebRTCProvider } from './core/SSWebRTCProvider';
export { StatementStore } from './core/StatementStore';
export { SignalingManager } from './core/SignalingManager';
export { PeerManager } from './core/PeerManager';
export { TurnCredentials } from './core/TurnCredentials';
// ============================================================================
// Meeting Optimizations (Phase 1 & 2)
// ============================================================================
export { 
// Phase 1: Quick Wins
ActiveSpeakerDetector, VideoVisibilityManager, AdaptiveBitrateController, 
// Phase 2: Significant Impact
SimulcastManager, LastNVideoManager, 
// Combined Manager
QualityTierManager } from './core/MeetingOptimizations';
// ============================================================================
// Utility Functions
// ============================================================================
export { generatePeerId, isOfferer, calculateExpiry, getPresenceChannel, getHandshakeChannel, isPeerSyncMessage, isScreenShareMessage } from './core/types';
// ============================================================================
// Wallet/Crypto
// ============================================================================
export { generateRandomMnemonic, generateSecureMnemonic, deriveWallet, validateMnemonic, createWallet } from './crypto/wallet';
// ============================================================================
// Room Encryption (E2E)
// ============================================================================
export { generateRoomKey, importRoomKey, encryptChannelData, decryptChannelData, isEncryptedData, isValidRoomKey, extractRoomKeyFromUrl, createShareableUrl } from './crypto/roomEncryption';
// ============================================================================
// Error Handling
// ============================================================================
export { SSMeetError } from './errors/SSMeetError';
//# sourceMappingURL=index.js.map