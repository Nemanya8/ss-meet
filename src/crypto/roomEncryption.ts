/**
 * Room Encryption: End-to-end encryption for Statement Store data
 *
 * This module provides AES-GCM encryption for sensitive signaling data
 * (SDPs, ICE candidates, presence info) stored in the Statement Store.
 *
 * Key sharing is done via URL fragment (#), which is never sent to servers.
 *
 * Usage:
 * ```typescript
 * // Room creator generates key and shares via URL
 * const roomKey = await generateRoomKey()
 * const shareUrl = `https://app.com/room/${roomId}#${roomKey}`
 *
 * // Participants extract key from URL fragment
 * const key = window.location.hash.slice(1)
 * const cryptoKey = await importRoomKey(key)
 *
 * // Encrypt before writing to Statement Store
 * const encrypted = await encryptChannelData(cryptoKey, jsonData)
 *
 * // Decrypt after reading from Statement Store
 * const decrypted = await decryptChannelData(cryptoKey, encrypted)
 * ```
 */

/**
 * Generate a new room encryption key
 * Returns a URL-safe base64 string that can be shared via URL fragment
 */
export async function generateRoomKey(): Promise<string> {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true, // extractable - we need to export it for URL sharing
    ['encrypt', 'decrypt']
  )

  const exported = await crypto.subtle.exportKey('raw', key)
  return arrayBufferToBase64Url(exported)
}

/**
 * Import a room key from a URL-safe base64 string
 * Use this to restore the key from the URL fragment
 */
export async function importRoomKey(base64Key: string): Promise<CryptoKey> {
  const keyData = base64UrlToArrayBuffer(base64Key)

  return crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable once imported
    ['encrypt', 'decrypt']
  )
}

/**
 * Encrypt channel data before writing to Statement Store
 * Returns a base64-encoded string containing IV + ciphertext
 */
export async function encryptChannelData(
  key: CryptoKey,
  plaintext: string
): Promise<string> {
  // Generate random 12-byte IV (recommended for AES-GCM)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoded = new TextEncoder().encode(plaintext)

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  )

  // Prepend IV to ciphertext for storage
  const combined = new Uint8Array(iv.length + ciphertext.byteLength)
  combined.set(iv)
  combined.set(new Uint8Array(ciphertext), iv.length)

  return arrayBufferToBase64Url(combined.buffer)
}

/**
 * Decrypt channel data received from Statement Store
 * Expects a base64-encoded string containing IV + ciphertext
 */
export async function decryptChannelData(
  key: CryptoKey,
  encrypted: string
): Promise<string> {
  const combined = new Uint8Array(base64UrlToArrayBuffer(encrypted))

  // Extract IV (first 12 bytes) and ciphertext (rest)
  const iv = combined.slice(0, 12)
  const ciphertext = combined.slice(12)

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  )

  return new TextDecoder().decode(decrypted)
}

/**
 * Check if a string looks like encrypted data
 * Useful for backwards compatibility with unencrypted rooms
 */
export function isEncryptedData(data: string): boolean {
  // Encrypted data is base64url-encoded and starts with the IV
  // Minimum length: 12 bytes IV + some ciphertext = ~20+ chars base64
  if (data.length < 20) return false

  // Check if it's valid base64url (no standard base64 chars +/)
  // and doesn't look like JSON (which would start with { or [)
  const firstChar = data.charAt(0)
  if (firstChar === '{' || firstChar === '[') return false

  // Try to decode as base64url - if it works and has enough bytes, likely encrypted
  try {
    const decoded = base64UrlToArrayBuffer(data)
    return decoded.byteLength >= 13 // At least IV (12) + 1 byte ciphertext
  } catch {
    return false
  }
}

/**
 * Validate that a string is a valid room key format
 */
export function isValidRoomKey(key: string): boolean {
  if (!key || typeof key !== 'string') return false

  try {
    const decoded = base64UrlToArrayBuffer(key)
    // AES-256 key should be exactly 32 bytes
    return decoded.byteLength === 32
  } catch {
    return false
  }
}

/**
 * Extract room key from URL hash/fragment
 * Returns null if no valid key found
 */
export function extractRoomKeyFromUrl(url?: string): string | null {
  const hash = url
    ? new URL(url).hash
    : (typeof window !== 'undefined' ? window.location.hash : '')

  if (!hash || hash.length < 2) return null

  // Remove the leading #
  const key = hash.slice(1)

  return isValidRoomKey(key) ? key : null
}

/**
 * Create a shareable URL with the room key in the fragment
 * The fragment is never sent to the server
 */
export function createShareableUrl(baseUrl: string, roomKey: string): string {
  // Remove any existing hash
  const url = new URL(baseUrl)
  url.hash = roomKey
  return url.toString()
}

// ============================================================================
// Base64 URL-safe encoding helpers
// ============================================================================

/**
 * Convert ArrayBuffer to URL-safe base64 string
 * Uses base64url encoding (- and _ instead of + and /)
 */
function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  // Convert to base64 and make URL-safe
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '') // Remove padding
}

/**
 * Convert URL-safe base64 string to ArrayBuffer
 */
function base64UrlToArrayBuffer(base64url: string): ArrayBuffer {
  // Convert from URL-safe to standard base64
  let base64 = base64url
    .replace(/-/g, '+')
    .replace(/_/g, '/')

  // Add padding if needed
  while (base64.length % 4) {
    base64 += '='
  }

  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}
