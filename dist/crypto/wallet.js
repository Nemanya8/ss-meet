/**
 * Wallet utilities for SS-Meet
 *
 * Provides BIP39 mnemonic generation and SR25519 key derivation
 * for signing Statement Store messages.
 */
import { mnemonicToMiniSecret, ss58Encode } from '@polkadot-labs/hdkd-helpers';
import { sr25519CreateDerive } from '@polkadot-labs/hdkd';
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
/**
 * Generate a random BIP39 mnemonic (12 words)
 */
export function generateRandomMnemonic() {
    return generateMnemonic(wordlist, 128); // 128 bits = 12 words
}
/**
 * Generate a random BIP39 mnemonic (24 words) for higher security
 */
export function generateSecureMnemonic() {
    return generateMnemonic(wordlist, 256); // 256 bits = 24 words
}
/**
 * Derive wallet from mnemonic phrase
 *
 * @param mnemonic - BIP39 mnemonic phrase (12 or 24 words)
 * @param derivationPath - Optional derivation path (default: '//wallet')
 * @param ss58Prefix - Optional SS58 prefix (default: 42 for generic substrate)
 */
export function deriveWallet(mnemonic, derivationPath = '//wallet', ss58Prefix = 42) {
    const miniSecret = mnemonicToMiniSecret(mnemonic, '');
    const derive = sr25519CreateDerive(miniSecret);
    const wallet = derive(derivationPath);
    // Encode SS58 address
    const address = ss58Encode(wallet.publicKey, ss58Prefix);
    return {
        mnemonic,
        address,
        publicKey: wallet.publicKey,
        sign: wallet.sign
    };
}
/**
 * Validate mnemonic phrase
 *
 * @param mnemonic - BIP39 mnemonic phrase to validate
 * @returns true if valid, false otherwise
 */
export function validateMnemonic(mnemonic) {
    try {
        const words = mnemonic.trim().split(/\s+/);
        if (words.length !== 12 && words.length !== 24) {
            return false;
        }
        // Try to derive a wallet - if it works, mnemonic is valid
        mnemonicToMiniSecret(mnemonic, '');
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Generate a new wallet with a fresh mnemonic
 *
 * @param secure - If true, generates 24 words instead of 12 (default: false)
 */
export function createWallet(secure = false) {
    const mnemonic = secure ? generateSecureMnemonic() : generateRandomMnemonic();
    return deriveWallet(mnemonic);
}
//# sourceMappingURL=wallet.js.map