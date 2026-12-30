import Foundation

// Optional cloud sync: the phone and the computer leave each other encrypted messages on the user's own
// website. The other half is server/src/sync/relay.js.

/// Where the messages are left. It comes from the computer over Wi-Fi, and is gone when cloud sync is turned off there.
public struct Relay: Codable, Equatable, Sendable {
    public var url: String
    public var key: String
    public var host: String { URL(string: url)?.host() ?? url }
    public init(url: String, key: String) { self.url = url; self.key = key }
}

/// Everything the computer hasn't answered yet, as one message.
public struct Letter: Equatable, Sendable {
    public struct Item: Codable, Equatable, Sendable { public var client_id: String; public var file: String }
    public var changes: [Change]
    public var photos: [Item]
    public var isEmpty: Bool { changes.isEmpty && photos.isEmpty }

    /// A new id each time it's left, so the computer answers it even if nothing else changed.
    public func encoded(id: String = Ids.make()) throws -> Data {
        struct Out: Encodable { var id: String; var ops: [[String: Value]]; var photos: [Item] }
        return try JSONEncoder().encode(Out(id: id, ops: changes.map(\.message), photos: photos))
    }
}

/// What the computer leaves in return.
public struct Answer: Decodable, Sendable {
    public struct PhotoResult: Decodable, Sendable { public var file: String; public var ok: Bool; public var error: String? }
    public var at: Double
    /// Cloud sync was turned off on the computer.
    public var off: Bool?
    public var results: [PushResult]?
    public var photos: [PhotoResult]?
    public var state: Library?
}

public extension Notebook {
    /// The next message. `without` are photos that couldn't be read.
    func letter(limit: Int = 500, photos most: Int = 40) -> Letter {
        let out = outgoing(limit: limit), sent = Set(out.map(\.id))
        // A photo can't arrive before its frame.
        let later = Set(waiting.filter { $0.kind == .frame && !sent.contains($0.id) }.compactMap { $0.fields["client_id"]?.string })
        return Letter(changes: out, photos: waitingPhotos.filter { !later.contains($0) }.prefix(most).compactMap { id in photos[id].map { .init(client_id: id, file: $0.file) } })
    }

    /// Takes in the computer's answer. Returns the photo files that are no longer needed.
    mutating func read(_ a: Answer) -> [String] {
        if a.off == true { forgetRelay(); return [] }
        received(a.results ?? [])
        for p in a.photos ?? [] {
            guard let id = photos.first(where: { $0.value.file == p.file && !$0.value.uploaded })?.key else { continue }
            if p.ok { uploaded(id, file: p.file) } else { refusedPhoto(id, p.error ?? "Your computer couldn't save this photo") }
        }
        // It may have been left before the last sync over Wi-Fi.
        guard var lib = a.state, a.at > synced.at ?? 0, canTake(lib) else { return [] }
        lib.at = a.at
        return refresh(lib, at: Date(timeIntervalSince1970: a.at / 1000))
    }
}

#if canImport(CryptoKit)
import CryptoKit

/// The box's name and key, worked out from the pairing token the same way as in server/src/sync/box.js.
public struct CloudBox: Sendable {
    public let id: String
    private let key: SymmetricKey

    public init(token: String) {
        let hash = SHA256.hash(data: Data(token.utf8))
        let hex = { (d: SHA256.Digest) in d.map { String(format: "%02x", $0) }.joined() }
        id = String(hex(SHA256.hash(data: Data("glassine-box:\(hex(hash))".utf8))).prefix(32))
        key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: Data(hash)), info: Data("glassine-relay-v1".utf8), outputByteCount: 32)
    }
    public func seal(_ data: Data, name: String) throws -> Data { try AES.GCM.seal(data, using: key, authenticating: Data(name.utf8)).combined! }
    public func open(_ data: Data, name: String) throws -> Data { try AES.GCM.open(AES.GCM.SealedBox(combined: data), using: key, authenticating: Data(name.utf8)) }
}
#endif
