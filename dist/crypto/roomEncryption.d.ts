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
export declare function generateRoomKey(): Promise<string>;
/**
 * Import a room key from a URL-safe base64 string
 * Use this to restore the key from the URL fragment
 */
export declare function importRoomKey(base64Key: string): Promise<CryptoKey>;
/**
 * Encrypt channel data before writing to Statement Store
 * Returns a base64-encoded string containing IV + ciphertext
 */
export declare function encryptChannelData(key: CryptoKey, plaintext: string): Promise<string>;
/**
 * Decrypt channel data received from Statement Store
 * Expects a base64-encoded string containing IV + ciphertext
 */
export declare function decryptChannelData(key: CryptoKey, encrypted: string): Promise<string>;
/**
 * Check if a string looks like encrypted data
 * Useful for backwards compatibility with unencrypted rooms
 */
export declare function isEncryptedData(data: string): boolean;
/**
 * Validate that a string is a valid room key format
 */
export declare function isValidRoomKey(key: string): boolean;
/**
 * Extract room key from URL hash/fragment
 * Returns null if no valid key found
 */
export declare function extractRoomKeyFromUrl(url?: string): string | null;
/**
 * Create a shareable URL with the room key in the fragment
 * The fragment is never sent to the server
 */
export declare function createShareableUrl(baseUrl: string, roomKey: string): string;
//# sourceMappingURL=roomEncryption.d.ts.map