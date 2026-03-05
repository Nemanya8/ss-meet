/**
 * Wallet utilities for SS-Meet
 *
 * Provides BIP39 mnemonic generation and SR25519 key derivation
 * for signing Statement Store messages.
 */
export interface WalletInfo {
    /** BIP39 mnemonic phrase */
    mnemonic: string;
    /** SS58 encoded address */
    address: string;
    /** Raw public key bytes */
    publicKey: Uint8Array;
    /** Sign function for SR25519 signatures */
    sign: (data: Uint8Array) => Uint8Array;
}
/**
 * Generate a random BIP39 mnemonic (12 words)
 */
export declare function generateRandomMnemonic(): string;
/**
 * Generate a random BIP39 mnemonic (24 words) for higher security
 */
export declare function generateSecureMnemonic(): string;
/**
 * Derive wallet from mnemonic phrase
 *
 * @param mnemonic - BIP39 mnemonic phrase (12 or 24 words)
 * @param derivationPath - Optional derivation path (default: '//wallet')
 * @param ss58Prefix - Optional SS58 prefix (default: 42 for generic substrate)
 */
export declare function deriveWallet(mnemonic: string, derivationPath?: string, ss58Prefix?: number): WalletInfo;
/**
 * Validate mnemonic phrase
 *
 * @param mnemonic - BIP39 mnemonic phrase to validate
 * @returns true if valid, false otherwise
 */
export declare function validateMnemonic(mnemonic: string): boolean;
/**
 * Generate a new wallet with a fresh mnemonic
 *
 * @param secure - If true, generates 24 words instead of 12 (default: false)
 */
export declare function createWallet(secure?: boolean): WalletInfo;
//# sourceMappingURL=wallet.d.ts.map