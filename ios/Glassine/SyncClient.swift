import CryptoKit
import Foundation
import GlassineCore
import Security

enum SyncError: LocalizedError {
    case unpaired(String), refused(String), message(String), busy
    var errorDescription: String? {
        switch self {
        case .unpaired(let s), .refused(let s), .message(let s): s
        case .busy: "Your website only takes so many requests at a time. Glassine will try again in a few minutes."
        }
    }
}

/// Talks to the desktop app over HTTPS, and only to the computer whose certificate was in the pairing code.
final class SyncClient {
    private let computer: Computer
    private let token: String?
    private let session: URLSession
    private var host: String?

    init(computer: Computer, token: String?) {
        self.computer = computer
        self.token = token
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 8
        c.waitsForConnectivity = false
        c.allowsCellularAccess = false
        session = URLSession(configuration: c, delegate: Pin(fingerprint: computer.fingerprint), delegateQueue: nil)
    }
    deinit { session.finishTasksAndInvalidate() }

    func pair(code: String, name: String) async throws -> Paired {
        try Wire.decoder.decode(Paired.self, from: await send("POST", "/sync/pair", JSONEncoder().encode(["code": code, "name": name])))
    }
    /// Finds the computer without waiting long, for when there's another way to sync.
    func find() async throws { _ = try await send("GET", "/sync/state", timeout: 3) }
    func state() async throws -> Library { try Wire.decoder.decode(Library.self, from: await send("GET", "/sync/state")) }
    func push(_ changes: [Change]) async throws -> [PushResult] { try await push(Wire.push(changes)) }
    func push(_ message: Data) async throws -> [PushResult] { try Wire.results(await send("POST", "/sync/push", message)) }
    func sheets() async throws -> [SheetRoll] {
        struct R: Decodable { var sheets: [SheetRoll] }
        return try Wire.decoder.decode(R.self, from: await send("GET", "/sync/sheets")).sheets
    }
    func sheet(_ id: Int) async throws -> Sheet { try Wire.decoder.decode(Sheet.self, from: await send("GET", "/sync/sheets/\(id)")) }
    /// A smaller copy of a scan. The computer may have to make it first, or get the scan from iCloud.
    func scan(_ id: Int, large: Bool) async throws -> Data { try await send("GET", "/sync/scans/\(id)?size=\(large ? "large" : "print")", timeout: 90) }
    func upload(_ jpeg: Data, for clientId: String) async throws { _ = try await send("PUT", "/sync/photos/\(clientId)", jpeg, type: "image/jpeg") }

    /// Tries each of the computer's addresses until one answers, then stays with it.
    private func send(_ method: String, _ path: String, _ body: Data? = nil, type: String = "application/json", timeout: TimeInterval? = nil) async throws -> Data {
        var last: Error = URLError(.cannotFindHost)
        for h in host.map({ [$0] }) ?? computer.hosts {
            guard let url = computer.url(h, path) else { continue }
            var r = URLRequest(url: url)
            r.httpMethod = method
            r.httpBody = body
            if let timeout { r.timeoutInterval = timeout }
            if body != nil { r.setValue(type, forHTTPHeaderField: "Content-Type") }
            if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
            let data: Data, response: URLResponse
            do { (data, response) = try await session.data(for: r) } catch let e as URLError {
                // A cancelled handshake means another computer answered at this address.
                last = e.code == .cancelled ? URLError(.cannotFindHost) : e
                continue
            }
            if host != h { host = h } // several pictures can arrive at once
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return data }
            let why = Wire.error(data) ?? "Your computer answered with an error (\(status))."
            throw status == 401 ? SyncError.unpaired(why) : status < 500 ? SyncError.refused(why) : SyncError.message(why)
        }
        throw last
    }
}

private final class Pin: NSObject, URLSessionDelegate {
    let fingerprint: String
    init(fingerprint: String) { self.fingerprint = fingerprint }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust,
              let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else { return (.cancelAuthenticationChallenge, nil) }
        let seen = SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map { String(format: "%02x", $0) }.joined()
        return seen == fingerprint ? (.useCredential, URLCredential(trust: trust)) : (.cancelAuthenticationChallenge, nil)
    }
}

/// The token that proves this phone was paired.
enum Keychain {
    private static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.lukeymorris.glassine.sync", kSecAttrAccount as String: "token"]
    static var token: String? {
        get {
            var out: CFTypeRef?
            let q = query.merging([kSecReturnData as String: true]) { $1 }
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
            return String(data: d, encoding: .utf8)
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            SecItemAdd(query.merging([kSecValueData as String: Data(newValue.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        }
    }
}
