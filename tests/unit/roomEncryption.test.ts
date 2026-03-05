import { describe, it, expect, vi, beforeAll } from 'vitest'
import {
  generateRoomKey,
  importRoomKey,
  encryptChannelData,
  decryptChannelData,
  isEncryptedData,
  isValidRoomKey,
  extractRoomKeyFromUrl,
  createShareableUrl
} from '../../src/crypto/roomEncryption'

// Mock crypto.subtle for Node.js environment
beforeAll(() => {
  if (typeof globalThis.crypto === 'undefined') {
    // Node.js 18+ has crypto.subtle built-in
    // For older versions, you'd need to polyfill
  }
})

describe('roomEncryption', () => {
  describe('generateRoomKey', () => {
    it('should generate a valid room key', async () => {
      const key = await generateRoomKey()

      expect(key).toBeDefined()
      expect(typeof key).toBe('string')
      expect(key.length).toBeGreaterThan(0)
      expect(isValidRoomKey(key)).toBe(true)
    })

    it('should generate unique keys', async () => {
      const key1 = await generateRoomKey()
      const key2 = await generateRoomKey()

      expect(key1).not.toBe(key2)
    })

    it('should generate URL-safe key (no +, /, =)', async () => {
      const key = await generateRoomKey()

      expect(key).not.toContain('+')
      expect(key).not.toContain('/')
      expect(key).not.toContain('=')
    })
  })

  describe('importRoomKey', () => {
    it('should import a valid key', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)

      expect(cryptoKey).toBeDefined()
      expect(cryptoKey.type).toBe('secret')
      expect(cryptoKey.algorithm.name).toBe('AES-GCM')
    })

    it('should throw on invalid key', async () => {
      await expect(importRoomKey('invalid')).rejects.toThrow()
    })
  })

  describe('encrypt/decrypt cycle', () => {
    it('should encrypt and decrypt data correctly', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const plaintext = 'Hello, World!'

      const encrypted = await encryptChannelData(cryptoKey, plaintext)
      const decrypted = await decryptChannelData(cryptoKey, encrypted)

      expect(decrypted).toBe(plaintext)
    })

    it('should encrypt JSON data', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const data = { type: 'presence', peerId: 'test-123', timestamp: Date.now() }
      const plaintext = JSON.stringify(data)

      const encrypted = await encryptChannelData(cryptoKey, plaintext)
      const decrypted = await decryptChannelData(cryptoKey, encrypted)

      expect(JSON.parse(decrypted)).toEqual(data)
    })

    it('should produce different ciphertext for same plaintext', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const plaintext = 'Same message'

      const encrypted1 = await encryptChannelData(cryptoKey, plaintext)
      const encrypted2 = await encryptChannelData(cryptoKey, plaintext)

      // Different IVs should produce different ciphertext
      expect(encrypted1).not.toBe(encrypted2)

      // But both should decrypt to same plaintext
      expect(await decryptChannelData(cryptoKey, encrypted1)).toBe(plaintext)
      expect(await decryptChannelData(cryptoKey, encrypted2)).toBe(plaintext)
    })

    it('should fail to decrypt with wrong key', async () => {
      const key1 = await importRoomKey(await generateRoomKey())
      const key2 = await importRoomKey(await generateRoomKey())
      const plaintext = 'Secret message'

      const encrypted = await encryptChannelData(key1, plaintext)

      await expect(decryptChannelData(key2, encrypted)).rejects.toThrow()
    })

    it('should handle unicode characters', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const plaintext = 'Hello 世界 🌍 مرحبا'

      const encrypted = await encryptChannelData(cryptoKey, plaintext)
      const decrypted = await decryptChannelData(cryptoKey, encrypted)

      expect(decrypted).toBe(plaintext)
    })

    it('should handle empty string', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const plaintext = ''

      const encrypted = await encryptChannelData(cryptoKey, plaintext)
      const decrypted = await decryptChannelData(cryptoKey, encrypted)

      expect(decrypted).toBe(plaintext)
    })

    it('should handle large data', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const plaintext = 'x'.repeat(100000) // 100KB

      const encrypted = await encryptChannelData(cryptoKey, plaintext)
      const decrypted = await decryptChannelData(cryptoKey, encrypted)

      expect(decrypted).toBe(plaintext)
    })
  })

  describe('isEncryptedData', () => {
    it('should return true for encrypted data', async () => {
      const keyString = await generateRoomKey()
      const cryptoKey = await importRoomKey(keyString)
      const encrypted = await encryptChannelData(cryptoKey, 'test')

      expect(isEncryptedData(encrypted)).toBe(true)
    })

    it('should return false for JSON data', () => {
      expect(isEncryptedData('{"type":"presence"}')).toBe(false)
      expect(isEncryptedData('[1,2,3]')).toBe(false)
    })

    it('should return false for short strings', () => {
      expect(isEncryptedData('short')).toBe(false)
      expect(isEncryptedData('')).toBe(false)
    })

    it('should return false for plain text', () => {
      expect(isEncryptedData('Hello, World!')).toBe(false)
    })
  })

  describe('isValidRoomKey', () => {
    it('should return true for valid key', async () => {
      const key = await generateRoomKey()
      expect(isValidRoomKey(key)).toBe(true)
    })

    it('should return false for invalid inputs', () => {
      expect(isValidRoomKey('')).toBe(false)
      expect(isValidRoomKey('short')).toBe(false)
      expect(isValidRoomKey('invalid-key-that-is-not-base64')).toBe(false)
      // @ts-expect-error - testing invalid input
      expect(isValidRoomKey(null)).toBe(false)
      // @ts-expect-error - testing invalid input
      expect(isValidRoomKey(undefined)).toBe(false)
      // @ts-expect-error - testing invalid input
      expect(isValidRoomKey(123)).toBe(false)
    })

    it('should return false for wrong length key', () => {
      // Valid base64 but wrong length (not 32 bytes)
      expect(isValidRoomKey('dGVzdA')).toBe(false) // 4 bytes
    })
  })

  describe('extractRoomKeyFromUrl', () => {
    it('should extract key from URL with hash', async () => {
      const key = await generateRoomKey()
      const url = `https://example.com/room/abc#${key}`

      expect(extractRoomKeyFromUrl(url)).toBe(key)
    })

    it('should return null for URL without hash', () => {
      expect(extractRoomKeyFromUrl('https://example.com/room/abc')).toBe(null)
    })

    it('should return null for URL with empty hash', () => {
      expect(extractRoomKeyFromUrl('https://example.com/room/abc#')).toBe(null)
    })

    it('should return null for URL with invalid key', () => {
      expect(extractRoomKeyFromUrl('https://example.com/room/abc#invalidkey')).toBe(null)
    })
  })

  describe('createShareableUrl', () => {
    it('should create URL with key in hash', async () => {
      const key = await generateRoomKey()
      const baseUrl = 'https://example.com/room/abc'

      const shareUrl = createShareableUrl(baseUrl, key)

      expect(shareUrl).toBe(`https://example.com/room/abc#${key}`)
    })

    it('should replace existing hash', async () => {
      const key = await generateRoomKey()
      const baseUrl = 'https://example.com/room/abc#oldkey'

      const shareUrl = createShareableUrl(baseUrl, key)

      expect(shareUrl).toBe(`https://example.com/room/abc#${key}`)
    })

    it('should preserve query parameters', async () => {
      const key = await generateRoomKey()
      const baseUrl = 'https://example.com/room/abc?foo=bar'

      const shareUrl = createShareableUrl(baseUrl, key)

      expect(shareUrl).toContain('?foo=bar')
      expect(shareUrl).toContain(`#${key}`)
    })
  })
})
