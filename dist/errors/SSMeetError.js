/**
 * SS-Meet Error Classes
 *
 * Provides typed error handling for the library.
 */
export class SSMeetError extends Error {
    code;
    cause;
    constructor(code, message, cause) {
        super(message);
        this.name = 'SSMeetError';
        this.code = code;
        this.cause = cause;
        // Maintains proper stack trace for where error was thrown
        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, SSMeetError);
        }
    }
    static connectionFailed(message, cause) {
        return new SSMeetError('CONNECTION_FAILED', message, cause);
    }
    static signalingFailed(message, cause) {
        return new SSMeetError('SIGNALING_FAILED', message, cause);
    }
    static peerConnectionFailed(peerId, cause) {
        return new SSMeetError('PEER_CONNECTION_FAILED', `Failed to connect to peer: ${peerId}`, cause);
    }
    static iceGatheringFailed(cause) {
        return new SSMeetError('ICE_GATHERING_FAILED', 'ICE gathering failed or timed out', cause);
    }
    static dataChannelFailed(peerId, cause) {
        return new SSMeetError('DATA_CHANNEL_FAILED', `Data channel failed with peer: ${peerId}`, cause);
    }
    static mediaFailed(message, cause) {
        return new SSMeetError('MEDIA_FAILED', message, cause);
    }
    static invalidConfig(message) {
        return new SSMeetError('INVALID_CONFIG', message);
    }
    static notConnected() {
        return new SSMeetError('NOT_CONNECTED', 'Not connected to meeting');
    }
    static alreadyConnected() {
        return new SSMeetError('ALREADY_CONNECTED', 'Already connected to meeting');
    }
    static blockchainError(message, cause) {
        return new SSMeetError('BLOCKCHAIN_ERROR', message, cause);
    }
    static turnCredentialsFailed(cause) {
        return new SSMeetError('TURN_CREDENTIALS_FAILED', 'Failed to fetch TURN credentials', cause);
    }
}
//# sourceMappingURL=SSMeetError.js.map