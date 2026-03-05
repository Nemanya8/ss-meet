/**
 * SS-Meet Error Classes
 *
 * Provides typed error handling for the library.
 */

export type SSMeetErrorCode =
  | 'CONNECTION_FAILED'
  | 'SIGNALING_FAILED'
  | 'PEER_CONNECTION_FAILED'
  | 'ICE_GATHERING_FAILED'
  | 'DATA_CHANNEL_FAILED'
  | 'MEDIA_FAILED'
  | 'INVALID_CONFIG'
  | 'NOT_CONNECTED'
  | 'ALREADY_CONNECTED'
  | 'BLOCKCHAIN_ERROR'
  | 'TURN_CREDENTIALS_FAILED'

export class SSMeetError extends Error {
  readonly code: SSMeetErrorCode
  readonly cause?: Error

  constructor(code: SSMeetErrorCode, message: string, cause?: Error) {
    super(message)
    this.name = 'SSMeetError'
    this.code = code
    this.cause = cause

    // Maintains proper stack trace for where error was thrown
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SSMeetError)
    }
  }

  static connectionFailed(message: string, cause?: Error): SSMeetError {
    return new SSMeetError('CONNECTION_FAILED', message, cause)
  }

  static signalingFailed(message: string, cause?: Error): SSMeetError {
    return new SSMeetError('SIGNALING_FAILED', message, cause)
  }

  static peerConnectionFailed(peerId: string, cause?: Error): SSMeetError {
    return new SSMeetError(
      'PEER_CONNECTION_FAILED',
      `Failed to connect to peer: ${peerId}`,
      cause
    )
  }

  static iceGatheringFailed(cause?: Error): SSMeetError {
    return new SSMeetError(
      'ICE_GATHERING_FAILED',
      'ICE gathering failed or timed out',
      cause
    )
  }

  static dataChannelFailed(peerId: string, cause?: Error): SSMeetError {
    return new SSMeetError(
      'DATA_CHANNEL_FAILED',
      `Data channel failed with peer: ${peerId}`,
      cause
    )
  }

  static mediaFailed(message: string, cause?: Error): SSMeetError {
    return new SSMeetError('MEDIA_FAILED', message, cause)
  }

  static invalidConfig(message: string): SSMeetError {
    return new SSMeetError('INVALID_CONFIG', message)
  }

  static notConnected(): SSMeetError {
    return new SSMeetError('NOT_CONNECTED', 'Not connected to meeting')
  }

  static alreadyConnected(): SSMeetError {
    return new SSMeetError('ALREADY_CONNECTED', 'Already connected to meeting')
  }

  static blockchainError(message: string, cause?: Error): SSMeetError {
    return new SSMeetError('BLOCKCHAIN_ERROR', message, cause)
  }

  static turnCredentialsFailed(cause?: Error): SSMeetError {
    return new SSMeetError(
      'TURN_CREDENTIALS_FAILED',
      'Failed to fetch TURN credentials',
      cause
    )
  }
}
