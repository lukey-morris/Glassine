import Foundation

/// One change made on the phone, kept until the computer confirms it. The computer accepts repeats safely.
public struct Change: Codable, Identifiable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case load, finish, frame, deleteFrame = "delete_frame", purchase, stock, remove, status, unload, reload, gear, exposure, deleteExposure = "delete_exposure", add, roll, barcode }
    public var id: String
    public var kind: Kind
    public var fields: [String: Value]
    /// Why the computer refused it. Refused changes stay here until the user retries or discards them.
    public var error: String?

    public init(_ kind: Kind, _ fields: [String: Value], id: String = Ids.make()) {
        self.id = id; self.kind = kind; self.fields = fields
    }

    var message: [String: Value] { fields.merging(["id": .string(id), "type": .string(kind.rawValue)]) { $1 } }
}

public enum Ids {
    public static func make() -> String { UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "") }
}

/// A reference photo. The file stays while the roll is loaded, so it can be looked at in the field.
public struct Photo: Codable, Equatable, Sendable {
    public var file: String
    public var uploaded = false
    public var error: String?
    public init(file: String) { self.file = file }
}

public struct Exposure: Equatable, Sendable {
    public var lensId: Int?
    public var aperture: Double?
    public var shutter: String?
    public init(lensId: Int? = nil, aperture: Double? = nil, shutter: String? = nil) { self.lensId = lensId; self.aperture = aperture; self.shutter = shutter }
}

/// The phone's copy of everything: the last sync, plus the changes still to be sent.
public struct Notebook: Codable, Equatable, Sendable {
    public internal(set) var synced = Library()
    public internal(set) var changes: [Change] = []
    public internal(set) var photos: [String: Photo] = [:] // by frame client id
    public internal(set) var syncedAt: Date?
    // Optional, as copies saved by earlier versions don't have them. See Own.swift.
    var lastOwn: Int?
    var aliases: [Int: Int]?
    /// The user's own filters and accessories, once they've changed the ones it starts with. See Extras.swift.
    var ownExtras: [Extra]?
    /// The names that this device's cameras, lenses, films and rolls have in a shared log. Set while devices share one. See SharedNotebook.swift.
    var uids: [Int: String]?
    var sharing: Bool?
    /// The list of filters and accessories came from the records, so what's missing from it was removed.
    var extrasShared: Bool?
    /// The fingerprint of the computer whose ids are in `synced`.
    public internal(set) var home: String?

    public init() {}

    // MARK: Reading

    /// The library with this phone's changes on top.
    public var library: Library {
        var lib = synced
        for c in changes { Self.apply(c, to: &lib) }
        if syncedAt == nil { (lib.stats, lib.low) = (Stats.all(lib), LowStock.all(lib)) } // no computer to work them out
        return lib
    }
    public var waiting: [Change] { changes.filter { $0.error == nil } }
    public var refused: [Change] { changes.filter { $0.error != nil } }
    public var waitingPhotos: [String] {
        let own = Set(ownRolls.flatMap { $0.shots.map(\.clientId) }) // the computer doesn't have these frames yet
        return photos.filter { !$0.value.uploaded && $0.value.error == nil && !own.contains($0.key) }.keys.sorted()
    }
    public var refusedPhotos: [String] { photos.filter { $0.value.error != nil }.keys.sorted() }
    public var unsent: Int { waiting.count + waitingPhotos.count }

    static func apply(_ c: Change, to lib: inout Library) {
        let f = c.fields
        switch c.kind {
        case .load:
            guard let i = lib.inStock.firstIndex(where: { $0.id == f["roll_id"]?.int }) else { return }
            var r = lib.inStock.remove(at: i)
            r.status = "loaded"
            r.cameraId = f["camera_id"]?.int
            r.shotIso = f["shot_iso"]?.int ?? r.boxIso
            r.loadedOn = f["date"]?.string
            let camera = lib.camera(r.cameraId)
            r.logMode = camera?.logMode ?? r.logMode
            r.back = camera.flatMap { lib.freeBack(in: $0, want: f["back"]?.string) }
            r.frames = []
            lib.loaded.insert(r, at: 0)
        case .finish:
            guard let i = lib.loaded.firstIndex(where: { $0.id == f["roll_id"]?.int }) else { return }
            var r = lib.loaded.remove(at: i)
            r.status = "exposed"
            r.finishedOn = f["date"]?.string
            lib.developing?.append(r)
        case .unload:
            guard let i = lib.loaded.firstIndex(where: { $0.id == f["roll_id"]?.int }) else { return }
            var r = lib.loaded.remove(at: i)
            if r.id < 0, r.segments == nil, let c = r.cameraId { r.segments = [Segment(cameraId: c, start: 1)] }
            (r.cameraId, r.back) = (nil, nil)
            r.storage = f["storage"]?.string
            if f["to"]?.string == "in_stock" {
                (r.status, r.loadedOn, r.shotIso, r.frames, r.segments) = ("in_stock", nil, nil, nil, nil)
                lib.inStock.append(r)
            } else { lib.parked?.insert(r, at: 0) }
        case .reload:
            guard let i = lib.parked?.firstIndex(where: { $0.id == f["roll_id"]?.int }), var r = lib.parked?.remove(at: i) else { return }
            r.cameraId = f["camera_id"]?.int
            r.back = lib.camera(r.cameraId).flatMap { lib.freeBack(in: $0, want: f["back"]?.string) }
            if var s = r.segments, let c = r.cameraId {
                s.removeAll { $0.start >= r.nextNumber }
                if s.last?.cameraId != c { s.append(Segment(cameraId: c, start: r.nextNumber)) }
                r.segments = s
            }
            lib.loaded.insert(r, at: 0)
        case .gear:
            let id = f["gear_id"]?.int
            if f["kind"]?.string == "cameras", let i = lib.cameras.firstIndex(where: { $0.id == id }) {
                if let v = f["archived"] { lib.cameras[i].archived = v.int }
                if let v = f["serial"] { lib.cameras[i].serial = v.string }
                if let v = f["name"]?.string { lib.cameras[i].name = v }
                if let v = f["format"]?.string { lib.cameras[i].format = v }
                if let v = f["default_lens_id"] { lib.cameras[i].defaultLensId = v.int }
                if let v = f["backs"] {
                    lib.cameras[i].backs = v.int
                    for r in lib.loaded.filter({ $0.cameraId == id }).sorted(by: { $0.used < $1.used }) { // what's in it already goes in the first back
                        let back = lib.freeBack(in: lib.cameras[i], for: r.id, want: r.back)
                        if let j = lib.loaded.firstIndex(where: { $0.id == r.id }) { lib.loaded[j].back = back }
                    }
                }
            } else if f["kind"]?.string == "lenses", let i = lib.lenses.firstIndex(where: { $0.id == id }) {
                if let v = f["archived"] { lib.lenses[i].archived = v.int }
                if let v = f["serial"] { lib.lenses[i].serial = v.string }
                if let v = f["name"]?.string { lib.lenses[i].name = v }
                if let v = f["max_aperture"] { lib.lenses[i].maxAperture = v.double }
            }
        case .stock:
            guard let i = lib.inStock.firstIndex(where: { $0.id == f["roll_id"]?.int }) else { return }
            if let v = f["storage"] { lib.inStock[i].storage = v.string }
            if let v = f["expires_on"] { lib.inStock[i].expiresOn = v.string }
        case .remove:
            lib.inStock.removeAll { $0.id == f["roll_id"]?.int }
            if let id = f["roll_id"]?.int, id < 0 { lib.developing?.removeAll { $0.id == id } }
        case .status:
            guard let i = lib.developing?.firstIndex(where: { $0.id == f["roll_id"]?.int }), let to = f["to"]?.string else { return }
            lib.developing?[i].status = to
            if let v = f["lab"] { lib.developing?[i].lab = v.string }
            if let v = f["dev_cost_cents"] { lib.developing?[i].devCostCents = v.int }
            if let l = f["lab"]?.string, l != "home" { lib.labs = [l] + (lib.labs ?? []).filter { $0 != l } }
            switch to {
            case "at_lab": lib.developing?[i].sentOn = f["date"]?.string
            case "scanned": lib.developing?[i].scannedOn = f["date"]?.string
            default: lib.developing?[i].returnedOn = f["date"]?.string
            }
        case .frame:
            guard let cid = f["client_id"]?.string else { return }
            change(f["roll_id"]?.int, in: &lib) { r in
                var shots = r.shots
                if let j = shots.firstIndex(where: { $0.clientId == cid }) {
                    shots[j].apply(f)
                } else if let n = f["number"]?.int {
                    if let j = shots.firstIndex(where: { $0.number == n }) { shots[j].apply(f) } // also logged on the computer
                    else { var new = Frame(clientId: cid, number: n); new.apply(f); shots.append(new) }
                }
                r.frames = shots.sorted { $0.number < $1.number }
            }
        case .deleteFrame:
            change(f["roll_id"]?.int, in: &lib) { $0.frames?.removeAll { $0.clientId == f["client_id"]?.string } }
        case .exposure, .deleteExposure:
            guard let cid = f["client_id"]?.string else { return }
            change(f["roll_id"]?.int, in: &lib) { r in
                guard let j = r.shots.firstIndex(where: { $0.number == f["number"]?.int }) else { return }
                var all = r.shots[j].exposures ?? []
                if c.kind == .deleteExposure { all.removeAll { $0.clientId == cid } }
                else if let k = all.firstIndex(where: { $0.clientId == cid }) { all[k].apply(f) }
                else { var new = ExtraExposure(clientId: cid); new.apply(f); all.append(new) }
                r.frames![j].exposures = all.isEmpty ? nil : all
            }
        case .add: addItem(f, to: &lib)
        case .roll: addRoll(f, to: &lib)
        case .purchase, .barcode:
            guard let code = f["barcode"]?.string, let stock = f["stock_id"]?.int, let format = f["format"]?.string else { return }
            lib.barcodes.removeAll { $0.code == code }
            lib.barcodes.append(Barcode(code: code, stockId: stock, format: format, exposures: f["exposures"]?.int, pack: f["pack"]?.int ?? 1))
        }
    }

    /// Changes a roll in a camera, one that's part-shot or a finished one.
    private static func change(_ id: Int?, in lib: inout Library, _ body: (inout Roll) -> Void) {
        if let i = lib.loaded.firstIndex(where: { $0.id == id }) { body(&lib.loaded[i]) }
        else if let i = lib.parked?.firstIndex(where: { $0.id == id }) { body(&lib.parked![i]) }
        else if let i = lib.developing?.firstIndex(where: { $0.id == id }), lib.developing![i].frames != nil { body(&lib.developing![i]) }
    }

    // MARK: Changing

    func ref(_ roll: Roll) -> [String: Value] {
        var f: [String: Value] = ["roll_id": .int(roll.id), "stock_id": .int(roll.stockId)]
        if let code = roll.code { f["roll_code"] = .string(code) }
        return f
    }
    mutating func add(_ kind: Change.Kind, _ fields: [String: Value]) {
        let c = Change(kind, current(fields))
        if staysHere(c) { Self.apply(c, to: &synced) } else { changes.append(c) }
    }

    public mutating func load(_ roll: Roll, into camera: Camera, iso: Int, at date: Date) {
        add(.load, ref(roll).merging(["camera_id": .int(camera.id), "shot_iso": .int(iso), "date": .string(LocalTime.string(date))].merging(back(in: camera)) { $1 }) { $1 })
    }
    public mutating func finish(_ roll: Roll, at date: Date) { add(.finish, ref(roll).merging(["date": .string(LocalTime.string(date))]) { $1 }) }

    /// Changes where rolls are kept or when they expire. Rolls that already match are left alone.
    public mutating func restock(_ rolls: [Roll], storage: String?, expires: String?) {
        for r in rolls {
            var f: [String: Value] = [:]
            if storage != r.storage { f["storage"] = Value(storage) }
            if expires != r.expiresOn { f["expires_on"] = Value(expires) }
            if !f.isEmpty { add(.stock, ref(r).merging(f) { $1 }) }
        }
    }

    /// Out of the camera. Unused film goes back into stock; a part-shot roll keeps its frames and waits to be loaded again.
    public mutating func unload(_ roll: Roll, unused: Bool, storage: String?) {
        add(.unload, ref(roll).merging(["to": .string(unused && roll.shots.isEmpty ? "in_stock" : "parked"), "storage": Value(storage)]) { $1 })
    }
    public mutating func reload(_ roll: Roll, into camera: Camera, at date: Date) {
        add(.reload, ref(roll).merging(["camera_id": .int(camera.id), "date": .string(LocalTime.string(date))].merging(back(in: camera)) { $1 }) { $1 })
    }
    private func back(in camera: Camera) -> [String: Value] {
        let lib = library
        return (lib.camera(current(camera.id)).flatMap { lib.freeBack(in: $0) }).map { ["back": .string($0)] } ?? [:]
    }

    public enum Gear: String, Identifiable, Sendable { case cameras, lenses; public var id: String { rawValue } }
    public mutating func setSerial(_ serial: String, _ kind: Gear, _ id: Int) { add(.gear, ["kind": .string(kind.rawValue), "gear_id": .int(id), "serial": Value(serial)]) }
    public mutating func setArchived(_ on: Bool, _ kind: Gear, _ id: Int) { add(.gear, ["kind": .string(kind.rawValue), "gear_id": .int(id), "archived": .int(on ? 1 : 0)]) }

    public mutating func remove(_ rolls: [Roll]) { for r in rolls { add(.remove, ref(r)) } }

    /// `day` is yyyy-MM-dd. A lab of "home" means developed at home.
    public mutating func sendToLab(_ roll: Roll, lab: String?, day: String) {
        add(.status, ref(roll).merging(["to": .string("at_lab"), "date": .string(day), "lab": Value(lab)]) { $1 })
    }
    public mutating func developed(_ roll: Roll, lab: String?, cents: Int?, day: String) {
        var f: [String: Value] = ["to": .string("developed"), "date": .string(day), "lab": Value(lab)]
        if let cents { f["dev_cost_cents"] = .int(cents) }
        add(.status, ref(roll).merging(f) { $1 })
    }

    /// Without a computer the roll stays here. A computer keeps it with its scans, so it leaves the phone at the next sync.
    public mutating func scanned(_ roll: Roll, day: String) { add(.status, ref(roll).merging(["to": .string("scanned"), "date": .string(day)]) { $1 }) }

    /// What the next frame starts from: the frame before it, or the camera's usual lens.
    /// The lens is on the camera, so a shot since then on another film back decides it.
    public static func carried(_ roll: Roll, in lib: Library) -> Exposure {
        let camera = lib.camera(roll.cameraId), last = roll.shots.last
        let other = camera?.takesBacks == true ? lib.rolls(in: camera!).filter { $0.id != roll.id && !$0.shots.isEmpty }.max { $0.used < $1.used } : nil
        let usual = lib.lens(camera?.defaultLensId)
        var out = last.map { Exposure(lensId: $0.lensId, aperture: $0.aperture, shutter: $0.shutter) } ?? Exposure(lensId: usual?.isArchived == true ? nil : usual?.id)
        if let other, last == nil || other.used > roll.used, let lens = other.shots.last?.lensId { out.lensId = lens }
        return out
    }

    /// One tap, one frame. `set` holds what the user chose for this shot; the rest is carried over and marked as assumed.
    @discardableResult
    public mutating func quickShot(rollId: Int, set: [String: Value] = [:], at date: Date, lat: Double? = nil, lng: Double? = nil) -> Frame? {
        let lib = library, rollId = current(rollId)
        guard let roll = lib.loaded.first(where: { $0.id == rollId }) else { return nil }
        return log(roll, in: lib, set: set, takenAt: LocalTime.string(date), lat: lat, lng: lng)
    }

    /// A shot logged from a widget or by Siri. True once it's here, so the same one twice is still one frame.
    public mutating func take(_ s: WaitingShot) -> Bool {
        let lib = library
        if changes.contains(where: { $0.fields["client_id"]?.string == s.id }) { return true }
        guard let roll = lib.roll(current(s.rollId)), let shots = roll.frames else { return false }
        if !shots.contains(where: { $0.clientId == s.id }) { log(roll, in: lib, set: [:], takenAt: s.takenAt, id: s.id) }
        return true
    }

    @discardableResult
    private mutating func log(_ roll: Roll, in lib: Library, set: [String: Value], takenAt: String, lat: Double? = nil, lng: Double? = nil, id: String = Ids.make()) -> Frame {
        let c = Self.carried(roll, in: lib)
        var f: [String: Value] = ["lens_id": Value(c.lensId), "aperture": Value(c.aperture), "shutter": Value(c.shutter)]
        let assumed = ["lens_id", "aperture", "shutter"].filter { set[$0] == nil && f[$0] != .null }
        if let on = extrasOn(roll, in: lib) { f["filter"] = .string(on) } // put on by the user, so it isn't a guess
        f.merge(set) { $1 }
        f["assumed"] = Value(assumed.joined(separator: ","))
        f["number"] = .int(roll.nextNumber)
        f["taken_at"] = .string(takenAt)
        if let lat, let lng { f["lat"] = .double(lat); f["lng"] = .double(lng) }
        f["client_id"] = .string(id)
        add(.frame, ref(roll).merging(f) { $1 })
        var frame = Frame(clientId: id, number: roll.nextNumber)
        frame.apply(f)
        return frame
    }

    /// Changes only `fields`. Setting a carried-over value confirms it.
    public mutating func edit(_ frame: Frame, in roll: Roll, _ fields: [String: Value]) {
        guard !fields.isEmpty else { return }
        var f = fields
        if f["assumed"] == nil, let a = frame.assumed {
            let left = a.split(separator: ",").map(String.init).filter { f[$0] == nil }.joined(separator: ",")
            if left != a { f["assumed"] = Value(left) }
        }
        f["client_id"] = .string(frame.clientId)
        f["number"] = f["number"] ?? .int(frame.number)
        add(.frame, ref(roll).merging(f) { $1 })
    }

    /// Returns the photo file to delete, if there was one.
    public mutating func delete(_ frame: Frame, in roll: Roll) -> String? {
        add(.deleteFrame, ref(roll).merging(["client_id": .string(frame.clientId), "frame_id": Value(frame.serverId)]) { $1 })
        return photos.removeValue(forKey: frame.clientId)?.file
    }

    /// Adds an exposure to a frame that has one already, or changes it.
    public mutating func save(_ e: ExtraExposure, of frame: Frame, in roll: Roll, at date: Date? = nil) {
        var f = ref(roll).merging(e.fields) { $1 }
        f["number"] = .int(frame.number)
        if let date { f["taken_at"] = .string(LocalTime.string(date)) }
        add(.exposure, f)
    }
    public mutating func delete(_ e: ExtraExposure, of frame: Frame, in roll: Roll) {
        add(.deleteExposure, ref(roll).merging(["client_id": .string(e.clientId), "number": .int(frame.number)]) { $1 })
    }

    /// With `own`, the rolls can be used at once. An older computer has to give them their ids first.
    public mutating func purchase(_ box: Barcode?, stockId: Int, format: String, exposures: Int?, boxes: Int, pack: Int, expires: String?, storage: String? = nil, cents: Int? = nil, own: Bool = false, at date: Date) {
        var f: [String: Value] = ["stock_id": .int(stockId), "format": .string(format), "exposures": Value(exposures), "qty": .int(boxes * pack),
                                  "purchased_on": .string(String(LocalTime.string(date).prefix(10))), "expires_on": Value(expires)]
        if let box { f["barcode"] = .string(box.code); f["pack"] = .int(pack) }
        if let storage { f["storage"] = .string(storage) }
        if let cents { f["unit_price_cents"] = .int(cents) }
        if own { purchaseOwn(f) } else { add(.purchase, f) }
    }

    /// Returns the replaced photo file, if there was one.
    public mutating func setPhoto(_ file: String, for clientId: String) -> String? {
        let old = photos[clientId]?.file
        photos[clientId] = Photo(file: file)
        return old
    }

    // MARK: Syncing

    /// The next changes to send, oldest first. Several rounds may be needed.
    public func outgoing(limit: Int = 200) -> [Change] { addressed(waiting, limit: limit) }

    public mutating func received(_ results: [PushResult]) {
        for r in results {
            guard let i = changes.firstIndex(where: { $0.id == r.id }) else { continue }
            let adds = [.add, .roll].contains(changes[i].kind)
            guard r.ok, !adds || r.made != nil else { changes[i].error = r.error ?? "Your computer didn't accept this"; continue }
            let sent = changes.remove(at: i)
            Self.apply(sent, to: &synced) // so nothing disappears before the fresh copy arrives
            if adds, let own = sent.fields["own_id"]?.int, let made = r.made { settle(own, as: made) }
            // The computer already knew this frame under another id: follow it in what's left to send.
            if let old = sent.fields["client_id"]?.string, let new = r.clientId, new != old {
                for j in changes.indices where changes[j].fields["client_id"] == .string(old) { changes[j].fields["client_id"] = .string(new) }
                for k in synced.loaded.indices { for m in synced.loaded[k].shots.indices where synced.loaded[k].frames![m].clientId == old { synced.loaded[k].frames![m].clientId = new } }
                if let p = photos.removeValue(forKey: old) { photos[new] = p }
            }
        }
    }
    public mutating func uploaded(_ clientId: String, file: String) {
        guard photos[clientId]?.file == file else { return } // replaced while it was being sent
        photos[clientId]?.uploaded = true
    }
    public mutating func refusedPhoto(_ clientId: String, _ error: String) { photos[clientId]?.error = error }

    /// A fresh copy from the computer. Returns the files of sent photos whose rolls are finished.
    public mutating func refresh(_ lib: Library, at date: Date) -> [String] {
        let own = ownThings
        // Desktop 1.3.0 and earlier don't send the frames of finished rolls, so keep the ones that are here.
        let frames = Dictionary((synced.loaded + (synced.parked ?? []) + (synced.developing ?? [])).compactMap { r in r.frames.map { (r.id, $0) } }) { a, _ in a }
        synced = lib
        if synced.developing != nil { for i in synced.developing!.indices where synced.developing![i].frames == nil { synced.developing![i].frames = frames[synced.developing![i].id] } }
        syncedAt = date
        keep(own)
        if lib.adds != nil { offer() }
        let now = library
        let shown = Set((now.loaded + (now.parked ?? []) + (now.developing ?? [])).flatMap { $0.shots.map(\.clientId) })
        let old = photos.filter { $0.value.uploaded && !shown.contains($0.key) }
        for k in old.keys { photos[k] = nil }
        return old.values.map(\.file).sorted()
    }

    mutating func forgetRelay() { synced.relay = nil }

    public mutating func retry() {
        for i in changes.indices { changes[i].error = nil }
        for k in photos.keys { photos[k]?.error = nil }
    }
    /// Drops refused changes for good. Returns the photo files to delete.
    public mutating func discardRefused() -> [String] {
        changes.removeAll { $0.error != nil }
        let bad = photos.filter { $0.value.error != nil }
        for k in bad.keys { photos[k] = nil }
        return bad.values.map(\.file).sorted()
    }
}
