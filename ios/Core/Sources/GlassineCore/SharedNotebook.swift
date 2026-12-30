import Foundation

// The notebook as part of a log that several devices share (docs/sync.md). A notebook that shares is one without
// a computer: everything in it has an id of its own, below zero, and changes are made in `synced` directly.

public extension Notebook {
    var isSharing: Bool { sharing == true }

    /// Starts sharing with what's here. A notebook that belongs to a computer has to go through `leaveForSharing` first.
    mutating func startSharing() { start(); sharing = true; if uids == nil { uids = [:] } }
    /// Everything stays here, for this device alone. The names stay too, so nothing ends up twice when it's turned on again.
    mutating func stopSharing() { sharing = nil }

    /// The computer shares its log now, so this phone takes everything from there. Only once the computer has all that was logged here.
    mutating func leaveForSharing() -> Bool {
        guard changes.isEmpty, waitingPhotos.isEmpty, !hasOwn else { return false }
        (synced, syncedAt, aliases, home) = (Library(), nil, nil, nil)
        uids = nil
        startSharing()
        return true
    }

    /// The records' newest values against what's here. True when there was something to write down.
    mutating func note(in log: inout SharedLog, at date: Date = .now, onlyNew: Bool = false) -> Bool {
        let view = log.view()
        if uids == nil { uids = [:] }
        var local = records(known: view)
        if onlyNew { local = local.filter { view.items[$0.key] == nil }; return log.note(local, at: date) }
        let mine: Set = ["camera", "lens", "roll", "frame", "exposure"]
        // Only what this notebook has had: one that starts empty hasn't deleted anything.
        let had = Set(uids!.values)
        let gone = view.items.filter { uid, i in
            guard local[uid] == nil, mine.contains(i.t) else { return i.t == "extra" && local[uid] == nil && extrasShared == true }
            let frame = i.t == "exposure" ? view.items[i.f["frame"]?.string ?? ""] : i
            return had.contains(frame?.f["roll"]?.string ?? uid)
        }.map(\.key)
        return log.note(local, gone: gone, at: date)
    }

    /// Makes the notebook match the records. Call `note` after it, to write down what was settled. Returns the photo files that are no longer needed.
    mutating func write(_ log: SharedLog) -> [String] {
        let view = log.view()
        var ids: [String: Int] = [:], names = uids ?? [:]
        // The same camera added on two devices: its id follows the one that stays.
        for (id, uid) in names.sorted(by: { $0.key > $1.key }) where view.into[uid] == nil { ids[uid] = id }
        for (id, uid) in names.sorted(by: { $0.key > $1.key }) {
            guard view.into[uid] != nil else { continue }
            let to = view.end(uid)
            if let kept = ids[to] { aliases = (aliases ?? [:]).merging([id: kept]) { $1 }; names[id] = nil } else { ids[to] = id; names[id] = to }
        }
        func id(_ uid: String) -> Int {
            if let id = ids[uid] { return id }
            let id = nextId()
            ids[uid] = id
            names[id] = uid
            return id
        }
        func ref(_ v: Value?) -> Int? { v?.string.map(id) }

        var lib = Library(), rolls: [String: Roll] = [:], frames: [String: [Frame]] = [:], extra: [String: [(String, ExtraExposure)]] = [:], list: [(Int, Extra)] = []
        var pictures: [String: String] = [:]
        (lib.parked, lib.developing, lib.formats) = ([], [], [])
        let items = view.items.sorted { SharedLog.before($0.key, $1.key) }
        for (uid, i) in items where i.t == "stock" {
            let maker = i.f["manufacturer"]?.string ?? ""
            lib.stocks.append(Stock(id: id(uid), name: "\(maker) \(i.f["name"]?.string ?? "")".trimmingCharacters(in: .whitespaces), boxIso: i.f["box_iso"]?.int ?? 100, manufacturer: maker, type: i.f["type"]?.string, process: i.f["process"]?.string))
        }
        for (uid, i) in items {
            let f = i.f
            switch i.t {
            case "camera":
                lib.cameras.append(Camera(id: id(uid), name: f["name"]!.string ?? "", format: f["format"]?.string ?? "35mm", defaultLensId: ref(f["default_lens"]), logMode: f["log_mode"]?.string ?? "frames", serial: f["serial"]?.string, archived: f["archived"]?.int, backs: f["backs"]?.int))
            case "lens":
                lib.lenses.append(Lens(id: id(uid), name: f["name"]!.string ?? "", maxAperture: f["max_aperture"]?.double, apertures: f["apertures"]?.string, serial: f["serial"]?.string, archived: f["archived"]?.int))
            case "format": lib.formats!.append(FilmFormat(name: f["name"]?.string ?? "", exposures: f["exposures"]?.int))
            case "barcode": lib.barcodes.append(Barcode(code: f["code"]?.string ?? "", stockId: id(f["stock"]!.string!), format: f["format"]?.string ?? "35mm", exposures: f["exposures"]?.int, pack: f["pack"]?.int ?? 1))
            case "extra":
                list.append((f["order"]?.int ?? 0, Extra(f["name"]?.string ?? "", accessory: f["accessory"]?.int == 1, once: f["once"]?.int == 1, power: f["power"]?.string)))
            case "roll":
                let stock = lib.stocks.first { $0.id == id(f["stock"]!.string!) }
                var r = Roll(id: id(uid), stockId: id(f["stock"]!.string!), film: stock?.name ?? "Film", boxIso: stock?.boxIso ?? 100, format: f["format"]?.string ?? "35mm", exposures: f["exposures"]?.int, status: f["status"]?.string ?? "in_stock", logMode: f["log_mode"]?.string ?? "frames")
                (r.code, r.cameraId, r.shotIso, r.loadedOn, r.expiresOn) = (f["code"]?.string, ref(f["camera"]), f["shot_iso"]?.int, f["loaded_on"]?.string, f["expires_on"]?.string)
                (r.storage, r.lab, r.finishedOn, r.sentOn, r.returnedOn) = (f["storage"]?.string, f["lab"]?.string, f["finished_on"]?.string, f["sent_on"]?.string, f["returned_on"]?.string)
                (r.purchasedOn, r.priceCents, r.devCostCents, r.scannedOn) = (f["purchased_on"]?.string, f["price_cents"]?.int, f["dev_cost_cents"]?.int, f["scanned_on"]?.string)
                (r.back, r.check) = (f["back"]?.string, f["check"]?.string)
                if let s = f["segments"]?.string {
                    r.segments = s.split(separator: ",").compactMap { p in p.lastIndex(of: ":").flatMap { c in Int(p[p.index(after: c)...]).map { Segment(cameraId: id(String(p[..<c])), start: $0) } } }
                }
                rolls[uid] = r
            case "frame":
                var x = Frame(clientId: uid, number: f["number"]?.int ?? 0)
                x.apply(f)
                (x.lensId, x.location, x.placePoint) = (ref(f["lens"]), f["location"]?.string, f["place_point"]?.int)
                if let p = f["photo"]?.string { pictures[uid] = p; x.hasPhoto = true }
                frames[f["roll"]!.string!, default: []].append(x)
            case "exposure":
                var e = ExtraExposure(clientId: uid)
                e.apply(f)
                e.lensId = ref(f["lens"])
                extra[f["frame"]!.string!, default: []].append((f["taken_at"]?.string ?? "", e))
            default: break // from a newer version. The records keep it
            }
        }
        for (uid, var r) in rolls {
            if r.status != "in_stock" {
                r.frames = (frames[uid] ?? []).map { x in
                    var x = x
                    if let all = extra[x.clientId] { x.exposures = all.sorted { $0.0 != $1.0 ? $0.0 < $1.0 : $0.1.clientId < $1.1.clientId }.map(\.1) }
                    return x
                }.sorted { $0.number < $1.number }
            }
            Self.place(r, in: &lib)
        }
        // In the order the computer sends them.
        let name = { (a: String, b: String) in a.lowercased() < b.lowercased() }
        let id = { (a: Roll, b: Roll) in SharedLog.before(names[a.id] ?? "", names[b.id] ?? "") }
        let latest = { (a: Roll, b: Roll) in a.loadedOn != b.loadedOn ? a.loadedOn ?? "" > b.loadedOn ?? "" : id(a, b) }
        lib.cameras.sort { name($0.name, $1.name) }
        lib.lenses.sort { name($0.name, $1.name) }
        lib.stocks.sort { name($0.name, $1.name) }
        lib.loaded.sort(by: latest)
        lib.parked!.sort(by: latest)
        lib.inStock.sort { a, b in a.expiresOn != b.expiresOn ? a.expiresOn ?? "9999" < b.expiresOn ?? "9999" : id(a, b) }
        let waited = { (r: Roll) in r.returnedOn ?? r.sentOn ?? r.finishedOn ?? "" }
        lib.developing!.sort { a, b in waited(a) != waited(b) ? waited(a) < waited(b) : id(a, b) }
        // Those used last come first, then any this device knew already.
        var labs: [String] = []
        for l in lib.developing!.sorted(by: { $0.sentOn ?? $0.returnedOn ?? "" > $1.sentOn ?? $1.returnedOn ?? "" }).compactMap(\.lab) + (synced.labs ?? []) where l != "home" && !l.isEmpty && !labs.contains(l) { labs.append(l) }
        lib.labs = Array(labs.prefix(10))
        if !list.isEmpty { extrasShared = true; ownExtras = list.enumerated().sorted { ($0.element.0, $0.offset) < ($1.element.0, $1.offset) }.map(\.element.1) }

        var unused: [String] = []
        for (cid, p) in photos where pictures[cid] != p.file { unused.append(p.file); photos[cid] = nil }
        for (cid, file) in pictures where photos[cid] == nil { photos[cid] = Photo(file: file) }
        synced = lib
        uids = names
        return unused.sorted()
    }

    /// The user has looked at the frames that were renumbered.
    mutating func checked(_ roll: Roll) {
        for list in [\Library.loaded, \Library.inStock] { if let i = synced[keyPath: list].firstIndex(where: { $0.id == roll.id }) { synced[keyPath: list][i].check = nil } }
        if let i = synced.parked?.firstIndex(where: { $0.id == roll.id }) { synced.parked![i].check = nil }
        if let i = synced.developing?.firstIndex(where: { $0.id == roll.id }) { synced.developing![i].check = nil }
    }
    var toCheck: [Roll] { (synced.loaded + (synced.parked ?? []) + (synced.developing ?? [])).filter { $0.check != nil } }

    /// What's here as records. Things without a name yet get one.
    private mutating func records(known view: SharedLog.View) -> [String: Item] {
        var out: [String: Item] = [:]
        let lib = synced
        func uid(_ id: Int, _ make: () -> String = { Ids.make() }) -> String {
            if let u = uids![id] { return u }
            let u = make()
            uids![id] = u
            return u
        }
        func ref(_ id: Int?) -> Value { id.flatMap { uids![$0] }.map(Value.string) ?? .null }
        func flag(_ v: Int?) -> Value { .int(v ?? 0) }
        func named(_ type: String, _ name: String) -> String { "\(type):\(name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().precomposedStringWithCanonicalMapping)" }

        for s in lib.stocks {
            let film = Film.all.first { $0.title.lowercased() == s.name.lowercased() }
            let maker = s.manufacturer ?? film?.manufacturer ?? s.name.split(separator: " ").first.map(String.init) ?? ""
            let u = uid(s.id) { named("stock", s.name) }
            guard view.items[u] == nil else { continue } // films aren't changed on a phone
            out[u] = Item("stock", ["manufacturer": .string(maker), "name": .string(s.name.hasPrefix(maker + " ") ? String(s.name.dropFirst(maker.count + 1)) : s.name), "box_iso": .int(s.boxIso),
                                    "type": .string(s.type ?? film?.type ?? "colour_neg"), "process": .string(s.process ?? film?.process ?? "C-41")])
        }
        for l in lib.lenses {
            out[uid(l.id)] = Item("lens", ["name": .string(l.name), "max_aperture": Value(l.maxAperture), "apertures": Value(l.apertures), "serial": Value(l.serial), "archived": flag(l.archived)])
        }
        for c in lib.cameras {
            out[uid(c.id)] = Item("camera", ["name": .string(c.name), "format": .string(c.format), "default_lens": ref(c.defaultLensId), "log_mode": .string(c.logMode), "serial": Value(c.serial), "archived": flag(c.archived), "backs": flag(c.backs)])
        }
        for b in lib.barcodes {
            out["barcode:\(b.code)"] = Item("barcode", ["code": .string(b.code), "stock": ref(b.stockId), "format": .string(b.format), "exposures": Value(b.exposures), "pack": .int(b.pack)])
        }
        if let own = ownExtras {
            let last = view.items.values.filter { $0.t == "extra" }.compactMap { $0.f["order"]?.int }.max() ?? -1
            for (i, e) in own.enumerated() {
                let u = named("extra", e.name)
                var f: Fields = ["name": .string(e.name), "accessory": .int(e.accessory ? 1 : 0), "once": .int(e.once ? 1 : 0), "power": Value(e.power)]
                if view.items[u] == nil { f["order"] = .int(last + 1 + i) }
                out[u] = Item("extra", f)
            }
        }
        for r in lib.loaded + (lib.parked ?? []) + (lib.developing ?? []) + lib.inStock {
            let roll = uid(r.id)
            out[roll] = Item("roll", ["stock": ref(r.stockId), "format": .string(r.format), "exposures": Value(r.exposures), "status": .string(r.status), "camera": ref(r.cameraId), "shot_iso": Value(r.shotIso),
                                      "loaded_on": Value(r.loadedOn), "expires_on": Value(r.expiresOn), "log_mode": .string(r.logMode), "storage": Value(r.storage), "lab": Value(r.lab), "finished_on": Value(r.finishedOn),
                                      "sent_on": Value(r.sentOn), "returned_on": Value(r.returnedOn), "purchased_on": Value(r.purchasedOn), "price_cents": Value(r.priceCents), "dev_cost_cents": Value(r.devCostCents),
                                      "scanned_on": Value(r.scannedOn), "back": Value(r.back), "check": Value(r.check),
                                      "segments": Value(r.segments.map { $0.compactMap { s in uids![s.cameraId].map { "\($0):\(s.start)" } }.joined(separator: ",") })])
            for x in r.shots {
                var f = x.fields
                (f["client_id"], f["lens_id"]) = (nil, nil)
                f.merge(["roll": .string(roll), "lens": ref(x.lensId), "location": Value(x.location), "place_point": Value(x.placePoint), "photo": Value(photos[x.clientId]?.file)]) { $1 }
                out[x.clientId] = Item("frame", f)
                for e in x.exposures ?? [] {
                    var f = e.fields
                    (f["client_id"], f["lens_id"]) = (nil, nil)
                    f.merge(["frame": .string(x.clientId), "lens": ref(e.lensId)]) { $1 }
                    out[e.clientId] = Item("exposure", f)
                }
            }
        }
        return out
    }
}
