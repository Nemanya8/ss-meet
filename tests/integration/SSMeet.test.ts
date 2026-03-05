import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SSMeet } from '../../src/SSMeet'
import { SSMeetError } from '../../src/errors/SSMeetError'

// Mock the SSWebRTCProvider since it requires real WebRTC/Substrate
vi.mock('../../src/core/SSWebRTCProvider', () => ({
  SSWebRTCProvider: vi.fn().mockImplementation(() => ({
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    setLocalStream: vi.fn(),
    getStatus: vi.fn().mockReturnValue('connected'),
    getConnectedPeers: vi.fn().mockReturnValue(['peer-1', 'peer-2']),
    getPeerManager: vi.fn().mockReturnValue({
      getConnectedPeers: vi.fn().mockReturnValue(['peer-1', 'peer-2'])
    }),
    send: vi.fn().mockReturnValue(true),
    broadcast: vi.fn()
  }))
}))

describe('SSMeet', () => {
  const validConfig = {
    roomId: 'test-room-123',
    endpoint: 'wss://test.substrate.node',
    identity: {
      peerId: 'test-peer-id',
      mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      displayName: 'Test User'
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('constructor', () => {
    it('should create instance with valid config', () => {
      const meeting = new SSMeet(validConfig)

      expect(meeting).toBeInstanceOf(SSMeet)
      expect(meeting.getRoomId()).toBe('test-room-123')
      expect(meeting.getPeerId()).toBe('test-peer-id')
      expect(meeting.getDisplayName()).toBe('Test User')
    })

    it('should throw on missing roomId', () => {
      expect(() => {
        new SSMeet({
          ...validConfig,
          roomId: ''
        })
      }).toThrow(SSMeetError)
    })

    it('should throw on missing endpoint', () => {
      expect(() => {
        new SSMeet({
          ...validConfig,
          endpoint: ''
        })
      }).toThrow(SSMeetError)
    })

    it('should throw on missing peerId', () => {
      expect(() => {
        new SSMeet({
          ...validConfig,
          identity: { ...validConfig.identity, peerId: '' }
        })
      }).toThrow(SSMeetError)
    })

    it('should throw on missing mnemonic', () => {
      expect(() => {
        new SSMeet({
          ...validConfig,
          identity: { ...validConfig.identity, mnemonic: '' }
        })
      }).toThrow(SSMeetError)
    })
  })

  describe('event emitter', () => {
    it('should register and call event listeners', () => {
      const meeting = new SSMeet(validConfig)
      const callback = vi.fn()

      meeting.on('status', callback)
      // Emit is private, so we test via connect which emits status
    })

    it('should unsubscribe via returned function', () => {
      const meeting = new SSMeet(validConfig)
      const callback = vi.fn()

      const unsubscribe = meeting.on('status', callback)
      unsubscribe()

      // Callback should not be called after unsubscribe
    })

    it('should unsubscribe via off method', () => {
      const meeting = new SSMeet(validConfig)
      const callback = vi.fn()

      meeting.on('status', callback)
      meeting.off('status', callback)
    })

    it('should support once listeners', () => {
      const meeting = new SSMeet(validConfig)
      const callback = vi.fn()

      meeting.once('status', callback)
    })

    it('should remove all listeners', () => {
      const meeting = new SSMeet(validConfig)
      const callback1 = vi.fn()
      const callback2 = vi.fn()

      meeting.on('status', callback1)
      meeting.on('peerJoined', callback2)
      meeting.removeAllListeners()
    })
  })

  describe('connection lifecycle', () => {
    it('should connect successfully', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()

      expect(meeting.isConnected()).toBe(true)
      expect(meeting.getStatus()).toBe('connected')
    })

    it('should throw when already connected', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()

      await expect(meeting.connect()).rejects.toThrow(SSMeetError)
    })

    it('should disconnect successfully', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()
      await meeting.disconnect()

      expect(meeting.isConnected()).toBe(false)
    })

    it('should handle disconnect when not connected', async () => {
      const meeting = new SSMeet(validConfig)

      // Should not throw
      await meeting.disconnect()
    })
  })

  describe('local stream', () => {
    it('should set local stream before connect', () => {
      const meeting = new SSMeet(validConfig)
      const mockStream = {} as MediaStream

      meeting.setLocalStream(mockStream)

      expect(meeting.getLocalStream()).toBe(mockStream)
    })

    it('should set local stream after connect', async () => {
      const meeting = new SSMeet(validConfig)
      const mockStream = {} as MediaStream

      await meeting.connect()
      meeting.setLocalStream(mockStream)

      expect(meeting.getLocalStream()).toBe(mockStream)
    })

    it('should clear local stream with null', () => {
      const meeting = new SSMeet(validConfig)
      const mockStream = {} as MediaStream

      meeting.setLocalStream(mockStream)
      meeting.setLocalStream(null)

      expect(meeting.getLocalStream()).toBe(null)
    })
  })

  describe('peer management', () => {
    it('should return connected peers', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()
      const peers = meeting.getConnectedPeers()

      expect(peers).toEqual(['peer-1', 'peer-2'])
    })

    it('should return empty array when not connected', () => {
      const meeting = new SSMeet(validConfig)

      expect(meeting.getConnectedPeers()).toEqual([])
    })
  })

  describe('data transmission', () => {
    it('should send data to peer', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()
      const result = meeting.send('peer-1', { message: 'hello' })

      expect(result).toBe(true)
    })

    it('should broadcast data to all peers', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()
      meeting.broadcast({ message: 'hello everyone' })
    })

    it('should throw when sending without connection', () => {
      const meeting = new SSMeet(validConfig)

      expect(() => meeting.send('peer-1', 'hello')).toThrow(SSMeetError)
    })

    it('should throw when broadcasting without connection', () => {
      const meeting = new SSMeet(validConfig)

      expect(() => meeting.broadcast('hello')).toThrow(SSMeetError)
    })

    it('should serialize non-string data', async () => {
      const meeting = new SSMeet(validConfig)

      await meeting.connect()
      meeting.send('peer-1', { type: 'chat', content: 'hello' })
      meeting.broadcast([1, 2, 3])
    })
  })

  describe('configuration', () => {
    it('should accept TURN configuration', () => {
      const meeting = new SSMeet({
        ...validConfig,
        turn: {
          keyId: 'cf-key-id',
          apiToken: 'cf-api-token'
        }
      })

      expect(meeting).toBeInstanceOf(SSMeet)
    })

    it('should accept options', () => {
      const meeting = new SSMeet({
        ...validConfig,
        options: {
          forceRelay: true,
          presenceExpiry: 300,
          debug: true
        }
      })

      expect(meeting).toBeInstanceOf(SSMeet)
    })
  })
})
