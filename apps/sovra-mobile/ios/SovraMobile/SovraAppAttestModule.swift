import Foundation
import DeviceCheck
import CryptoKit

/// Native Apple DCAppAttestService integration for iOS hardware attestation.
/// Binds server single-use challenge nonces via SHA-256 to prevent replay or simulator spoofing.
@objc(SovraAppAttestModule)
public final class SovraAppAttestModule: NSObject {

    @objc
    public static func requiresMainQueueSetup() -> Bool {
        return false
    }

    @objc(attestDevice:resolver:rejecter:)
    public func attestDevice(
        _ challengeNonce: String,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        let trimmedNonce = challengeNonce.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedNonce.isEmpty else {
            rejecter("ERR_INVALID_NONCE", "Server attestation challenge nonce is required", nil)
            return
        }

        let service = DCAppAttestService.shared
        guard service.isSupported else {
            rejecter("ERR_APP_ATTEST_UNSUPPORTED", "Apple App Attest Secure Enclave hardware service is unsupported on this device", nil)
            return
        }

        service.generateKey { keyId, keyErr in
            if let keyErr = keyErr {
                rejecter("ERR_APP_ATTEST_KEYGEN", keyErr.localizedDescription, keyErr)
                return
            }
            guard let keyId = keyId else {
                rejecter("ERR_APP_ATTEST_KEYGEN", "Empty keyId returned from DCAppAttestService", nil)
                return
            }

            let challengeData = Data(trimmedNonce.utf8)
            let clientDataHash = Data(SHA256.hash(data: challengeData))

            service.attestKey(keyId, clientDataHash: clientDataHash) { attestationObj, attestErr in
                if let attestErr = attestErr {
                    rejecter("ERR_APP_ATTEST_FAILED", attestErr.localizedDescription, attestErr)
                    return
                }
                guard let attestationObj = attestationObj else {
                    rejecter("ERR_APP_ATTEST_EMPTY", "Missing attestation payload from Apple DCAppAttestService", nil)
                    return
                }
                resolver([
                    "keyId": keyId,
                    "attestationBase64": attestationObj.base64EncodedString(),
                    "clientDataHashHex": clientDataHash.map { String(format: "%02x", $0) }.joined(),
                ])
            }
        }
    }

    @objc(generateAssertion:payloadJson:resolver:rejecter:)
    public func generateAssertion(
        _ keyId: String,
        payloadJson: String,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        let service = DCAppAttestService.shared
        guard service.isSupported else {
            rejecter("ERR_APP_ATTEST_UNSUPPORTED", "Apple App Attest is unsupported", nil)
            return
        }
        let clientDataHash = Data(SHA256.hash(data: Data(payloadJson.utf8)))
        service.generateAssertion(keyId, clientDataHash: clientDataHash) { assertionData, err in
            if let err = err {
                rejecter("ERR_APP_ATTEST_ASSERTION", err.localizedDescription, err)
                return
            }
            guard let assertionData = assertionData else {
                rejecter("ERR_APP_ATTEST_EMPTY", "Assertion missing", nil)
                return
            }
            resolver(["assertionBase64": assertionData.base64EncodedString()])
        }
    }
}
