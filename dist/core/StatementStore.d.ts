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
import type { ChannelValue, LogType } from './types';
export interface StatementStoreConfig {
    endpoint: string;
    documentId: string;
    mnemonic: string;
    /**
     * Application topic for filtering statements.
     * This isolates your application's messages from other apps using the same Statement Store.
     * Default: 'ss-meet'
     */
    appTopic?: string;
    /**
     * Room encryption key for end-to-end encryption.
     * When provided, all channel data is encrypted before writing
     * and decrypted after reading from the Statement Store.
     */
    roomKey?: CryptoKey;
    onLog?: (message: string, type: LogType) => void;
}
export declare class StatementStore {
    private endpoint;
    private documentId;
    private mnemonic;
    private appTopic;
    private roomKey;
    private onLog;
    private client;
    private publicKey;
    private signFn;
    private publicKeyHex;
    private statementSdk;
    private signer;
    private subscription;
    private statements;
    private onStatementCallbacks;
    private initialSyncComplete;
    constructor(config: StatementStoreConfig);
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    /**
     * Check if the initial sync from the subscription is complete.
     * Returns true once all existing statements have been received.
     */
    isInitialSyncComplete(): boolean;
    isConnected(): boolean;
    getPublicKeyHex(): string;
    write(channel: string, value: ChannelValue): Promise<boolean>;
    private startSubscription;
    private stopSubscription;
    private handleStatementReceived;
    onStatement(callback: (value: ChannelValue) => void): () => void;
    readCached(): Map<string, ChannelValue>;
    readAll(topicFilter?: string): Promise<Map<string, ChannelValue>>;
    readPresences(): Promise<Map<string, ChannelValue>>;
    readHandshakes(): Promise<Map<string, ChannelValue>>;
    private getChannelKey;
}
//# sourceMappingURL=StatementStore.d.ts.map