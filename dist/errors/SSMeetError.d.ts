/**
 * SS-Meet Error Classes
 *
 * Provides typed error handling for the library.
 */
export type SSMeetErrorCode = 'CONNECTION_FAILED' | 'SIGNALING_FAILED' | 'PEER_CONNECTION_FAILED' | 'ICE_GATHERING_FAILED' | 'DATA_CHANNEL_FAILED' | 'MEDIA_FAILED' | 'INVALID_CONFIG' | 'NOT_CONNECTED' | 'ALREADY_CONNECTED' | 'BLOCKCHAIN_ERROR' | 'TURN_CREDENTIALS_FAILED';
export declare class SSMeetError extends Error {
    readonly code: SSMeetErrorCode;
    readonly cause?: Error;
    constructor(code: SSMeetErrorCode, message: string, cause?: Error);
    static connectionFailed(message: string, cause?: Error): SSMeetError;
    static signalingFailed(message: string, cause?: Error): SSMeetError;
    static peerConnectionFailed(peerId: string, cause?: Error): SSMeetError;
    static iceGatheringFailed(cause?: Error): SSMeetError;
    static dataChannelFailed(peerId: string, cause?: Error): SSMeetError;
    static mediaFailed(message: string, cause?: Error): SSMeetError;
    static invalidConfig(message: string): SSMeetError;
    static notConnected(): SSMeetError;
    static alreadyConnected(): SSMeetError;
    static blockchainError(message: string, cause?: Error): SSMeetError;
    static turnCredentialsFailed(cause?: Error): SSMeetError;
}
//# sourceMappingURL=SSMeetError.d.ts.map