import Foundation

// The log that devices share. How it works: docs/sync.md. The same is in server/src/sync/log.js and in the Android
// app's SharedLog.kt, so change them together. scripts/sync-cases.json checks that they agree.

public typealias Fields = [String: Value]

/// Something in the log, as it's shown.
public struct Item: Codable, Equatable, Sendable {
    public var t: String, f: Fields
    public init(_ t: String, _ f: Fields) { self.t = t; self.f = f }
}

public struct SharedLog: Sendable {
    public static let version = 1
    public struct Device: Codable, Equatable, Sendable {
        public var name: String?, added: Int?, left: Int?
        /// 1 when it reads and writes the website.
        public var web: Int?
        /// A computer's certificate, which a phone paired with it knows it by.
        public var pair: String?
        public init(name: String?, added: Int?, left: Int? = nil, web: Int? = nil, pair: String? = nil) { self.name = name; self.added = added; self.left = left; self.web = web; self.pair = pair }
        var at: Int { max(added ?? 0, left ?? 0) }
        public var isGone: Bool { (left ?? 0) >= (added ?? 0) }
    }
    public struct NewerVersion: Error {}

    struct Stamp: Equatable, Sendable {
        var value: Value, time: Int, by: String
        func isNewer(than b: Stamp) -> Bool { time != b.time ? time > b.time : before(b.by, by) }
    }
    struct Record: Equatable, Sendable { var t: String, f: [String: Stamp] = [:] }

    public let device: String
    public var name: String
    public internal(set) var devices: [String: Device] = [:]
    var items: [String: Record] = [:]
    var clock = 0

    public init(device: String, name: String) { self.device = device; self.name = name }

    /// The order JavaScript and Kotlin sort text in.
    static func before(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }
    static func lower(_ v: Value?) -> String { (v?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    // MARK: Files

    public struct File: Codable, Equatable, Sendable {
        /// The fields set at one moment: [time, device, {field: value}].
        public struct Group: Codable, Equatable, Sendable {
            var time: Int, by: String, fields: Fields
            init(time: Int, by: String, fields: Fields) { self.time = time; self.by = by; self.fields = fields }
            public init(from decoder: Decoder) throws {
                var c = try decoder.unkeyedContainer()
                time = try c.decode(Int.self); by = try c.decode(String.self); fields = try c.decode(Fields.self)
            }
            public func encode(to encoder: Encoder) throws {
                var c = encoder.unkeyedContainer()
                try c.encode(time); try c.encode(by); try c.encode(fields)
            }
        }
        public struct Entry: Codable, Equatable, Sendable { var t: String, s: [Group] }
        public var v: Int, device: String, name: String?, at: Int?, devices: [String: Device]?, items: [String: Entry]
        /// Reference photos this device holds, and those it left on the website.
        public var photos: [String]?, up: [String]?
    }

    public func file(at: Date = .now) -> File {
        let out = items.mapValues { r in
            var groups: [File.Group] = [], place: [String: Int] = [:]
            for k in r.f.keys.sorted(by: Self.before) {
                let s = r.f[k]!, key = "\(s.time) \(s.by)"
                if let i = place[key] { groups[i].fields[k] = s.value } else { place[key] = groups.count; groups.append(.init(time: s.time, by: s.by, fields: [k: s.value])) }
            }
            return File.Entry(t: r.t, s: groups)
        }
        return File(v: Self.version, device: device, name: name, at: Int(at.timeIntervalSince1970 * 1000), devices: devices, items: out)
    }

    /// Takes in another device's file, or this one's own. True when something was new.
    @discardableResult
    public mutating func join(_ file: File) throws -> Bool {
        guard file.v <= Self.version else { throw NewerVersion() }
        var changed = false
        for (uid, e) in file.items {
            if items[uid] == nil { items[uid] = Record(t: e.t); changed = true }
            for g in e.s {
                clock = max(clock, g.time)
                for (k, v) in g.fields {
                    let now = Stamp(value: v, time: g.time, by: g.by)
                    if let old = items[uid]!.f[k], !now.isNewer(than: old) { continue }
                    items[uid]!.f[k] = now
                    changed = true
                }
            }
        }
        for (id, d) in file.devices ?? [:] where devices[id].map({ d.at > $0.at }) ?? true { devices[id] = d; changed = true }
        return changed
    }

    /// Two copies of this device's log as one.
    func adding(_ other: SharedLog) -> SharedLog {
        var l = self
        _ = try? l.join(other.file())
        return l
    }

    // MARK: Changes made here

    mutating func set(_ uid: String, _ t: String, _ f: Fields, at time: Int) {
        if items[uid] == nil { items[uid] = Record(t: t) }
        for (k, v) in f { items[uid]!.f[k] = Stamp(value: v, time: time, by: device) }
    }

    /// Stamps what differs between this device's library and the records. `gone` are uids this device had, and deleted.
    @discardableResult
    public mutating func note(_ local: [String: Item], gone: [String] = [], at date: Date = .now) -> Bool {
        let view = view()
        var todo: [(String, String, Fields)] = []
        for (uid, i) in local where view.into[uid] == nil {
            let known = view.items[uid]?.f
            var out = i.f.filter { !($0.value == known?[$0.key] ?? .null) }
            // The library is brought in line after every join, so something deleted that's here has been put back.
            if known == nil, let x = items[uid]?.f["_x"], x.value != .int(0), x.value != .null { out["_x"] = .int(0) }
            out.merge(view.settled[uid] ?? [:]) { mine, _ in mine }
            if known == nil || !out.isEmpty { todo.append((uid, i.t, out)) }
        }
        let lost = Set(gone)
        for (uid, f) in view.settled where local[uid] == nil && !lost.contains(uid) { todo.append((uid, items[uid]!.t, f)) }
        for uid in gone {
            guard let i = view.items[uid] else { continue }
            // It went with its roll, and comes back with it.
            if ["frame", "exposure"].contains(i.t), let parent = (i.f["roll"] ?? i.f["frame"])?.string, lost.contains(parent) { continue }
            todo.append((uid, i.t, ["_x": .int(1)]))
        }
        for (uid, to) in view.into where items[uid]!.f["_in"]?.value != .string(to) { todo.append((uid, items[uid]!.t, ["_in": .string(to)])) }
        guard !todo.isEmpty else { return false }
        clock = max(Int(date.timeIntervalSince1970 * 1000), clock + 1)
        for (uid, t, f) in todo { set(uid, t, f, at: clock) }
        return true
    }

    // MARK: What's shown

    public struct View: Equatable, Sendable {
        public var items: [String: Item] = [:]
        /// Uids that became another one.
        public var into: [String: String] = [:]
        /// What was changed to settle disagreements, which `note` writes down.
        public var settled: [String: Fields] = [:]

        func end(_ uid: String) -> String { var u = uid; while let n = into[u] { u = n }; return u }
        mutating func settle(_ uid: String, _ f: Fields) {
            for (k, v) in f { items[uid]!.f[k] = v == .null ? nil : v }
            settled[uid, default: [:]].merge(f) { $1 }
        }
    }

    private static let refs: Set = ["roll", "frame", "camera", "lens", "default_lens", "stock"]
    private static func segments(_ text: String?) -> [(uid: String, start: Substring)] {
        (text ?? "").split(separator: ",").compactMap { s in s.lastIndex(of: ":").map { (String(s[..<$0]), s[$0...]) } }
    }

    public func view() -> View {
        let uids = items.keys.sorted(by: Self.before)
        var v = View()
        v.into = twins(uids)

        // The newest thing about each item, leaving out its deletion.
        var last: [String: Int] = [:]
        for (uid, r) in items { for (k, s) in r.f where !k.hasPrefix("_") { last[uid] = max(last[uid] ?? 0, s.time) } }
        for (uid, r) in items where r.t == "exposure" { if let p = r.f["frame"]?.value.string { last[p] = max(last[p] ?? 0, last[uid] ?? 0) } }
        for (uid, r) in items where r.t == "frame" { if let p = r.f["roll"]?.value.string { last[p] = max(last[p] ?? 0, last[uid] ?? 0) } }
        let dead = Set(items.filter { uid, r in r.f["_x"].map { $0.value != .int(0) && $0.value != .null && $0.time >= last[uid] ?? 0 } ?? false }.keys)

        let shown = { (k: String, s: Stamp) -> Value in
            guard let t = s.value.string else { return s.value }
            if Self.refs.contains(k) { return .string(v.end(t)) }
            if k == "segments" { return .string(Self.segments(t).map { v.end($0.uid) + $0.start }.joined(separator: ",")) }
            return s.value
        }
        var out: [String: Item] = [:]
        for (uid, r) in items where v.into[uid] == nil {
            var f: Fields = [:]
            for (k, s) in r.f where !k.hasPrefix("_") && s.value != .null { f[k] = shown(k, s) }
            out[uid] = Item(r.t, f)
        }
        for uid in uids { // what only the other one knew
            guard let to = v.into[uid], out[v.end(to)] != nil else { continue }
            for (k, s) in items[uid]!.f where !k.hasPrefix("_") && s.value != .null && out[v.end(to)]!.f[k] == nil { out[v.end(to)]!.f[k] = shown(k, s) }
        }

        // Deleted things go, with what was in them. Gear and film stay while something uses them.
        for (t, parent) in [("roll", nil), ("frame", "roll"), ("exposure", "frame")] as [(String, String?)] {
            out = out.filter { uid, i in i.t != t || !(dead.contains(uid) || (parent != nil && i.f[parent!]?.string.flatMap { out[$0] } == nil)) }
        }
        var used: Set<String> = []
        func uses(_ i: Item) {
            for k in ["camera", "lens", "stock", "default_lens"] { if let u = i.f[k]?.string { used.insert(u) } }
            for s in Self.segments(i.f["segments"]?.string) { used.insert(s.uid) }
        }
        let shots: Set = ["roll", "frame", "exposure"], users: Set = ["roll", "frame", "exposure", "camera", "barcode"]
        for i in out.values where shots.contains(i.t) { uses(i) }
        for t in ["camera", "barcode", ""] { // a camera can use a lens
            out = out.filter { uid, i in !((t.isEmpty ? !users.contains(i.t) : i.t == t) && dead.contains(uid) && !used.contains(uid)) }
            for i in out.values where i.t == t { uses(i) }
        }
        let need = ["roll": ["stock", "status", "format"], "frame": ["number"], "barcode": ["stock"], "camera": ["name"], "lens": ["name"], "stock": ["name"]]
        for uid in uids { // half an item can't be shown yet
            guard let i = out[uid] else { continue }
            if (need[i.t] ?? []).contains(where: { i.f[$0] == nil }) || (i.f["stock"]?.string).map({ out[$0] == nil }) == true { out[uid] = nil; continue }
            for k in ["camera", "lens", "default_lens"] { if let u = i.f[k]?.string, out[u] == nil { out[uid]!.f[k] = nil } }
        }
        v.items = out

        settleCameras(&v)
        var codes: Set<String> = []
        for uid in uids { if let i = v.items[uid], i.t == "roll", let c = i.f["code"]?.string, !codes.insert(c).inserted { v.settle(uid, ["code": .null]) } }
        settleNumbers(&v)
        return v
    }

    /// Cameras and lenses that are the same one, added on two devices.
    private func twins(_ uids: [String]) -> [String: String] {
        struct One { var uid: String, by: String, serial: String }
        struct Kept { var uid: String, serial: String, all: [One] }
        struct Key: Hashable { var t: String, name: String, format: String? }
        var into: [String: String] = [:], groups: [Key: [One]] = [:]
        for uid in uids {
            let r = items[uid]!
            if let to = r.f["_in"]?.value.string {
                if items[to] != nil, Self.before(to, uid) { into[uid] = to }
                continue
            }
            if let x = r.f["_x"], x.value != .int(0), x.value != .null { continue }
            guard r.t == "camera" || r.t == "lens", let name = r.f["name"] else { continue }
            var first: Stamp?
            for (k, s) in r.f where !k.hasPrefix("_") { if first.map({ $0.isNewer(than: s) }) ?? true { first = s } }
            groups[Key(t: r.t, name: Self.lower(name.value), format: r.t == "camera" ? r.f["format"]?.value.string : nil), default: []].append(One(uid: uid, by: first!.by, serial: Self.lower(r.f["serial"]?.value)))
        }
        for g in groups.values {
            let sole = { (a: One) in g.filter { $0.by == a.by }.count == 1 }
            var kept: [Kept] = []
            for a in g {
                let i = kept.firstIndex { k in
                    k.all.allSatisfy { $0.by != a.by } && (k.serial == a.serial || ((k.serial.isEmpty || a.serial.isEmpty) && k.all.allSatisfy(sole) && sole(a)))
                }
                if let i {
                    into[a.uid] = kept[i].uid
                    if kept[i].serial.isEmpty { kept[i].serial = a.serial }
                    kept[i].all.append(a)
                } else { kept.append(Kept(uid: a.uid, serial: a.serial, all: [a])) }
            }
        }
        return into
    }

    private func settleCameras(_ v: inout View) {
        var inside: [String: [String]] = [:]
        for (uid, i) in v.items where i.t == "roll" && i.f["status"]?.string == "loaded" { if let c = i.f["camera"]?.string { inside[c, default: []].append(uid) } }
        for (camera, rolls) in inside where rolls.count > 1 {
            // The one put in last is last.
            let order = rolls.sorted { a, b in
                let x = items[a]!.f["camera"]!, y = items[b]!.f["camera"]!
                return x.isNewer(than: y) ? false : y.isNewer(than: x) ? true : Self.before(a, b)
            }
            let backs = v.items[camera]!.f["backs"] ?? .null
            if backs == .null || backs == .int(0) {
                for uid in order.dropLast() { v.settle(uid, ["segments": v.items[uid]!.f["segments"] ?? .string("\(camera):1"), "camera": .null, "back": .null]) }
            } else {
                var used = Set(order.compactMap { v.items[$0]!.f["back"]?.string }), seen: Set<String> = []
                for uid in order {
                    if let b = v.items[uid]!.f["back"]?.string, seen.contains(b) {
                        v.settle(uid, ["back": Value("ABCDEFGHIJKLMNOPQRSTUVWXYZ".map(String.init).first { !used.contains($0) })])
                    }
                    if let b = v.items[uid]!.f["back"]?.string { seen.insert(b); used.insert(b) }
                }
            }
        }
    }

    private func settleNumbers(_ v: inout View) {
        struct Shot { var uid: String, n: Int, at: String }
        var rolls: [String: [Shot]] = [:]
        for (uid, i) in v.items where i.t == "frame" {
            rolls[i.f["roll"]!.string!, default: []].append(Shot(uid: uid, n: i.f["number"]?.int ?? 0, at: (i.f["taken_at"]?.string ?? "").replacingOccurrences(of: " ", with: "T")))
        }
        for (roll, shots) in rolls {
            let all = shots.sorted { a, b in a.n != b.n ? a.n < b.n : a.at != b.at ? Self.before(a.at, b.at) : Self.before(a.uid, b.uid) }
            var i = 0
            while i < all.count {
                // A run is every frame that ends up beside a number used twice.
                var end = i + 1, next = all[i].n + 1
                while end < all.count, all[end].n < next { end += 1; next += 1 }
                if end > i + 1 {
                    let n = all[i].n
                    var run = Array(all[i..<end])
                    if run.allSatisfy({ !$0.at.isEmpty }) { run.sort { a, b in a.at != b.at ? Self.before(a.at, b.at) : a.n != b.n ? a.n < b.n : Self.before(a.uid, b.uid) } }
                    for (j, s) in run.enumerated() where s.n != n + j { v.settle(s.uid, ["number": .int(n + j)]) }
                    // For the user to look at. Cleared once they have.
                    v.settle(roll, ["check": .string((n..<n + run.count).map(String.init).joined(separator: ","))])
                }
                i = end
            }
        }
    }
}
