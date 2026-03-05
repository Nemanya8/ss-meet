/**
 * StatementStore: Low-level read/write operations for the statement store
 *
 * This module handles the blockchain communication layer, providing:
 * - Subscribe API for real-time message delivery
 * - Write with expiry for automatic cleanup
 * - Channel-based last-write-wins semantics
 *
 * Uses @novasamatech/sdk-statement for statement encoding and RPC operations.
 */

import { withPolkadotSdkCompat } from '@polkadot-api/polkadot-sdk-compat'
import { createClient } from '@polkadot-api/substrate-client'
import { toHex } from '@polkadot-api/utils'
import { getWsProvider } from '@polkadot-api/ws-provider'
import { sr25519CreateDerive } from '@polkadot-labs/hdkd'
import { mnemonicToMiniSecret } from '@polkadot-labs/hdkd-helpers'

// Import from sdk-statement
import {
  createStatementSdk,
  getStatementSigner,
  stringToTopic,
  createExpiryFromDuration,
  Statement,
  SignedStatement,
} from '@novasamatech/sdk-statement'
import type { TopicFilter, SubscribeFn, RequestFn } from '@novasamatech/sdk-statement'

import type { ChannelValue, LogType } from './types'
import {
  encryptChannelData,
  decryptChannelData,
  isEncryptedData
} from '../crypto/roomEncryption'

export interface StatementStoreConfig {
  endpoint: string
  documentId: string
  mnemonic: string
  /**
   * Application topic for filtering statements.
   * This isolates your application's messages from other apps using the same Statement Store.
   * Default: 'ss-meet'
   */
  appTopic?: string
  /**
   * Room encryption key for end-to-end encryption.
   * When provided, all channel data is encrypted before writing
   * and decrypted after reading from the Statement Store.
   */
  roomKey?: CryptoKey
  onLog?: (message: string, type: LogType) => void
}

// ============================================================================
// StatementStore Class
// ============================================================================

export class StatementStore {
  private endpoint: string
  private documentId: string
  private mnemonic: string
  private appTopic: string
  private roomKey: CryptoKey | undefined
  private onLog: (message: string, type: LogType) => void

  private client: ReturnType<typeof createClient> | null = null
  private publicKey: Uint8Array | null = null
  private signFn: ((message: Uint8Array) => Uint8Array) | null = null
  private publicKeyHex: string = ''

  // SDK instances
  private statementSdk: ReturnType<typeof createStatementSdk> | null = null
  private signer: ReturnType<typeof getStatementSigner> | null = null

  // Subscribe state
  private subscription: (() => void) | null = null
  private statements: Map<string, ChannelValue> = new Map()
  private onStatementCallbacks: Array<(value: ChannelValue) => void> = []
  private initialSyncComplete: boolean = false

  constructor(config: StatementStoreConfig) {
    this.endpoint = config.endpoint
    this.documentId = config.documentId
    this.mnemonic = config.mnemonic
    this.appTopic = config.appTopic || 'ss-meet'
    this.roomKey = config.roomKey
    this.onLog = config.onLog || (() => {})
  }

  async connect(): Promise<void> {
    this.onLog('Connecting to Substrate node...', 'info')

    // Derive wallet from mnemonic
    const miniSecret = mnemonicToMiniSecret(this.mnemonic)
    const derive = sr25519CreateDerive(miniSecret)
    const wallet = derive('//wallet')

    this.publicKey = wallet.publicKey
    this.signFn = wallet.sign
    this.publicKeyHex = toHex(wallet.publicKey)

    // Connect to node (disable heartbeat timeout to prevent disconnects)
    const provider = getWsProvider(this.endpoint, { heartbeatTimeout: Infinity })
    this.client = createClient(withPolkadotSdkCompat(provider))

    // Create request/subscribe adapters for the SDK
    const requestFn: RequestFn = (method, params) => {
      return this.client!.request(method, params)
    }

    const subscribeFn: SubscribeFn = (method, params, onMessage, onError) => {
      const unsubscribe = this.client!._request(
        method,
        params,
        {
          onSuccess: (subscriptionId: string, follow: any) => {
            follow(subscriptionId, {
              next: (event: unknown) => onMessage(event as any),
              error: onError
            })
          },
          onError
        }
      )
      return () => unsubscribe()
    }

    // Initialize SDK
    this.statementSdk = createStatementSdk(requestFn, subscribeFn)
    this.signer = getStatementSigner(this.publicKey, 'sr25519', this.signFn)

    this.onLog(`Connected to: ${this.endpoint}`, 'blockchain')
    this.onLog(`Public Key: ${this.publicKeyHex.substring(0, 20)}...`, 'blockchain')

    // Start subscription
    await this.startSubscription()
  }

  async disconnect(): Promise<void> {
    this.stopSubscription()

    if (this.client) {
      this.client.destroy()
      this.client = null
    }

    this.publicKey = null
    this.signFn = null
    this.statementSdk = null
    this.signer = null
    this.statements.clear()
    this.initialSyncComplete = false
  }

  /**
   * Check if the initial sync from the subscription is complete.
   * Returns true once all existing statements have been received.
   */
  isInitialSyncComplete(): boolean {
    return this.initialSyncComplete
  }

  isConnected(): boolean {
    return this.client !== null && this.signFn !== null
  }

  getPublicKeyHex(): string {
    return this.publicKeyHex
  }

  async write(channel: string, value: ChannelValue): Promise<boolean> {
    if (!this.statementSdk || !this.signer) {
      throw new Error('Not connected to Substrate')
    }

    const json = JSON.stringify(value)

    // Encrypt if room key is provided
    let dataString: string
    if (this.roomKey) {
      dataString = await encryptChannelData(this.roomKey, json)
    } else {
      dataString = json
    }
    const data = new TextEncoder().encode(dataString)

    try {
      // Create expiry: 30 seconds with current timestamp as sequence for priority
      const sequenceNumber = Date.now() % 0xFFFFFFFF
      const expiry = createExpiryFromDuration(30, sequenceNumber)

      // Create statement using SDK types
      const statement: Statement = {
        expiry,
        decryptionKey: stringToTopic(this.documentId),
        channel: stringToTopic(channel),
        topics: [
          stringToTopic(this.appTopic),
          stringToTopic(this.documentId)  // Room ID for subscription filtering
        ],
        data
      }

      // Sign the statement
      const signedStatement = await this.signer.sign(statement) as SignedStatement

      // Submit via SDK
      const result = await this.statementSdk.submit(signedStatement)

      if (result.status === 'new' || result.status === 'known') {
        this.onLog(`Written to ${channel.split('/').pop()}`, 'blockchain')
        return true
      } else {
        this.onLog(`Write rejected: ${JSON.stringify(result)}`, 'error')
        return false
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error'
      this.onLog(`Failed to write to ${channel}: ${msg}`, 'error')
      return false
    }
  }

  private async startSubscription(): Promise<void> {
    if (!this.statementSdk) return

    try {
      // Filter by both app topic AND this room's documentId
      const topicFilter: TopicFilter = {
        matchAll: [
          stringToTopic(this.appTopic),
          stringToTopic(this.documentId)
        ]
      }

      this.initialSyncComplete = false

      this.subscription = this.statementSdk.subscribeStatements(
        topicFilter,
        async (statement) => {
          await this.handleStatementReceived(statement)
        },
        (error) => {
          this.onLog(`Subscription error: ${error.message}`, 'error')
        }
      )

      this.onLog('Subscription started', 'blockchain')
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error'
      this.onLog(`Failed to start subscription: ${msg}`, 'warning')
    }
  }

  private stopSubscription(): void {
    if (this.subscription) {
      this.subscription()
      this.subscription = null
    }
  }

  private async handleStatementReceived(statement: Statement): Promise<void> {
    try {
      if (!statement.data) return

      // Safety check: verify documentId matches
      const expectedDecryptionKey = stringToTopic(this.documentId)
      if (statement.decryptionKey !== expectedDecryptionKey) {
        return // Not for this room
      }

      const rawData = new TextDecoder().decode(statement.data)

      // Decrypt if room key is provided and data looks encrypted
      let json: string
      if (this.roomKey && isEncryptedData(rawData)) {
        try {
          json = await decryptChannelData(this.roomKey, rawData)
        } catch (decryptError) {
          // Failed to decrypt - likely wrong key or corrupted data
          this.onLog('Failed to decrypt statement (wrong room key?)', 'warning')
          return
        }
      } else {
        // No encryption or plaintext data (backwards compatibility)
        json = rawData
      }

      const value = JSON.parse(json) as ChannelValue

      const key = this.getChannelKey(value)
      if (!key) return

      const existing = this.statements.get(key)
      if (!existing || value.timestamp > existing.timestamp) {
        this.statements.set(key, value)
        this.onLog(`Received ${value.type} from ${value.type === 'presence' ? value.peerId : (value as any).from}`, 'blockchain')
        for (const callback of this.onStatementCallbacks) {
          callback(value)
        }
      }
    } catch {
      // Skip malformed statements
    }
  }

  onStatement(callback: (value: ChannelValue) => void): () => void {
    this.onStatementCallbacks.push(callback)
    return () => {
      const index = this.onStatementCallbacks.indexOf(callback)
      if (index >= 0) {
        this.onStatementCallbacks.splice(index, 1)
      }
    }
  }

  readCached(): Map<string, ChannelValue> {
    return new Map(this.statements)
  }

  async readAll(topicFilter?: string): Promise<Map<string, ChannelValue>> {
    const results = new Map<string, ChannelValue>()

    for (const [key, value] of this.statements) {
      if (!topicFilter) {
        results.set(key, value)
      } else if (key.startsWith(topicFilter)) {
        results.set(key, value)
      } else if (topicFilter === 'presence' && value.type === 'presence') {
        results.set(key, value)
      } else if (topicFilter === 'handshake' && (value.type === 'offer' || value.type === 'answer')) {
        results.set(key, value)
      }
    }

    return results
  }

  async readPresences(): Promise<Map<string, ChannelValue>> {
    return this.readAll('presence')
  }

  async readHandshakes(): Promise<Map<string, ChannelValue>> {
    return this.readAll('handshake')
  }

  private getChannelKey(value: ChannelValue): string | null {
    switch (value.type) {
      case 'presence':
        return `presence/${value.peerId}`
      case 'offer':
      case 'answer': {
        const [first, second] = [value.from, value.to].sort()
        return `handshake/${first}-${second}`
      }
      default:
        return null
    }
  }
}
