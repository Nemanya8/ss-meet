import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { TurnCredentials } from '../../src/core/TurnCredentials'

describe('TurnCredentials', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('constructor', () => {
    it('should create instance with default empty config', () => {
      const creds = new TurnCredentials()
      expect(creds.hasCloudflareConfig()).toBe(false)
    })

    it('should create instance with Cloudflare config', () => {
      const creds = new TurnCredentials({
        keyId: 'test-key-id',
        apiToken: 'test-api-token'
      })
      expect(creds.hasCloudflareConfig()).toBe(true)
    })

    it('should return false for partial config', () => {
      const credsKeyOnly = new TurnCredentials({ keyId: 'test-key-id' })
      expect(credsKeyOnly.hasCloudflareConfig()).toBe(false)

      const credsTokenOnly = new TurnCredentials({ apiToken: 'test-token' })
      expect(credsTokenOnly.hasCloudflareConfig()).toBe(false)
    })
  })

  describe('getIceServers', () => {
    it('should return public servers when no Cloudflare config', async () => {
      const creds = new TurnCredentials()
      const servers = await creds.getIceServers()

      expect(servers).toHaveLength(4)
      expect(servers[0].urls).toBe('stun:stun.l.google.com:19302')
      expect(servers[3].urls).toBe('turn:openrelay.metered.ca:443')
    })

    it('should fetch Cloudflare credentials when configured', async () => {
      const mockResponse = {
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478'] },
          {
            urls: ['turn:turn.cloudflare.com:3478'],
            username: 'cf-user',
            credential: 'cf-pass'
          }
        ]
      }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse)
      })

      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token'
      })

      const servers = await creds.getIceServers()

      expect(fetch).toHaveBeenCalledWith(
        'https://rtc.live.cloudflare.com/v1/turn/keys/test-key/credentials/generate-ice-servers',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json'
          }
        })
      )

      expect(servers).toHaveLength(2)
      expect(servers[1].username).toBe('cf-user')
      expect(servers[1].credential).toBe('cf-pass')
    })

    it('should return cached credentials when still valid', async () => {
      const mockResponse = {
        iceServers: [{ urls: ['stun:cached.example.com:3478'] }]
      }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse)
      })

      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token'
      })

      // First call fetches
      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(1)

      // Second call uses cache
      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('should refetch when cache is about to expire', async () => {
      const mockResponse = {
        iceServers: [{ urls: ['stun:example.com:3478'] }]
      }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse)
      })

      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token'
      })

      // First call
      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(1)

      // Advance time to near expiry (23+ hours)
      vi.advanceTimersByTime(23 * 60 * 60 * 1000 + 1)

      // Should refetch
      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('should fallback to public servers on fetch error', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const onLog = vi.fn()
      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token',
        onLog
      })

      const servers = await creds.getIceServers()

      expect(onLog).toHaveBeenCalledWith(
        'Failed to fetch Cloudflare TURN credentials: Network error',
        'warning'
      )
      expect(servers).toHaveLength(4)
      expect(servers[0].urls).toBe('stun:stun.l.google.com:19302')
    })

    it('should fallback to public servers on non-ok response', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401
      })

      const onLog = vi.fn()
      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token',
        onLog
      })

      const servers = await creds.getIceServers()

      expect(onLog).toHaveBeenCalledWith(
        expect.stringContaining('Failed to fetch TURN credentials: 401'),
        'warning'
      )
      expect(servers).toHaveLength(4)
    })
  })

  describe('clearCache', () => {
    it('should clear cached credentials', async () => {
      const mockResponse = {
        iceServers: [{ urls: ['stun:example.com:3478'] }]
      }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse)
      })

      const creds = new TurnCredentials({
        keyId: 'test-key',
        apiToken: 'test-token'
      })

      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(1)

      creds.clearCache()

      await creds.getIceServers()
      expect(fetch).toHaveBeenCalledTimes(2)
    })
  })
})
