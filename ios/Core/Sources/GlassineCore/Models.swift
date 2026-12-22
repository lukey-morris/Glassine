import Foundation

public struct Camera: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var format: String
    public var defaultLensId: Int?
    public var logMode: String
    public var serial: String?
    public var archived: Int?
    public var isArchived: Bool { archived == 1 }
}

public struct Lens: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var maxAperture: Double?
    public var serial: String?
    public var archived: Int?
    public var isArchived: Bool { archived == 1 }
}

public struct Stock: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var name: String
    public var boxIso: Int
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
    public var filter: String?
    public var notes: String?
    /// Carried-over fields nobody has confirmed, e.g. "aperture,shutter".
    public var assumed: String?
    public var hasPhoto = false

    public var id: String { clientId }
    public func isAssumed(_ field: String) -> Bool { assumed?.split(separator: ",").contains { $0 == field } ?? false }

    enum CodingKeys: String, CodingKey {
        case serverId = "id", clientId, number, lensId, aperture, shutter, exposureComp, takenAt, lat, lng, filter, notes, assumed, hasPhoto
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
        filter = try c.decodeIfPresent(String.self, forKey: .filter)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        assumed = try c.decodeIfPresent(String.self, forKey: .assumed)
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
        if let v = f["lat"] { lat = v.double }
        if let v = f["lng"] { lng = v.double }
        if let v = f["filter"] { filter = v.string }
        if let v = f["notes"] { notes = v.string }
        if let v = f["assumed"] { assumed = v.string }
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

    public var shots: [Frame] { frames ?? [] }
    public var nextNumber: Int { (shots.map(\.number).max() ?? 0) + 1 }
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

    public init() {}

    /// Whether the computer understands moving stock, following rolls to the lab, and prices.
    public var canManageStock: Bool { developing != nil }

    public func camera(_ id: Int?) -> Camera? { cameras.first { $0.id == id } }
    public func lens(_ id: Int?) -> Lens? { lenses.first { $0.id == id } }
    public func roll(in camera: Camera) -> Roll? { loaded.first { $0.cameraId == camera.id } }

    /// Gear to choose from: not archived, or already in use here.
    public var camerasInUse: [Camera] { cameras.filter { !$0.isArchived || roll(in: $0) != nil } }
    public func lensesInUse(including id: Int? = nil) -> [Lens] { lenses.filter { !$0.isArchived || $0.id == id } }
    public func emptyCameras(for roll: Roll) -> [Camera] { cameras.filter { !$0.isArchived && $0.format == roll.format && self.roll(in: $0) == nil } }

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
    public static func date(_ s: String?, zone: TimeZone = .current) -> Date? { s.flatMap { formatter(zone).date(from: String($0.prefix(19)).replacingOccurrences(of: " ", with: "T")) } }
    private static func formatter(_ zone: TimeZone) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = zone
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return f
    }
}
