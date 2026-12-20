import Foundation
import Security
import LocalAuthentication

/// Hardware-backed Secure Enclave & Biometric Keychain wrapper for iOS (Face ID / Touch ID).
/// Never stores unencrypted private keys on disk and binds private-key operations to `.biometryCurrentSet`.
@objc(SovraKeychainEnclave)
public final class SovraKeychainEnclave: NSObject {

    private static let keyTag = "network.sovra.mobile.secureenclave.masterkey".data(using: .utf8)!
    private static let algo: SecKeyAlgorithm = .eciesEncryptionCofactorVariableIVX963SHA256AESGCM

    @objc
    public static func requiresMainQueueSetup() -> Bool {
        return false
    }

    private func getOrCreateEnclaveKey(context: LAContext) throws -> SecKey {
        let query: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: Self.keyTag,
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecUseAuthenticationContext as String: context,
            kSecReturnRef as String: true,
        ]
        var existing: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &existing)
        if status == errSecSuccess, let keyRef = existing {
            return (keyRef as! SecKey)
        }

        var accessErr: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            kCFAllocatorDefault,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            [.privateKeyUsage, .biometryCurrentSet],
            &accessErr
        ) else {
            let reason = accessErr?.takeRetainedValue().localizedDescription ?? "Failed to allocate Secure Enclave ACL"
            throw NSError(domain: "SovraKeychainEnclave", code: -101, userInfo: [NSLocalizedDescriptionKey: reason])
        }

        let attrs: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256,
            kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
            kSecPrivateKeyAttrs as String: [
                kSecAttrIsPermanent as String: true,
                kSecAttrApplicationTag as String: Self.keyTag,
                kSecAttrAccessControl as String: access,
            ],
        ]

        var keyGenErr: Unmanaged<CFError>?
        guard let created = SecKeyCreateRandomKey(attrs as CFDictionary, &keyGenErr) else {
            let reason = keyGenErr?.takeRetainedValue().localizedDescription ?? "Secure Enclave key generation unavailable"
            throw NSError(domain: "SovraKeychainEnclave", code: -102, userInfo: [NSLocalizedDescriptionKey: reason])
        }
        return created
    }

    @objc(wrapSecretBiometric:reason:resolver:rejecter:)
    public func wrapSecretBiometric(
        _ secretBase64: String,
        reason: String,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        guard let plainData = Data(base64Encoded: secretBase64), !plainData.isEmpty else {
            rejecter("ERR_INVALID_SECRET", "Valid non-empty base64 secret is required", nil)
            return
        }

        let context = LAContext()
        context.localizedReason = reason.isEmpty ? "Authenticate to protect your Sovra identity key" : reason
        var authErr: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &authErr) else {
            rejecter("ERR_BIOMETRIC_UNAVAILABLE", authErr?.localizedDescription ?? "Biometrics unavailable on device", authErr)
            return
        }

        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: context.localizedReason) { ok, evalErr in
            guard ok else {
                rejecter("ERR_BIOMETRIC_AUTH_FAILED", evalErr?.localizedDescription ?? "Biometric authentication canceled", evalErr)
                return
            }
            do {
                let privKey = try self.getOrCreateEnclaveKey(context: context)
                guard let pubKey = SecKeyCopyPublicKey(privKey),
                      SecKeyIsAlgorithmSupported(pubKey, .encrypt, Self.algo) else {
                    rejecter("ERR_ENCLAVE_UNSUPPORTED", "Secure Enclave ECIES-AES-GCM encryption unsupported", nil)
                    return
                }
                var encErr: Unmanaged<CFError>?
                guard let sealed = SecKeyCreateEncryptedData(pubKey, Self.algo, plainData as CFData, &encErr) as Data? else {
                    let msg = encErr?.takeRetainedValue().localizedDescription ?? "Enclave sealing failed"
                    rejecter("ERR_SEAL_FAILED", msg, nil)
                    return
                }
                resolver(["wrappedBase64": sealed.base64EncodedString(), "protection": "kSecAttrTokenIDSecureEnclave"])
            } catch let err {
                rejecter("ERR_ENCLAVE_KEY_ERROR", err.localizedDescription, err)
            }
        }
    }

    @objc(unwrapSecretBiometric:reason:resolver:rejecter:)
    public func unwrapSecretBiometric(
        _ wrappedBase64: String,
        reason: String,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        guard let sealedData = Data(base64Encoded: wrappedBase64), !sealedData.isEmpty else {
            rejecter("ERR_INVALID_WRAPPED_BLOB", "Valid wrapped base64 payload required", nil)
            return
        }

        let context = LAContext()
        context.localizedReason = reason.isEmpty ? "Authenticate to unlock your Sovra identity key" : reason
        var authErr: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &authErr) else {
            rejecter("ERR_BIOMETRIC_UNAVAILABLE", authErr?.localizedDescription ?? "Biometrics unavailable", authErr)
            return
        }

        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: context.localizedReason) { ok, evalErr in
            guard ok else {
                rejecter("ERR_BIOMETRIC_AUTH_FAILED", evalErr?.localizedDescription ?? "Biometric unlock rejected", evalErr)
                return
            }
            do {
                let privKey = try self.getOrCreateEnclaveKey(context: context)
                guard SecKeyIsAlgorithmSupported(privKey, .decrypt, Self.algo) else {
                    rejecter("ERR_ENCLAVE_UNSUPPORTED", "Secure Enclave decryption unsupported", nil)
                    return
                }
                var decErr: Unmanaged<CFError>?
                guard let plainData = SecKeyCreateDecryptedData(privKey, Self.algo, sealedData as CFData, &decErr) as Data? else {
                    let msg = decErr?.takeRetainedValue().localizedDescription ?? "Secure Enclave unseal failed"
                    rejecter("ERR_UNSEAL_FAILED", msg, nil)
                    return
                }
                resolver(["secretBase64": plainData.base64EncodedString()])
            } catch let err {
                rejecter("ERR_ENCLAVE_KEY_ERROR", err.localizedDescription, err)
            }
        }
    }
}
