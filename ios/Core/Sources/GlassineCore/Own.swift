import Foundation

// Cameras, lenses, film and rolls added on the phone.
//
// They get ids below zero, so they never clash with the computer's. Until a computer takes them they live in
// `synced`, and changes to them are made there directly: nothing has to be sent, so nothing piles up. When a
// computer does, `offer` turns them into ordinary changes, and `settle` swaps in the ids it answers with.

/// A film from the built-in list.
public struct Film: Identifiable, Equatable, Sendable {
    public var manufacturer: String, name: String, boxIso: Int, type: String, process: String
    public var title: String { "\(manufacturer) \(name)" }
    public var id: String { title }

    public init(manufacturer: String, name: String, boxIso: Int, type: String) {
        self.init(manufacturer: manufacturer, name: name, boxIso: boxIso, type: type, process: ["bw": "BW", "slide": "E-6"][type] ?? "C-41")
    }
    init(manufacturer: String, name: String, boxIso: Int, type: String, process: String) {
        self.manufacturer = manufacturer; self.name = name; self.boxIso = boxIso; self.type = type; self.process = process
    }

    public static let all: [Film] = FilmList.text.split(separator: "\n").compactMap { line in
        let p = line.split(separator: "|").map(String.init)
        return p.count == 5 ? Int(p[2]).map { Film(manufacturer: p[0], name: p[1], boxIso: $0, type: p[3], process: p[4]) } : nil
    }
}

public extension Notebook {
    // MARK: Without a computer

    /// Get ready to be used before any sync.
    mutating func start() {
        guard syncedAt == nil, synced.developing == nil else { return }
        (synced.parked, synced.developing, synced.labs, synced.formats) = ([], [], [], [])
    }

    /// Whether anything added here is still only on this phone.
    var hasOwn: Bool { !ownThings.isEmpty || changes.contains { [.add, .roll].contains($0.kind) } }

    /// An older computer can't take what was added here, and its copy would hide it.
    func canTake(_ lib: Library) -> Bool { lib.adds != nil || !hasOwn }

    /// An id as it is now. Something added on the phone changes its id once the computer has it, maybe while it's on screen.
    func current(_ id: Int) -> Int { aliases?[id] ?? id }

    @discardableResult
    mutating func addLens(_ name: String, maxAperture: Double?, serial: String?) -> Int {
        addOwn(["kind": .string("lenses"), "name": .string(name), "max_aperture": Value(maxAperture), "serial": Value(serial)])
    }
    @discardableResult
    mutating func addCamera(_ name: String, format: String, lensId: Int?, serial: String?, backs: Bool = false) -> Int {
        var f: [String: Value] = ["kind": .string("cameras"), "name": .string(name), "format": .string(format), "default_lens_id": Value(lensId), "log_mode": .string("frames"), "serial": Value(serial)]
        if backs { f["backs"] = .int(1) }
        return addOwn(f)
    }
    /// The film's id, adding it if it isn't in the library yet.
    mutating func film(_ f: Film) -> Int {
        if let s = library.stocks.first(where: { $0.name.lowercased() == f.title.lowercased() }) { return s.id }
        return addOwn(["kind": .string("stocks"), "manufacturer": .string(f.manufacturer), "name": .string(f.name), "box_iso": .int(f.boxIso), "film_type": .string(f.type), "process": .string(f.process)])
    }
    /// Changes the name, format, usual lens or widest aperture.
    mutating func change(_ kind: Gear, _ id: Int, _ fields: [String: Value]) {
        guard !fields.isEmpty else { return }
        add(.gear, fields.merging(["kind": .string(kind.rawValue), "gear_id": .int(id)]) { $1 })
    }

    /// Deletes a finished roll that only this phone has. Returns its photo files.
    mutating func delete(_ roll: Roll) -> [String] {
        remove([roll])
        return roll.shots.compactMap { photos.removeValue(forKey: $0.clientId)?.file }
    }

    // MARK: Changing computers

    /// Remember which computer this is. Ids from another one mean nothing here, so only what was added on the phone comes along.
    mutating func paired(with fingerprint: String) {
        if let home, home != fingerprint { leaveComputer() }
        home = fingerprint
        (sharing, uids, extrasShared) = (nil, nil, nil)
    }
    /// What's added from now on waits here for the next computer.
    mutating func unpaired(from fingerprint: String) { home = fingerprint; (synced.adds, synced.backs) = (nil, nil) }
}

/// The parts of a library that were added on the phone.
struct Own {
    var cameras: [Camera], lenses: [Lens], stocks: [Stock], barcodes: [Barcode], rolls: [Roll]
    var isEmpty: Bool { cameras.isEmpty && lenses.isEmpty && stocks.isEmpty && rolls.isEmpty }
}

extension Notebook {
    var ownRolls: [Roll] { (synced.loaded + (synced.parked ?? []) + (synced.developing ?? []) + synced.inStock).filter { $0.id < 0 } }
    var ownThings: Own {
        Own(cameras: synced.cameras.filter { $0.id < 0 }, lenses: synced.lenses.filter { $0.id < 0 }, stocks: synced.stocks.filter { $0.id < 0 },
            barcodes: synced.barcodes.filter { $0.stockId < 0 }, rolls: ownRolls)
    }
    mutating func nextId() -> Int { lastOwn = (lastOwn ?? 0) - 1; return lastOwn! }

    /// Whether a change is only about something no computer has been told of.
    func staysHere(_ c: Change) -> Bool {
        switch c.kind {
        case .add, .roll, .barcode: return synced.adds == nil
        case .purchase: return false
        case .gear:
            guard let id = c.fields["gear_id"]?.int, id < 0 else { return false }
            return synced.cameras.contains { $0.id == id } || synced.lenses.contains { $0.id == id }
        default:
            guard let id = c.fields["roll_id"]?.int, id < 0 else { return false }
            return synced.roll(id) != nil
        }
    }

    private mutating func addOwn(_ fields: [String: Value]) -> Int {
        let id = nextId()
        add(.add, fields.merging(["own_id": .int(id)]) { $1 })
        return id
    }

    mutating func purchaseOwn(_ p: [String: Value]) {
        var f = p
        for k in ["qty", "barcode", "pack", "unit_price_cents"] { f[k] = nil }
        f["price_cents"] = p["unit_price_cents"]
        f["status"] = .string("in_stock")
        for _ in 0..<(p["qty"]?.int ?? 0) { f["own_id"] = .int(nextId()); add(.roll, f) }
        if p["barcode"] != nil { add(.barcode, p.filter { ["barcode", "pack", "stock_id", "format", "exposures"].contains($0.key) }) }
    }

    // MARK: Making them

    static func addItem(_ f: [String: Value], to lib: inout Library) {
        guard let id = f["own_id"]?.int, let name = f["name"]?.string else { return }
        let sorted = { (a: String, b: String) in a.lowercased() < b.lowercased() }
        switch f["kind"]?.string {
        case "cameras":
            lib.cameras.append(Camera(id: id, name: name, format: f["format"]?.string ?? "35mm", defaultLensId: f["default_lens_id"]?.int, logMode: f["log_mode"]?.string ?? "frames", serial: f["serial"]?.string, archived: f["archived"]?.int, backs: f["backs"]?.int))
            lib.cameras.sort { sorted($0.name, $1.name) }
        case "lenses":
            lib.lenses.append(Lens(id: id, name: name, maxAperture: f["max_aperture"]?.double, serial: f["serial"]?.string, archived: f["archived"]?.int))
            lib.lenses.sort { sorted($0.name, $1.name) }
        case "stocks":
            let maker = f["manufacturer"]?.string ?? ""
            lib.stocks.append(Stock(id: id, name: "\(maker) \(name)", boxIso: f["box_iso"]?.int ?? 100, manufacturer: maker, type: f["film_type"]?.string, process: f["process"]?.string))
            lib.stocks.sort { sorted($0.name, $1.name) }
        default: return
        }
    }

    static func addRoll(_ f: [String: Value], to lib: inout Library) {
        guard let id = f["own_id"]?.int, let stockId = f["stock_id"]?.int, let status = f["status"]?.string else { return }
        let stock = lib.stocks.first { $0.id == stockId }
        var r = Roll(id: id, stockId: stockId, film: stock?.name ?? "Film", boxIso: stock?.boxIso ?? 100, format: f["format"]?.string ?? "35mm", exposures: f["exposures"]?.int, status: status, logMode: f["log_mode"]?.string ?? "frames")
        r.cameraId = f["camera_id"]?.int
        r.shotIso = f["shot_iso"]?.int
        r.loadedOn = f["loaded_on"]?.string
        r.expiresOn = f["expires_on"]?.string
        r.storage = f["storage"]?.string
        r.lab = f["lab"]?.string
        r.finishedOn = f["finished_on"]?.string
        r.sentOn = f["sent_on"]?.string
        r.returnedOn = f["returned_on"]?.string
        r.purchasedOn = f["purchased_on"]?.string
        r.priceCents = f["price_cents"]?.int
        r.devCostCents = f["dev_cost_cents"]?.int
        r.scannedOn = f["scanned_on"]?.string
        r.segments = Segment.parse(f["cameras"]?.string)
        r.back = f["back"]?.string
        if status != "in_stock" { r.frames = [] }
        place(r, in: &lib)
    }

    static func place(_ r: Roll, in lib: inout Library) {
        switch r.status {
        case "in_stock": lib.inStock.append(r)
        case "loaded" where r.cameraId != nil: lib.loaded.append(r)
        case "loaded": lib.parked = (lib.parked ?? []) + [r]
        default: lib.developing = (lib.developing ?? []) + [r]
        }
    }

    // MARK: Handing them over

    /// Puts what was added here back into a fresh copy from the computer.
    mutating func keep(_ own: Own) {
        synced.cameras += own.cameras
        synced.lenses += own.lenses
        synced.stocks += own.stocks
        synced.barcodes += own.barcodes.filter { b in !synced.barcodes.contains { $0.code == b.code } }
        for r in own.rolls { Self.place(r, in: &synced) }
    }

    /// Turns everything added here into changes to send, gear and film first.
    mutating func offer() {
        let own = ownThings
        guard !own.isEmpty || !own.barcodes.isEmpty else { return }
        // Told to the computer, so it can match the one it has even if only one side has the serial number.
        let only = { (n: Int) in Value.int(n == 1 ? 1 : 0) }
        var first: [Change] = own.lenses.map { l in
            Change(.add, ["own_id": .int(l.id), "kind": .string("lenses"), "name": .string(l.name), "max_aperture": Value(l.maxAperture), "serial": Value(l.serial), "archived": Value(l.archived),
                          "only": only(own.lenses.filter { $0.name.lowercased() == l.name.lowercased() }.count)])
        }
        first += own.cameras.map { c in
            Change(.add, ["own_id": .int(c.id), "kind": .string("cameras"), "name": .string(c.name), "format": .string(c.format), "default_lens_id": Value(c.defaultLensId), "log_mode": .string(c.logMode),
                          "serial": Value(c.serial), "archived": Value(c.archived), "backs": Value(c.backs), "only": only(own.cameras.filter { $0.name.lowercased() == c.name.lowercased() && $0.format == c.format }.count)])
        }
        first += own.stocks.map { s in
            let maker = s.manufacturer ?? "", name = s.name.hasPrefix(maker + " ") ? String(s.name.dropFirst(maker.count + 1)) : s.name
            return Change(.add, ["own_id": .int(s.id), "kind": .string("stocks"), "manufacturer": .string(maker), "name": .string(name), "box_iso": .int(s.boxIso), "film_type": Value(s.type), "process": Value(s.process)])
        }
        first += own.barcodes.map { b in Change(.barcode, ["barcode": .string(b.code), "stock_id": .int(b.stockId), "format": .string(b.format), "exposures": Value(b.exposures), "pack": .int(b.pack)]) }

        // The oldest first, as the computer numbers them in this order. Last in the queue, so a camera is
        // emptied by what's already waiting before one of these is loaded in it.
        var rolls: [Change] = []
        for r in own.rolls.sorted(by: { ($0.loadedOn ?? "9999", -$0.id) < ($1.loadedOn ?? "9999", -$1.id) }) {
            rolls.append(Change(.roll, ["own_id": .int(r.id), "stock_id": .int(r.stockId), "format": .string(r.format), "exposures": Value(r.exposures), "status": .string(r.status), "camera_id": Value(r.cameraId),
                                        "shot_iso": Value(r.shotIso), "loaded_on": Value(r.loadedOn), "expires_on": Value(r.expiresOn), "log_mode": .string(r.logMode), "storage": Value(r.storage), "lab": Value(r.lab),
                                        "finished_on": Value(r.finishedOn), "sent_on": Value(r.sentOn), "returned_on": Value(r.returnedOn), "purchased_on": Value(r.purchasedOn), "price_cents": Value(r.priceCents),
                                        "dev_cost_cents": Value(r.devCostCents), "scanned_on": Value(r.scannedOn), "cameras": Value(r.segments.map(Segment.text)), "back": Value(r.back)]))
            for f in r.shots {
                rolls.append(Change(.frame, ref(r).merging(f.fields) { $1 }))
                for e in f.exposures ?? [] { rolls.append(Change(.exposure, ref(r).merging(e.fields) { $1 }.merging(["number": .int(f.number)]) { $1 })) }
            }
        }
        synced.cameras.removeAll { $0.id < 0 }
        synced.lenses.removeAll { $0.id < 0 }
        synced.stocks.removeAll { $0.id < 0 }
        synced.barcodes.removeAll { $0.stockId < 0 }
        synced.loaded.removeAll { $0.id < 0 }
        synced.parked?.removeAll { $0.id < 0 }
        synced.developing?.removeAll { $0.id < 0 }
        synced.inStock.removeAll { $0.id < 0 }
        changes = first + changes + rolls
    }

    private static let idFields = ["camera_id", "lens_id", "default_lens_id", "stock_id", "roll_id", "gear_id"]

    func current(_ f: [String: Value]) -> [String: Value] {
        guard let aliases, !aliases.isEmpty else { return f }
        return Self.renumbered(f) { aliases[$0] ?? $0 }
    }
    private static func renumbered(_ f: [String: Value], _ new: (Int) -> Int) -> [String: Value] {
        var f = f
        for k in idFields { if let id = f[k]?.int { f[k] = .int(new(id)) } }
        if let s = Segment.parse(f["cameras"]?.string) { f["cameras"] = .string(Segment.text(s.map { Segment(cameraId: new($0.cameraId), start: $0.start) })) }
        return f
    }

    /// The changes as they're sent: something the computer has no id for yet is named after the change that adds it.
    /// Stops at the first one about something that hasn't been offered, so the order is kept.
    func addressed(_ list: [Change], limit: Int) -> [Change] {
        var adding: [Int: String] = [:]
        for c in changes { if let id = c.fields["own_id"]?.int { adding[id] = c.id } }
        var out: [Change] = []
        for var c in list.prefix(limit) {
            for k in Self.idFields {
                guard let id = c.fields[k]?.int, id < 0 else { continue }
                guard let name = adding[id] else { return out }
                c.fields[k] = .string(name)
            }
            if let s = Segment.parse(c.fields["cameras"]?.string) { c.fields["cameras"] = .string(s.map { "\(adding[$0.cameraId] ?? String($0.cameraId)):\($0.start)" }.joined(separator: ",")) }
            out.append(c)
        }
        return out
    }

    /// The computer's id for something added here. It can be one it had already.
    mutating func settle(_ own: Int, as made: Int) {
        aliases = (aliases ?? [:]).merging([own: made]) { $1 }
        if synced.cameras.contains(where: { $0.id == own }) { synced.cameras.removeAll { $0.id == made } }
        if synced.lenses.contains(where: { $0.id == own }) { synced.lenses.removeAll { $0.id == made } }
        if synced.stocks.contains(where: { $0.id == own }) { synced.stocks.removeAll { $0.id == made } }
        renumber { $0 == own ? made : $0 }
    }

    /// Ids below zero are never used twice, so one rule covers every kind of thing.
    private mutating func renumber(_ new: (Int) -> Int) {
        for i in changes.indices { changes[i].fields = Self.renumbered(changes[i].fields, new) }
        for i in synced.cameras.indices { synced.cameras[i].id = new(synced.cameras[i].id); synced.cameras[i].defaultLensId = synced.cameras[i].defaultLensId.map(new) }
        for i in synced.lenses.indices { synced.lenses[i].id = new(synced.lenses[i].id) }
        for i in synced.stocks.indices { synced.stocks[i].id = new(synced.stocks[i].id) }
        for i in synced.barcodes.indices { synced.barcodes[i].stockId = new(synced.barcodes[i].stockId) }
        eachRoll { r in
            r.id = new(r.id)
            Self.renumberGear(&r, camera: new, lens: new, stock: new)
        }
    }
    private static func renumberGear(_ r: inout Roll, camera: (Int) -> Int, lens: (Int) -> Int, stock: (Int) -> Int) {
        r.stockId = stock(r.stockId)
        r.cameraId = r.cameraId.map(camera)
        r.segments = r.segments?.map { Segment(cameraId: camera($0.cameraId), start: $0.start) }
        r.frames = r.frames?.map { f in
            var f = f
            f.lensId = f.lensId.map(lens)
            f.exposures = f.exposures?.map { var e = $0; e.lensId = e.lensId.map(lens); return e }
            return f
        }
    }
    private mutating func eachRoll(_ body: (inout Roll) -> Void) {
        for i in synced.loaded.indices { body(&synced.loaded[i]) }
        for i in synced.inStock.indices { body(&synced.inStock[i]) }
        if synced.parked != nil { for i in synced.parked!.indices { body(&synced.parked![i]) } }
        if synced.developing != nil { for i in synced.developing!.indices { body(&synced.developing![i]) } }
    }

    // MARK: Leaving a computer for another

    private mutating func leaveComputer() {
        let lib = library
        aliases = nil // they lead to the old computer's ids
        // Gear and film of the old computer that rolls added here use: copy it, so they keep it.
        var cameras: [Int: Int] = [:], lenses: [Int: Int] = [:], stocks: [Int: Int] = [:]
        func lens(_ id: Int) -> Int {
            guard id > 0, let l = lib.lens(id) else { return id }
            if let n = lenses[id] { return n }
            let n = nextId()
            lenses[id] = n
            synced.lenses.append(Lens(id: n, name: l.name, maxAperture: l.maxAperture, apertures: l.apertures, serial: l.serial, archived: l.archived))
            return n
        }
        func camera(_ id: Int) -> Int {
            guard id > 0, let c = lib.camera(id) else { return id }
            if let n = cameras[id] { return n }
            let n = nextId()
            cameras[id] = n
            synced.cameras.append(Camera(id: n, name: c.name, format: c.format, defaultLensId: c.defaultLensId.map(lens), logMode: c.logMode, serial: c.serial, archived: c.archived, backs: c.backs))
            return n
        }
        func stock(_ id: Int) -> Int {
            guard id > 0, let s = lib.stocks.first(where: { $0.id == id }) else { return id }
            if let n = stocks[id] { return n }
            let n = nextId()
            stocks[id] = n
            let known = Film.all.first { $0.title.lowercased() == s.name.lowercased() }
            let maker = known?.manufacturer ?? s.manufacturer ?? s.name.split(separator: " ").first.map(String.init) ?? s.name
            synced.stocks.append(Stock(id: n, name: s.name, boxIso: s.boxIso, manufacturer: maker, type: known?.type ?? s.type ?? "colour_neg", process: known?.process ?? s.process ?? "C-41"))
            return n
        }

        var own = ownRolls
        for i in own.indices { Self.renumberGear(&own[i], camera: camera, lens: lens, stock: stock) }
        for i in synced.cameras.indices where synced.cameras[i].id < 0 { if let l = synced.cameras[i].defaultLensId { synced.cameras[i].defaultLensId = lens(l) } }

        var left: [Change] = []
        for var c in changes {
            let about = c.fields["roll_id"]?.int ?? c.fields["gear_id"]?.int
            if let about, about > 0 {
                if c.kind == .gear { continue } // a serial number or archiving, on gear that isn't here
                c.error = "This belongs to a roll on the computer you used before"
            } else {
                if let id = c.fields["camera_id"]?.int { c.fields["camera_id"] = .int(camera(id)) }
                for k in ["lens_id", "default_lens_id"] { if let id = c.fields[k]?.int { c.fields[k] = .int(lens(id)) } }
                if let id = c.fields["stock_id"]?.int { c.fields["stock_id"] = .int(stock(id)) }
                if let s = Segment.parse(c.fields["cameras"]?.string) { c.fields["cameras"] = .string(Segment.text(s.map { Segment(cameraId: camera($0.cameraId), start: $0.start) })) }
            }
            left.append(c)
        }
        changes = left

        var fresh = Library()
        (fresh.parked, fresh.developing, fresh.labs, fresh.formats) = ([], [], synced.labs ?? [], synced.formats ?? [])
        fresh.cameras = synced.cameras.filter { $0.id < 0 }
        fresh.lenses = synced.lenses.filter { $0.id < 0 }
        fresh.stocks = synced.stocks.filter { $0.id < 0 }
        fresh.barcodes = synced.barcodes.filter { $0.stockId < 0 }
        for r in own { Self.place(r, in: &fresh) }
        synced = fresh
        syncedAt = nil
    }
}

extension Frame {
    /// Everything about the frame that's sent.
    var fields: [String: Value] {
        ["client_id": .string(clientId), "number": .int(number), "lens_id": Value(lensId), "aperture": Value(aperture), "shutter": Value(shutter), "exposure_comp": Value(exposureComp), "taken_at": Value(takenAt),
         "lat": Value(lat), "lng": Value(lng), "filter": Value(filter), "notes": Value(notes), "assumed": Value(assumed), "focus": Value(focus), "exposure_mode": Value(exposureMode)]
    }
}
