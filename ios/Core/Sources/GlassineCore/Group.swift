import Foundation

// Sync: every device keeps the whole log, and they keep in step through iCloud, the user's own website, or both
// (docs/sync.md). The desktop's half is server/src/sync/group.js. Here is what's asked for and when; the app
// brings the folder, the website and the storage.

/// What a device that already syncs shows as a code. It opens the user's log, so it isn't kept anywhere.
public struct JoinLink: Equatable, Sendable, Identifiable {
    public var id: String { door }
    public var url: String, key: String, secret: String
    /// The device that showed it, and the box where the first file of the one that uses it goes.
    public var from: String, door: String

    public init?(_ text: String) {
        guard let c = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)), c.scheme == "glassine", c.host == "share" else { return nil }
        let q = Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }
        let hex = { (k: String, n: ClosedRange<Int>) -> String? in q[k].flatMap { n.contains($0.count) && $0.allSatisfy { "0123456789abcdef".contains($0) } ? $0 : nil } }
        guard q["v"] == "1", let u = q["u"], u.hasPrefix("https://"), let k = hex("k", 32...64), let s = hex("s", 64...64), let f = hex("f", 32...32), let d = hex("d", 32...32) else { return nil }
        (url, key, secret, from, door) = (u, k, s, f, d)
    }
    init(web: GroupState.Web, from: String, door: String) { (url, key, secret, self.from, self.door) = (web.url, web.key, web.secret, from, door) }
    public var text: String {
        var c = URLComponents()
        (c.scheme, c.host) = ("glassine", "share")
        c.queryItems = [("v", "1"), ("u", url), ("k", key), ("s", secret), ("f", from), ("d", door)].map { URLQueryItem(name: $0.0, value: $0.1) }
        return c.string!
    }
    var web: GroupState.Web { .init(url: url, key: key, secret: secret) }
}

/// What a device keeps about Sync, apart from the notebook.
public struct GroupState: Codable, Equatable, Sendable {
    public struct Web: Codable, Hashable, Sendable {
        public var url: String, key: String, secret: String
        public var host: String { URL(string: url)?.host() ?? url }
    }
    struct Invite: Codable, Equatable, Sendable { var door: String; var at: Date }
    public var device: String
    public var icloud = false
    public var web: Web?
    var invites: [Invite] = []
    /// Photos this device left on the website.
    var left: [String] = []
    /// The first file still has to go behind this door.
    var door: String?
    var log: SharedLog.File?
    public var isOn: Bool { icloud || web != nil }
    public init(device: String = Ids.make()) { self.device = device }
}

/// A folder the user's devices share, such as Glassine's in iCloud Drive.
public protocol SharedFolder: Sendable {
    /// Names, with something that changes when the file does. Nil for one that's not on this device yet, which is then sent for.
    func list(_ dir: String) async throws -> [String: String?]
    func read(_ path: String) async throws -> Data
    func write(_ data: Data, to path: String) async throws
    func remove(_ path: String) async throws
    func age(_ path: String) async -> TimeInterval
    /// Why what was written isn't getting to the others, such as a full iCloud.
    func problem() async -> String?
}
public extension SharedFolder { func problem() async -> String? { nil } }
/// The user's website. Boxes are named and sealed with a token.
public protocol Mailbox: Sendable {
    /// The file and its tag. Nil when it isn't there, or is still the one with the tag `seen`.
    func get(_ file: String, of token: String, seen: String) async throws -> (data: Data, tag: String)?
    func put(_ data: Data, as file: String, of token: String) async throws
    func delete(_ files: [String], of token: String) async throws
    func empty(_ token: String) async throws
    /// How many more requests it can take now.
    func room() async -> Int
}
/// The app, which keeps the notebook, the state and the photos.
@MainActor
public protocol GroupHost: AnyObject {
    var deviceName: String { get }
    var notebook: Notebook { get }
    func write(_ notebook: Notebook)
    func keep(_ state: GroupState)
    func folder() async -> SharedFolder?
    func mailbox(_ web: GroupState.Web) -> Mailbox
    func photo(_ file: String) -> Data?
    func hasPhoto(_ file: String) -> Bool
    func savePhoto(_ data: Data, as file: String)
    func discard(_ files: [String])
    func pack(_ data: Data) throws -> Data
    func unpack(_ data: Data) throws -> Data
    /// Before two logs are joined.
    func backUp()
}

public struct GroupError: LocalizedError, Equatable {
    public var errorDescription: String?
    public init(_ s: String) { errorDescription = s }
}

@MainActor
public final class GroupSync {
    /// What's there already, to show before joining.
    public struct Look: Equatable, Sendable {
        public var devices: [String]
        public var rolls = 0, shots = 0
        public var link: JoinLink?
    }
    public struct Peer: Identifiable, Equatable, Sendable { public var id: String, name: String?, isThis: Bool, seen: Date? }
    private struct Other { var mark: String?, tag: String?, at: Int?, photos: [String] = [], up: [String] = [] }

    public private(set) var state: GroupState
    private var log: SharedLog
    private unowned let host: GroupHost
    private var others: [String: Other] = [:]
    private var sent: (folder: String?, web: String?) = (nil, nil)
    private var running: Task<Void, Error>?
    private var last = Date.distantPast
    private var quiet = 0
    private var dirty = true
    /// What was written down last, and kept last, so a round without news costs nothing.
    private var noted: Notebook?, kept: GroupState?
    public private(set) var checked: Date?

    public init(_ state: GroupState?, host: GroupHost) {
        self.state = state ?? GroupState()
        self.host = host
        log = SharedLog(device: self.state.device, name: host.deviceName)
        if let f = self.state.log { _ = try? log.join(f) }
        self.state.log = nil
    }

    private func change(_ what: (inout Notebook) -> Void) { var n = host.notebook; what(&n); host.write(n) }
    private func save() { kept = state; var s = state; s.log = log.file(); host.keep(s) }
    public var peers: [Peer] {
        log.devices.filter { !$0.value.isGone }.map { id, d in Peer(id: id, name: d.name, isThis: id == log.device, seen: others[id]?.at.map { Date(timeIntervalSince1970: Double($0) / 1000) }) }
            .sorted { $0.isThis != $1.isThis ? $0.isThis : ($0.name ?? "", $0.id) < ($1.name ?? "", $1.id) }
    }

    // MARK: Turning it on and off

    public func look(icloud: Bool = false, link: JoinLink? = nil) async throws -> Look {
        var l = SharedLog(device: "look", name: "")
        let files = if let link { try await readWeb(link) } else { try await readFolder(all: true).map(\.file) }
        for f in files { try l.join(f) }
        let items = l.view().items.values
        return Look(devices: l.devices.values.filter { !$0.isGone }.map { $0.name ?? "A device" }.sorted(), rolls: items.filter { $0.t == "roll" }.count, shots: items.filter { $0.t == "frame" }.count, link: link)
    }

    /// Joins the others. A phone that's paired with a computer takes the computer's log over from them, so that computer has to be there.
    public func turnOn(icloud: Bool = false, link: JoinLink? = nil) async throws {
        if let link, let web = state.web, web.secret != link.secret { throw GroupError("This device already syncs through a website. Turn that off first.") }
        // Read first, so nothing has changed if that doesn't work.
        var files = if let link { try await readWeb(link) } else { [SharedLog.File]() }
        if link != nil, files.isEmpty { throw GroupError("The other device hasn't left its log there yet. Open Glassine on it and try again.") }
        if icloud { files += try await readFolder(all: true).map(\.file) }
        try? await running?.value
        var joined = log
        for f in files { try joined.join(f) }

        if !state.isOn {
            host.backUp()
            if let home = host.notebook.home, host.notebook.syncedAt != nil {
                let known = Set(joined.items.keys), n = host.notebook
                let shots = (n.synced.loaded + (n.synced.parked ?? []) + (n.synced.developing ?? [])).flatMap(\.shots).map(\.clientId)
                guard joined.devices.values.contains(where: { $0.pair == home && !$0.isGone }), shots.allSatisfy(known.contains) else {
                    throw GroupError("Turn on Sync on your computer first, in Settings, and wait a minute. This device gets its log from there.")
                }
                var moved = n
                guard moved.leaveForSharing() else { throw GroupError("Your computer doesn't have everything from this device yet. Sync with it once on the same Wi-Fi, then try again.") }
                host.write(moved)
            }
        }
        if icloud { state.icloud = true }
        if let link { state.web = link.web; state.door = link.door }
        change { $0.startSharing() }
        present()
        if log.items.isEmpty, host.notebook.uids?.isEmpty == false {
            // A notebook that was in the log before, on a phone that has lost its records. The records know better.
            log = joined.adding(log)
            var n = host.notebook
            _ = n.note(in: &log, onlyNew: true)
            host.write(n)
        } else {
            note()
            log = joined.adding(log)
        }
        write()
        dirty = true
        save()
        try await round()
    }

    /// Turns off one way, or both. The log stays on every device.
    public func turnOff(icloud: Bool = true, web: Bool = true) async {
        try? await running?.value
        note()
        let all = (icloud || !state.icloud) && (web || state.web == nil)
        let d = log.devices[log.device], now = max(Int(Date.now.timeIntervalSince1970 * 1000), (d?.added ?? 0) + 1)
        log.devices[log.device] = all ? .init(name: host.deviceName, added: d?.added, left: now, web: d?.web) : .init(name: host.deviceName, added: now, web: web ? nil : 1)
        dirty = true
        try? await leave(website: true) // so the others know
        if web, let w = state.web, !state.left.isEmpty { try? await host.mailbox(w).delete(state.left.map { "photo-\($0)" }, of: Self.token(w.secret, log.device)) }
        if icloud { state.icloud = false }
        if web { (state.web, state.door, state.invites, state.left) = (nil, nil, [], []) }
        if all { change { $0.stopSharing() } }
        (others, sent, dirty) = ([:], (nil, nil), true)
        save()
    }

    /// A code for another device. It works once, for a day.
    public func invite() async throws -> JoinLink {
        guard let web = state.web else { throw GroupError("Turn on Sync through your website first.") }
        try await round() // what the code leads to has to be there
        let door = Ids.make()
        state.invites = (state.invites + [.init(door: door, at: .now)]).suffix(5)
        save()
        return JoinLink(web: web, from: log.device, door: door)
    }
    /// For a device that's lost or not used any more.
    public func remove(_ id: String) {
        guard var d = log.devices[id], id != log.device else { return }
        d.left = max(Int(Date.now.timeIntervalSince1970 * 1000), (d.added ?? 0) + 1)
        log.devices[id] = d
        dirty = true
        save()
    }

    private func present() {
        let old = log.devices[log.device], web = state.web == nil ? nil : 1
        if let old, !old.isGone, old.name == host.deviceName, old.web == web { return }
        log.devices[log.device] = .init(name: host.deviceName, added: max(Int(Date.now.timeIntervalSince1970 * 1000), max(old?.added ?? 0, old?.left ?? 0) + 1), web: web)
        (dirty, kept) = (true, nil)
    }

    // MARK: Running

    /// Writes down what was changed here. Call it soon after a change, so it gets the time it was made.
    public func note(at date: Date = .now) {
        guard host.notebook.isSharing, host.notebook != noted else { return }
        defer { noted = host.notebook }
        var n = host.notebook
        if n.note(in: &log, at: date) { dirty = true; host.write(n); save() } else if n != host.notebook { host.write(n) }
    }
    private func write() {
        var n = host.notebook
        let unused = n.write(log)
        host.write(n)
        host.discard(unused)
        noted = nil
        note() // what was settled
    }

    /// Whether it's time to ask the website again. Web hosts can block an address that asks about ten times in three minutes.
    public func due(_ now: Date = .now) -> Bool {
        guard state.web != nil else { return true }
        let since = now.timeIntervalSince(last)
        return since >= min(60 * pow(2, Double(quiet)), 300) || (since >= 20 && dirty)
    }

    /// Collects what others left, and leaves what's here. `website` is false for a quick look at iCloud only.
    public func round(website: Bool = true) async throws {
        let before = running
        let mine = Task { @MainActor in
            _ = try? await before?.value
            try await self.once(website: website)
        }
        running = mine
        try await mine.value
    }
    private func once(website: Bool) async throws {
        guard state.isOn else { return }
        var wrong: Error?
        func attempt(_ what: () async throws -> Void) async { do { try await what() } catch { wrong = wrong ?? error } }
        note()
        present()
        if state.icloud { await attempt { for f in try await readFolder() { await attempt { try take(f.file, mark: f.mark) } } } }
        if website, state.web != nil {
            last = .now
            quiet += 1
            await attempt { try await collect() }
        }
        if log.devices[log.device]?.isGone == true { // removed on another device
            (state.icloud, state.web, state.door, state.invites, state.left) = (false, nil, nil, [], [])
            change { $0.stopSharing() }
            (others, sent, dirty) = ([:], (nil, nil), true)
            save()
            return
        }
        await attempt { try await leave(website: website) }
        if state.icloud { await attempt { try await folderPhotos() } }
        if state.icloud, let p = await host.folder()?.problem() { wrong = wrong ?? GroupError(p) }
        if website, state.web != nil { await attempt { try await webPhotos() } }
        if state != kept { save() }
        if let wrong { throw wrong }
        checked = .now
    }

    private func take(_ f: SharedLog.File, mark: String? = nil, tag: String? = nil) throws {
        var joined = log
        let news: Bool
        do { news = try joined.join(f) } catch is SharedLog.NewerVersion { throw GroupError("Another device has a newer Glassine. Update this one to keep syncing.") }
        if news {
            note()
            try log.join(f) // it may have changed while the file was on its way
            write()
            (dirty, quiet) = (true, 0)
            save()
        }
        let old = others[f.device]
        others[f.device] = Other(mark: mark ?? old?.mark, tag: tag ?? old?.tag, at: f.at, photos: f.photos ?? [], up: f.up ?? [])
    }

    // MARK: This device's file

    private var pictures: [(cid: String, file: String, here: Bool)] {
        host.notebook.photos.map { ($0.key, $0.value.file, host.hasPhoto($0.value.file)) }.sorted { $0.file < $1.file }
    }
    private func file() throws -> (data: Data, print: String) {
        var f = log.file()
        f.photos = pictures.filter(\.here).map(\.file)
        f.up = state.left.sorted()
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let data = try e.encode(f)
        f.at = nil
        return (try host.pack(data), String(decoding: try e.encode(f), as: UTF8.self))
    }
    /// Leaves this device's file wherever it isn't the newest.
    private func leave(website: Bool) async throws {
        guard dirty || (state.icloud && sent.folder == nil) || (website && state.web != nil && (sent.web == nil || state.door != nil)) else { return }
        let f = try file()
        if state.icloud, sent.folder != f.print {
            guard let folder = await host.folder() else { throw GroupError("iCloud Drive is turned off on this device. Turn it on in Settings, under your name, for Glassine.") }
            try await folder.write(f.data, to: "Sync/\(log.device).glassine")
            sent.folder = f.print
        }
        if website, let web = state.web {
            if let door = state.door {
                try await host.mailbox(web).put(f.data, as: "computer", of: Self.token(web.secret, door))
                state.door = nil
            }
            if sent.web != f.print {
                try await host.mailbox(web).put(f.data, as: "computer", of: Self.token(web.secret, log.device))
                sent.web = f.print
            }
        }
        dirty = state.web != nil && sent.web != f.print
    }
    private func open(_ data: Data) throws -> SharedLog.File {
        do { return try JSONDecoder().decode(SharedLog.File.self, from: host.unpack(data)) } catch { throw GroupError("What another device left can't be read. Update Glassine on every device.") }
    }

    // MARK: iCloud

    private func readFolder(all: Bool = false) async throws -> [(file: SharedLog.File, mark: String)] {
        guard let folder = await host.folder() else { throw GroupError("iCloud Drive is turned off on this device. Turn it on in Settings, under your name, for Glassine.") }
        var out: [(SharedLog.File, String)] = []
        for (name, mark) in try await folder.list("Sync").sorted(by: { $0.key < $1.key }) {
            let id = name.replacingOccurrences(of: ".glassine", with: "")
            guard name.hasSuffix(".glassine"), id.count == 32, let mark, all || (id != log.device && others[id]?.mark != mark) else { continue }
            // One that's half here is read next time.
            if let data = try? await folder.read("Sync/\(name)"), let f = try? open(data), f.device == id { out.append((f, mark)) }
        }
        return out
    }
    private func folderPhotos() async throws {
        let all = pictures
        guard let folder = await host.folder() else { return }
        let there = try await folder.list("Photos")
        for p in all.filter({ $0.here && there[$0.file] == nil }).prefix(20) { if let d = host.photo(p.file) { try await folder.write(d, to: "Photos/\(p.file)") } }
        for p in all.filter({ !$0.here }).prefix(20) {
            if case .some(.some) = there[p.file], let d = try? await folder.read("Photos/\(p.file)") { host.savePhoto(d, as: p.file); dirty = true }
        }
        // Of shots that are gone. Not at once, as a photo can arrive before its shot.
        let named = Set(all.map(\.file))
        for f in there.keys where Self.isPhoto(f) && !named.contains(f) { if await folder.age("Photos/\(f)") > 7 * 86400 { try await folder.remove("Photos/\(f)") } }
    }
    private static func isPhoto(_ f: String) -> Bool { f.count == 36 && f.hasSuffix(".jpg") }

    // MARK: The website

    static func token(_ secret: String, _ device: String) -> String { "\(secret):\(device)" }
    /// The others on the website.
    private func peers(in log: SharedLog) -> [String] { log.devices.filter { $0.key != log.device && $0.value.web == 1 && !$0.value.isGone }.keys.sorted() }

    private func collect() async throws {
        guard let web = state.web else { return }
        let box = host.mailbox(web)
        for id in peers(in: log) {
            if let got = try await box.get("computer", of: Self.token(web.secret, id), seen: others[id]?.tag ?? "") { try take(open(got.data), tag: got.tag) }
        }
        for i in state.invites {
            if i.at < .now - 86400 { state.invites.removeAll { $0 == i }; continue }
            guard let got = try await box.get("computer", of: Self.token(web.secret, i.door), seen: "") else { continue }
            try take(open(got.data))
            state.invites.removeAll { $0 == i }
            try await box.empty(Self.token(web.secret, i.door))
        }
    }
    /// Everyone's files, starting from the device that showed the code.
    private func readWeb(_ link: JoinLink) async throws -> [SharedLog.File] {
        let box = host.mailbox(link.web)
        var l = SharedLog(device: "look", name: ""), files: [SharedLog.File] = [], asked: Set<String> = [], next = [link.from]
        while !next.isEmpty {
            for id in next {
                asked.insert(id)
                guard let got = try await box.get("computer", of: Self.token(link.secret, id), seen: "") else { continue }
                let f = try open(got.data)
                files.append(f)
                do { try l.join(f) } catch { throw GroupError("Another device has a newer Glassine. Update this one first.") }
            }
            next = peers(in: l).filter { !asked.contains($0) }
        }
        return files
    }
    /// Photos aren't kept on the website: whoever took one leaves it until the others have it.
    private func webPhotos() async throws {
        guard let web = state.web else { return }
        let box = host.mailbox(web), ids = peers(in: log), all = pictures, me = Self.token(web.secret, log.device)
        var n = 3
        for p in all where !p.here {
            guard let from = ids.first(where: { others[$0]?.up.contains(p.file) == true }) else { continue }
            guard n > 0, await box.room() > 1 else { break }
            n -= 1
            if let got = try await box.get("photo-\(p.file)", of: Self.token(web.secret, from), seen: "") { host.savePhoto(got.data, as: p.file); dirty = true }
        }
        n = 3
        let lacking = { [others] (f: String) in ids.contains { others[$0].map { !$0.photos.contains(f) } ?? false } }
        for p in all where p.here && !state.left.contains(p.file) && lacking(p.file) {
            // The device that took it sends it, or the first that has it when that one is gone.
            let has = { [others, log] (id: String) in id == log.device || (ids.contains(id) && others[id]?.photos.contains(p.file) == true) }
            let by = log.items[p.cid]?.f["photo"]?.by ?? ""
            guard (has(by) ? by : ([log.device] + ids.filter(has)).min()) == log.device else { continue }
            guard n > 0, await box.room() > 1 else { dirty = true; break }
            n -= 1
            guard let d = host.photo(p.file) else { continue }
            try await box.put(d, as: "photo-\(p.file)", of: me)
            state.left.append(p.file)
            dirty = true
        }
        let named = Set(all.map(\.file)), done = state.left.filter { !named.contains($0) || !lacking($0) }.prefix(40)
        if !done.isEmpty {
            try await box.delete(done.map { "photo-\($0)" }, of: me)
            state.left.removeAll(where: done.contains)
            dirty = true
        }
    }
}
