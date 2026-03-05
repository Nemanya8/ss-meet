import { describe, it, expect } from 'vitest'
import { SSMeetError } from '../../src/errors/SSMeetError'

describe('SSMeetError', () => {
  describe('constructor', () => {
    it('should create error with code and message', () => {
      const error = new SSMeetError('CONNECTION_FAILED', 'Test message')

      expect(error).toBeInstanceOf(Error)
      expect(error).toBeInstanceOf(SSMeetError)
      expect(error.name).toBe('SSMeetError')
      expect(error.code).toBe('CONNECTION_FAILED')
      expect(error.message).toBe('Test message')
      expect(error.cause).toBeUndefined()
    })

    it('should create error with cause', () => {
      const cause = new Error('Original error')
      const error = new SSMeetError('BLOCKCHAIN_ERROR', 'Wrapped error', cause)

      expect(error.cause).toBe(cause)
      expect(error.message).toBe('Wrapped error')
    })
  })

  describe('static factory methods', () => {
    it('connectionFailed should create CONNECTION_FAILED error', () => {
      const error = SSMeetError.connectionFailed('Unable to connect')

      expect(error.code).toBe('CONNECTION_FAILED')
      expect(error.message).toBe('Unable to connect')
    })

    it('connectionFailed should include cause', () => {
      const cause = new Error('Network error')
      const error = SSMeetError.connectionFailed('Unable to connect', cause)

      expect(error.cause).toBe(cause)
    })

    it('signalingFailed should create SIGNALING_FAILED error', () => {
      const error = SSMeetError.signalingFailed('Signaling timeout')

      expect(error.code).toBe('SIGNALING_FAILED')
      expect(error.message).toBe('Signaling timeout')
    })

    it('peerConnectionFailed should create PEER_CONNECTION_FAILED error', () => {
      const error = SSMeetError.peerConnectionFailed('peer-123')

      expect(error.code).toBe('PEER_CONNECTION_FAILED')
      expect(error.message).toBe('Failed to connect to peer: peer-123')
    })

    it('iceGatheringFailed should create ICE_GATHERING_FAILED error', () => {
      const error = SSMeetError.iceGatheringFailed()

      expect(error.code).toBe('ICE_GATHERING_FAILED')
      expect(error.message).toBe('ICE gathering failed or timed out')
    })

    it('dataChannelFailed should create DATA_CHANNEL_FAILED error', () => {
      const error = SSMeetError.dataChannelFailed('peer-456')

      expect(error.code).toBe('DATA_CHANNEL_FAILED')
      expect(error.message).toBe('Data channel failed with peer: peer-456')
    })

    it('mediaFailed should create MEDIA_FAILED error', () => {
      const error = SSMeetError.mediaFailed('Camera not available')

      expect(error.code).toBe('MEDIA_FAILED')
      expect(error.message).toBe('Camera not available')
    })

    it('invalidConfig should create INVALID_CONFIG error', () => {
      const error = SSMeetError.invalidConfig('roomId is required')

      expect(error.code).toBe('INVALID_CONFIG')
      expect(error.message).toBe('roomId is required')
    })

    it('notConnected should create NOT_CONNECTED error', () => {
      const error = SSMeetError.notConnected()

      expect(error.code).toBe('NOT_CONNECTED')
      expect(error.message).toBe('Not connected to meeting')
    })

    it('alreadyConnected should create ALREADY_CONNECTED error', () => {
      const error = SSMeetError.alreadyConnected()

      expect(error.code).toBe('ALREADY_CONNECTED')
      expect(error.message).toBe('Already connected to meeting')
    })

    it('blockchainError should create BLOCKCHAIN_ERROR error', () => {
      const error = SSMeetError.blockchainError('RPC failed')

      expect(error.code).toBe('BLOCKCHAIN_ERROR')
      expect(error.message).toBe('RPC failed')
    })

    it('turnCredentialsFailed should create TURN_CREDENTIALS_FAILED error', () => {
      const error = SSMeetError.turnCredentialsFailed()

      expect(error.code).toBe('TURN_CREDENTIALS_FAILED')
      expect(error.message).toBe('Failed to fetch TURN credentials')
    })
  })

  describe('error handling', () => {
    it('should be catchable as Error', () => {
      const error = SSMeetError.notConnected()

      expect(() => {
        throw error
      }).toThrow(Error)
    })

    it('should be catchable as SSMeetError', () => {
      const error = SSMeetError.notConnected()

      expect(() => {
        throw error
      }).toThrow(SSMeetError)
    })

    it('should have proper stack trace', () => {
      const error = SSMeetError.connectionFailed('Test')

      expect(error.stack).toBeDefined()
      expect(error.stack).toContain('SSMeetError')
    })
  })
})
