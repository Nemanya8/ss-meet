/**
 * TurnCredentials: Manages ICE server configuration for WebRTC
 *
 * Supports Cloudflare TURN credentials with fallback to public STUN servers.
 */
export interface TurnConfig {
    /** Cloudflare TURN key ID */
    keyId?: string;
    /** Cloudflare TURN API token */
    apiToken?: string;
    /** Optional logging callback */
    onLog?: (message: string, type: 'error' | 'warning' | 'info') => void;
}
export declare class TurnCredentials {
    private readonly turnKeyId;
    private readonly apiToken;
    private readonly onLog;
    private cachedCredentials;
    private cacheExpiry;
    constructor(config?: TurnConfig);
    /**
     * Get ICE servers configuration for WebRTC
     * Includes STUN and TURN servers
     */
    getIceServers(): Promise<RTCIceServer[]>;
    /**
     * Clear cached credentials
     */
    clearCache(): void;
    /**
     * Check if Cloudflare TURN is configured
     */
    hasCloudflareConfig(): boolean;
    /**
     * Fallback public ICE servers
     */
    private getPublicIceServers;
}
//# sourceMappingURL=TurnCredentials.d.ts.map