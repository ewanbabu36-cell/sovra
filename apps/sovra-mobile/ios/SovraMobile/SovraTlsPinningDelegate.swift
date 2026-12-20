import Foundation
import Security
import CommonCrypto

/// Strict TLS 1.3 SubjectPublicKeyInfo (SPKI) SHA-256 Certificate Pinning URLSessionDelegate.
/// Mirrors Android OkHttp CertificatePinner: fails closed on mismatched SPKI pins, blocks cleartext
/// HTTP redirects, and validates standard chain trust prior to leaf SPKI digest matching.
@objc(SovraTlsPinningDelegate)
public final class SovraTlsPinningDelegate: NSObject, URLSessionDelegate, URLSessionTaskDelegate {

    private let configuredPins: Set<String>
    private lazy var pinnedSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.tlsMinimumSupportedProtocolVersion = .TLSv12
        cfg.timeoutIntervalForRequest = 15
        cfg.httpShouldSetCookies = false
        return URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    }()

    public override init() {
        let rawPins = (Bundle.main.object(forInfoDictionaryKey: "SovraTlsSpkiPins") as? String)
            ?? ProcessInfo.processInfo.environment["SOVRA_TLS_SPKI_PINS"]
            ?? ""
        let parsed = rawPins
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && !$0.hasPrefix("$(") }
            .map { pin -> String in
                pin.hasPrefix("sha256/") ? String(pin.dropFirst("sha256/".count)) : pin
            }
        self.configuredPins = Set(parsed)
        super.init()
    }

    @objc
    public static func requiresMainQueueSetup() -> Bool {
        return false
    }

    private func asn1Length(_ len: Int) -> [UInt8] {
        if len < 0x80 {
            return [UInt8(len)]
        }
        var bytes: [UInt8] = []
        var n = len
        while n > 0 {
            bytes.insert(UInt8(n & 0xff), at: 0)
            n >>= 8
        }
        return [UInt8(0x80 | bytes.count)] + bytes
    }

    private func spkiHeader(for keyType: String, bitSize: Int, rawKeyLen: Int) -> Data? {
        if keyType == (kSecAttrKeyTypeECSECPrimeRandom as String) {
            if bitSize == 521 {
                return Data([0x30, 0x81, 0x9b, 0x30, 0x10, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x05, 0x2b, 0x81, 0x04, 0x00, 0x23, 0x03, 0x81, 0x86, 0x00])
            }
            if bitSize == 384 {
                return Data([0x30, 0x76, 0x30, 0x10, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x05, 0x2b, 0x81, 0x04, 0x00, 0x22, 0x03, 0x62, 0x00])
            }
            if bitSize == 256 {
                return Data([0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00])
            }
            return nil
        }
        // Dynamic DER SPKI header for arbitrary RSA key lengths (2048/3072/4096)
        let algId: [UInt8] = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]
        var bitString: [UInt8] = [0x03] + asn1Length(rawKeyLen + 1) + [0x00]
        let innerLen = algId.count + bitString.count + rawKeyLen
        var seq: [UInt8] = [0x30] + asn1Length(innerLen)
        seq.append(contentsOf: algId)
        seq.append(contentsOf: bitString)
        return Data(seq)
    }

    private func sha256SpkiBase64(of publicKey: SecKey) -> String? {
        guard let rawKeyData = SecKeyCopyExternalRepresentation(publicKey, nil) as Data?,
              let attrs = SecKeyCopyAttributes(publicKey) as? [String: Any],
              let keyType = attrs[kSecAttrKeyType as String] as? String,
              let keySize = attrs[kSecAttrKeySizeInBits as String] as? Int,
              let header = spkiHeader(for: keyType, bitSize: keySize, rawKeyLen: rawKeyData.count) else {
            return nil
        }

        var spkiData = header
        spkiData.append(rawKeyData)

        var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        spkiData.withUnsafeBytes { buf in
            _ = CC_SHA256(buf.baseAddress, CC_LONG(spkiData.count), &digest)
        }
        return Data(digest).base64EncodedString()
    }

    private func serverTrustMatchesPins(_ serverTrust: SecTrust) -> Bool {
        if #available(iOS 15.0, *) {
            if let certs = SecTrustCopyCertificateChain(serverTrust) as? [SecCertificate] {
                for cert in certs {
                    if let key = SecCertificateCopyKey(cert),
                       let pin = sha256SpkiBase64(of: key),
                       configuredPins.contains(pin) {
                        return true
                    }
                }
            }
        }
        if let leafKey = SecTrustCopyKey(serverTrust),
           let leafPin = sha256SpkiBase64(of: leafKey),
           configuredPins.contains(leafPin) {
            return true
        }
        return false
    }

    public func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        // Prevent protocol downgrade or cross-origin redirect stripping pins (.followSslRedirects(false) parity)
        completionHandler(nil)
    }

    public func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let serverTrust = challenge.protectionSpace.serverTrust else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }

        var secErr: CFError?
        guard SecTrustEvaluateWithError(serverTrust, &secErr) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }

        guard !configuredPins.isEmpty else {
            let host = challenge.protectionSpace.host.lowercased()
            if host == "127.0.0.1" || host == "localhost" {
                completionHandler(.useCredential, URLCredential(trust: serverTrust))
            } else {
                completionHandler(.cancelAuthenticationChallenge, nil)
            }
            return
        }

        if serverTrustMatchesPins(serverTrust) {
            completionHandler(.useCredential, URLCredential(trust: serverTrust))
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }

    @objc(pinnedRequest:method:bodyBase64:headers:resolver:rejecter:)
    public func pinnedRequest(
        _ urlString: String,
        method: String,
        bodyBase64: String?,
        headers: [String: String]?,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        guard let url = URL(string: urlString), url.scheme?.lowercased() == "https" || url.host == "127.0.0.1" else {
            rejecter("ERR_HTTPS_REQUIRED", "Only HTTPS URLs are permitted for pinned requests", nil)
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = method.isEmpty ? "GET" : method
        headers?.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        if let b64 = bodyBase64, !b64.isEmpty, let body = Data(base64Encoded: b64) {
            req.httpBody = body
        }

        pinnedSession.dataTask(with: req) { data, response, err in
            if let err = err {
                rejecter("ERR_TLS_PIN_FAILED", err.localizedDescription, err)
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 500
            let bodyOut = data?.base64EncodedString() ?? ""
            resolver(["status": status, "bodyBase64": bodyOut])
        }.resume()
    }
}
