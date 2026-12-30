import Foundation
import GlassineCore

/// Leaves and collects messages on the user's own website (relay/glassine-relay.php), for when the computer
/// can't be reached. The website only ever sees encrypted data: the key comes from the pairing token.
@MainActor
final class CloudClient {
    let relay: Relay
    private let box: CloudBox
    private let site: Website
    private var seen = ""        // the computer's message that was read last
    private var left: Letter?    // what's waiting there from this phone
    private var files: Set<String> = []

    init(relay: Relay, token: String) {
        self.relay = relay
        box = CloudBox(token: token)
        site = Website(relay)
    }

    /// The computer's message, if there's one that hasn't been read.
    func collect() async throws -> Answer? {
        let (status, tag, data) = try await send("get", file: "computer", extra: ["seen": seen])
        if status == 404 {
            if !seen.isEmpty { seen = ""; left = nil; files = [] } // the website lost its files, so leave ours again
            return nil
        }
        guard status == 200 else { return nil }
        guard let plain = try? box.open(data, name: "computer"), let a = try? Wire.decoder.decode(Answer.self, from: plain) else {
            throw SyncError.message("The message from your computer can't be read. Sync once on the same Wi-Fi, and update both apps.")
        }
        seen = tag
        return a
    }

    /// Leaves everything the computer hasn't answered. The message only lists photos that are already there, so it goes
    /// first without the new ones, and again once they've followed.
    func leave(_ letter: Letter, photo: (String) -> Data?) async throws {
        guard letter != left, !(letter.isEmpty && left == nil) else { return }
        let new = letter.photos.filter { !files.contains($0.file) }
        if !new.isEmpty {
            var first = letter
            first.photos.removeAll { new.contains($0) }
            if first != left, !first.isEmpty { try await put(first) }
        }
        for (i, p) in new.enumerated() {
            guard let data = photo(p.file) else { continue }
            if i > 0 { try await Task.sleep(for: .seconds(1)) }
            _ = try await send("put", file: "photo-\(p.file)", body: box.seal(data, name: "photo-\(p.file)"))
            files.insert(p.file)
        }
        try await put(letter)
    }
    private func put(_ letter: Letter) async throws {
        _ = try await send("put", file: "phone", body: box.seal(letter.encoded(), name: "phone"))
        left = letter
    }

    private func send(_ what: String, file: String, extra: [String: String] = [:], body: Data? = nil) async throws -> (Int, String, Data) {
        try await site.send(what, box: box.id, file: file, extra: extra, body: body)
    }
}

/// Requests to the file on the user's website, not too many at a time.
actor Website {
    private let relay: Relay
    private let session: URLSession
    private var resumeAt = Date.distantPast // web hosts turn away anyone who asks too often
    private var strikes = 0
    private var asked: [Date] = []

    init(_ relay: Relay) {
        self.relay = relay
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 30
        c.waitsForConnectivity = false
        session = URLSession(configuration: c, delegate: NoRedirects(), delegateQueue: nil)
    }
    deinit { session.finishTasksAndInvalidate() }

    /// How many more requests fit. Logging a roll would otherwise ask once per frame, and some hosts block after about ten in three minutes.
    var room: Int {
        asked.removeAll { $0 < .now - 180 }
        return Date.now >= resumeAt ? 8 - asked.count : 0
    }

    func send(_ what: String, box: String, file: String, extra: [String: String] = [:], body: Data? = nil) async throws -> (Int, String, Data) {
        guard room > 0 else { throw SyncError.busy }
        asked.append(.now)
        guard var c = URLComponents(string: relay.url), c.scheme == "https" else { throw SyncError.message("The address of your website isn't secure. Set it up again on your computer.") }
        c.queryItems = ["do": what, "box": box, "file": file].merging(extra) { $1 }.map { URLQueryItem(name: $0, value: $1) }
        var r = URLRequest(url: c.url!)
        r.httpMethod = body == nil ? "GET" : "POST"
        r.httpBody = body
        r.setValue(relay.key, forHTTPHeaderField: "X-Glassine-Key")
        r.setValue("Glassine", forHTTPHeaderField: "User-Agent")
        if body != nil { r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await session.data(for: r)
        // The web host's own limit, so it comes without our header. Wait longer each time, up to 15 minutes.
        if let h = response as? HTTPURLResponse, h.statusCode == 429 || h.statusCode == 503 {
            let asked = h.value(forHTTPHeaderField: "Retry-After").flatMap(Double.init) ?? 0
            resumeAt = .now + min(max(asked, 300 * pow(2, Double(strikes))), 900)
            strikes = min(strikes + 1, 2)
            throw SyncError.busy
        }
        guard let h = response as? HTTPURLResponse, h.value(forHTTPHeaderField: "X-Glassine") == "relay" else { throw SyncError.message("The Glassine file is missing from \(relay.host). Check it in Glassine on your computer.") }
        guard h.statusCode < 400 || h.statusCode == 404 else { throw SyncError.message(Wire.error(data) ?? "\(relay.host) answered with an error (\(h.statusCode)).") }
        strikes = 0
        return (h.statusCode, h.value(forHTTPHeaderField: "X-Glassine-Tag") ?? "", data)
    }
}

/// The key is in a header, so it must not follow a redirect to somewhere else.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}
