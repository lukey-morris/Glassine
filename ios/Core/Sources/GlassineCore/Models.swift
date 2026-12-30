import Foundation

public struct Camera: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var format: String
    public var defaultLensId: Int?
    public var logMode: String
    public var serial: String?
    public var archived: Int?
    /// 1 when it takes film backs, so it can hold more than one roll.
    public var backs: Int?
    public var isArchived: Bool { archived == 1 }
    public var takesBacks: Bool { backs == 1 }
}

public struct Lens: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var maxAperture: Double?
    /// The lens's own stops, like "2,2.9,4.5", when it doesn't have the usual ones.
    public var apertures: String?
    public var serial: String?
    public var archived: Int?
    public var isArchived: Bool { archived == 1 }
}

/// A film format the user added on the computer, like Minox.
public struct FilmFormat: Codable, Equatable, Sendable {
    public var name: String
    public var exposures: Int?
}

public struct Stock: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var boxIso: Int
    // Only for films added on the phone.
    public var manufacturer: String?
    public var type: String?
    public var process: String?
}

public struct Barcode: Codable, Equatable, Sendable {
    public var code: String
    public var stockId: Int
    public var format: String
    public var exposures: Int?
    public var pack: Int

    public init(code: String, stockId: Int, format: String, exposures: Int?, pack: Int) {
        self.code = code; self.stockId = stockId; self.format = format; self.exposures = exposures; self.pack = pack
    }
}

/// A second or later exposure on the same frame.
public struct ExtraExposure: Codable, Identifiable, Equatable, Sendable {
    public var clientId: String
    public var lensId: Int?
    public var aperture: Double?
    public var shutter: String?
    public var focus: String?
    public var exposureMode: String?
    public var filter: String?
    public var notes: String?
    public var id: String { clientId }

    public init(clientId: String = Ids.make(), lensId: Int? = nil, aperture: Double? = nil, shutter: String? = nil) {
        self.clientId = clientId; self.lensId = lensId; self.aperture = aperture; self.shutter = shutter
    }

    var fields: [String: Value] {
        ["client_id": .string(clientId), "lens_id": Value(lensId), "aperture": Value(aperture), "shutter": Value(shutter), "focus": Value(focus),
         "exposure_mode": Value(exposureMode), "filter": Value(filter), "notes": Value(notes)]
    }
    mutating func apply(_ f: [String: Value]) {
        if let v = f["lens_id"] { lensId = v.int }
        if let v = f["aperture"] { aperture = v.double }
        if let v = f["shutter"] { shutter = v.string }
        if let v = f["focus"] { focus = v.string }
        if let v = f["exposure_mode"] { exposureMode = v.string }
        if let v = f["filter"] { filter = v.string }
        if let v = f["notes"] { notes = v.string }
    }
}

public struct Frame: Codable, Identifiable, Equatable, Sendable {
    /// The row on the computer, once it has one.
    public var serverId: Int?
    public var clientId: String
    public var number: Int
    public var lensId: Int?
    public var aperture: Double?
    public var shutter: String?
    public var exposureComp: Double?
    public var takenAt: String?
    public var lat: Double?
    public var lng: Double?
    /// A place name typed on the computer.
    public var location: String?
    /// 1 when the point is the middle of that place, not where the camera was.
    public var placePoint: Int?
    public var filter: String?
    public var notes: String?
    /// Carried-over fields nobody has confirmed, e.g. "aperture,shutter".
    public var assumed: String?
    public var hasPhoto = false
    /// Metres as text, or "inf".
    public var focus: String?
    public var exposureMode: String?
    public var exposures: [ExtraExposure]?

    public var id: String { clientId }
    public func isAssumed(_ field: String) -> Bool { assumed?.split(separator: ",").contains { $0 == field } ?? false }

    enum CodingKeys: String, CodingKey {
        case serverId = "id", clientId, number, lensId, aperture, shutter, exposureComp, takenAt, lat, lng, location, placePoint, filter, notes, assumed, hasPhoto, focus, exposureMode, exposures
    }

    public init(clientId: String, number: Int) { self.clientId = clientId; self.number = number }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        serverId = try c.decodeIfPresent(Int.self, forKey: .serverId)
        // Frames logged on the computer may have no client id. This one is stable, and the computer adopts it on the first edit.
        clientId = try c.decodeIfPresent(String.self, forKey: .clientId) ?? "mac-\(serverId ?? 0)"
        number = try c.decode(Int.self, forKey: .number)
        lensId = try c.decodeIfPresent(Int.self, forKey: .lensId)
        aperture = try c.decodeIfPresent(Double.self, forKey: .aperture)
        shutter = try c.decodeIfPresent(String.self, forKey: .shutter)
        exposureComp = try c.decodeIfPresent(Double.self, forKey: .exposureComp)
        takenAt = try c.decodeIfPresent(String.self, forKey: .takenAt)
        lat = try c.decodeIfPresent(Double.self, forKey: .lat)
        lng = try c.decodeIfPresent(Double.self, forKey: .lng)
        location = try c.decodeIfPresent(String.self, forKey: .location)
        placePoint = try c.decodeIfPresent(Int.self, forKey: .placePoint)
        filter = try c.decodeIfPresent(String.self, forKey: .filter)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        assumed = try c.decodeIfPresent(String.self, forKey: .assumed)
        focus = try c.decodeIfPresent(String.self, forKey: .focus)
        exposureMode = try c.decodeIfPresent(String.self, forKey: .exposureMode)
        exposures = try c.decodeIfPresent([ExtraExposure].self, forKey: .exposures)
        // SQLite sends 0 or 1; our own saved copy has true or false.
        hasPhoto = (try? c.decode(Bool.self, forKey: .hasPhoto)) ?? ((try? c.decode(Int.self, forKey: .hasPhoto)) == 1)
    }

    /// Sets the fields that are present, leaving the rest alone.
    public mutating func apply(_ f: [String: Value]) {
        if let v = f["number"]?.int { number = v }
        if let v = f["lens_id"] { lensId = v.int }
        if let v = f["aperture"] { aperture = v.double }
        if let v = f["shutter"] { shutter = v.string }
        if let v = f["exposure_comp"] { exposureComp = v.double }
        if let v = f["taken_at"] { takenAt = v.string }
        if let v = f["lat"] { lat = v.double; placePoint = nil }
        if let v = f["lng"] { lng = v.double }
        if let v = f["filter"] { filter = v.string }
        if let v = f["notes"] { notes = v.string }
        if let v = f["focus"] { focus = v.string }
        if let v = f["exposure_mode"] { exposureMode = v.string }
        if let v = f["assumed"] { assumed = v.string }
    }
}

/// The camera that took over a roll, from which frame.
public struct Segment: Codable, Equatable, Sendable {
    public var cameraId: Int
    public var start: Int

    static func text(_ all: [Segment]) -> String { all.map { "\($0.cameraId):\($0.start)" }.joined(separator: ",") }
    static func parse(_ text: String?) -> [Segment]? {
        text.map { $0.split(separator: ",").compactMap { s in
            let p = s.split(separator: ":").compactMap { Int($0) }
            return p.count == 2 ? Segment(cameraId: p[0], start: p[1]) : nil
        } }
    }
}

public struct Roll: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var code: String?
    public var stockId: Int
    public var film: String
    public var boxIso: Int
    public var format: String
    public var exposures: Int?
    public var status: String
    public var cameraId: Int?
    public var shotIso: Int?
    public var loadedOn: String?
    public var expiresOn: String?
    public var logMode: String
    public var storage: String?
    public var lab: String?
    public var finishedOn: String?
    public var sentOn: String?
    public var returnedOn: String?
    public var frames: [Frame]?
    // Only for rolls added on the phone, until the computer has them.
    public var purchasedOn: String?
    public var priceCents: Int?
    public var devCostCents: Int?
    public var scannedOn: String?
    /// Set once the roll has been taken out part-shot.
    public var segments: [Segment]?
    /// The film back it's in, "A" or "B", in a camera that takes them.
    public var back: String?
    /// Frames that were renumbered because two devices logged the same number, like "4,5". Until the user has looked.
    public var check: String?

    public var shots: [Frame] { frames ?? [] }
    /// Where the time of a frame without one starts: its own day if that's known, else the frame before it, else when the roll was loaded.
    public func likelyTime(of frame: Frame, now: Date) -> Date {
        let before = shots.last { $0.number < frame.number && LocalTime.date($0.takenAt) != nil }?.takenAt
        return LocalTime.date(frame.takenAt.map { $0.prefix(10) + "T12:00:00" }) ?? LocalTime.date(before) ?? LocalTime.date(loadedOn) ?? now
    }
    public var nextNumber: Int { (shots.map(\.number).max() ?? 0) + 1 }
    /// When it was last shot, or loaded.
    var used: String { max(shots.compactMap(\.takenAt).max() ?? "", loadedOn ?? "").replacingOccurrences(of: " ", with: "T") }
}

/// What the computer knew at the last sync.
public struct Library: Codable, Equatable, Sendable {
    public var cameras: [Camera] = []
    public var lenses: [Lens] = []
    public var stocks: [Stock] = []
    public var barcodes: [Barcode] = []
    public var loaded: [Roll] = []
    public var inStock: [Roll] = []
    // Missing from computers before 0.5.0 and from copies saved by earlier versions of this app, so
    // these have to stay optional: a copy that can't be read would lose unsent shots.
    /// Part-shot rolls taken out to finish later.
    public var parked: [Roll]?
    /// Finished, but not scanned yet.
    public var developing: [Roll]?
    public var labs: [String]?
    public var low: [LowStock]?
    public var stats: [Stats]?

    /// The formats added on the computer.
    public var formats: [FilmFormat]?
    /// Set while cloud sync is on.
    public var relay: Relay?
    /// The computer's clock when it made this copy, in milliseconds.
    public var at: Double?
    /// Set when the computer takes cameras, lenses and film added on the phone.
    public var adds: Int?
    /// Set when the computer sends contact sheets.
    public var sheets: Int?
    /// Set when the computer takes more than one roll in a camera with film backs.
    public var backs: Int?

    public init() {}

    /// A roll wherever it is: in a camera, part-shot, in stock or finished.
    public func roll(_ id: Int) -> Roll? { (loaded + (parked ?? []) + (developing ?? []) + inStock).first { $0.id == id } }

    /// Whether another camera or lens has this name, so it needs a serial number of its own to be told apart.
    public func isTaken(_ kind: Notebook.Gear, name: String, format: String?, serial: String?, except id: Int? = nil) -> Bool {
        let same = { (a: String?, b: String?) in (a ?? "").lowercased() == (b ?? "").lowercased() }
        return switch kind {
        case .cameras: cameras.contains { $0.id != id && same($0.name, name) && $0.format == format && same($0.serial, serial) }
        case .lenses: lenses.contains { $0.id != id && same($0.name, name) && same($0.serial, serial) }
        }
    }

    /// Whether the computer keeps focus distance, exposure mode and extra exposures. An older one would drop them without saying so.
    public var canLogDetails: Bool { formats != nil }

    /// Whether the computer understands moving stock, following rolls to the lab, and prices.
    public var canManageStock: Bool { developing != nil }

    public func camera(_ id: Int?) -> Camera? { cameras.first { $0.id == id } }
    public func lens(_ id: Int?) -> Lens? { lenses.first { $0.id == id } }
    /// What's in a camera: one roll, or one for each film back.
    public func rolls(in camera: Camera) -> [Roll] {
        let all = loaded.filter { $0.cameraId == camera.id }
        return camera.takesBacks ? all.sorted { ($0.back ?? "~", $0.id) < ($1.back ?? "~", $1.id) } : all
    }
    /// The roll in a camera. With film backs, the one used last.
    public func roll(in camera: Camera) -> Roll? { camera.takesBacks ? rolls(in: camera).max { $0.used < $1.used } : loaded.first { $0.cameraId == camera.id } }

    /// Whether film backs can be turned on. An older computer would refuse the second roll.
    public var canUseBacks: Bool { adds == nil || backs != nil }

    /// The letter for a roll going into a camera: the one asked for if it's free, else the first that is. Nil for a camera without film backs.
    public func freeBack(in camera: Camera, for roll: Int? = nil, want: String? = nil) -> String? {
        guard camera.takesBacks else { return nil }
        let used = rolls(in: camera).filter { $0.id != roll }.compactMap(\.back)
        if let want, !used.contains(want) { return want }
        return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".map(String.init).first { !used.contains($0) }
    }

    /// Gear to choose from: not archived, or already in use here.
    public var camerasInUse: [Camera] { cameras.filter { !$0.isArchived || roll(in: $0) != nil } }
    public func lensesInUse(including id: Int? = nil) -> [Lens] { lenses.filter { !$0.isArchived || $0.id == id } }
    /// The cameras a roll can go in: empty, or with film backs.
    public func emptyCameras(for roll: Roll) -> [Camera] { cameras.filter { !$0.isArchived && $0.format == roll.format && ($0.takesBacks || self.roll(in: $0) == nil) } }

    /// The name, with the serial number when there are two of the same.
    public func title(_ c: Camera) -> String { Self.title(c.name, c.serial, twins: cameras.filter { $0.name == c.name }.count) }
    public func title(_ l: Lens) -> String { Self.title(l.name, l.serial, twins: lenses.filter { $0.name == l.name }.count) }
    private static func title(_ name: String, _ serial: String?, twins: Int) -> String { twins > 1 && serial != nil ? "\(name) (\(serial!))" : name }
}

public enum LocalTime {
    /// The clock time where the photo was taken, as the desktop app stores it.
    public static func string(_ date: Date, zone: TimeZone = .current) -> String {
        formatter(zone).string(from: date)
    }
    public static func date(_ s: String?, zone: TimeZone = .current) -> Date? {
        guard let s else { return nil }
        let t = String(s.prefix(19)).replacingOccurrences(of: " ", with: "T")
        return formatter(zone).date(from: t.count == 16 ? t + ":00" : t) // one typed on the computer has no seconds
    }
    private static func formatter(_ zone: TimeZone) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = zone
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return f
    }
}
