import Foundation

/// A roll with scans on the computer.
public struct SheetRoll: Codable, Identifiable, Equatable, Hashable, Sendable {
    public var id: Int
    public var stockId: Int
    public var code: String?
    public var film: String
    public var boxIso: Int
    public var shotIso: Int?
    public var format: String
    public var camera: String?
    public var loadedOn: String?
    public var scannedOn: String?
    /// How many frames have a scan, and how many have marks.
    public var frames: Int
    public var marked: Int
    /// For a film format of the user's own.
    public var widthMm: Double?
    public var heightMm: Double?
}

/// A scanned frame, with its marks.
public struct SheetFrame: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var number: Int
    public var aperture: Double?
    public var shutter: String?
    public var lens: String?
    public var assumed: String?
    public var notes: String?
    public var rating: Int?
    /// 1 is a pick, -1 a reject.
    public var flag: Int?
    public var scanId: Int
    /// Changes when the scan's file does. nil when the file is missing.
    public var version: String?
    public var marks: [Mark]
}

public struct Sheet: Codable, Equatable, Sendable {
    public var roll: SheetRoll
    public var frames: [SheetFrame]
}

/// A change to a frame on a contact sheet, waiting for the computer.
public struct SheetChange: Codable, Identifiable, Equatable, Sendable {
    public var id = Ids.make()
    /// marks or rate
    public var type: String
    public var rollId: Int
    public var stockId: Int
    public var rollCode: String?
    public var frameId: Int
    public var marks: [Mark]?
    /// When the marks were drawn, in milliseconds.
    public var at: Double?
    public var rating: Int?
    public var flag: Int?
    /// Why the computer refused it.
    public var error: String?
}

/// Contact sheets on this iPad, and what was drawn on them that the computer doesn't have yet.
/// Kept apart from the notebook, so nothing here can touch shots that are waiting to sync.
public struct SheetBook: Codable, Equatable, Sendable {
    /// nil until the computer has sent its list.
    public private(set) var rolls: [SheetRoll]?
    public private(set) var changes: [SheetChange] = []
    /// The sheets that are open. Each is saved in a file of its own.
    public private(set) var sheets: [Int: Sheet] = [:]
    enum CodingKeys: String, CodingKey { case rolls, changes }

    public init() {}

    public var waiting: [SheetChange] { changes.filter { $0.error == nil } }
    public var refused: [SheetChange] { changes.filter { $0.error != nil } }

    /// The computer's list. Returns the rolls that are no longer on it, unless they have changes waiting.
    @discardableResult
    public mutating func take(_ list: [SheetRoll]) -> [Int] {
        let gone = (rolls ?? []).map(\.id).filter { id in !list.contains { $0.id == id } && !changes.contains { $0.rollId == id } }
        rolls = list
        for id in gone { sheets[id] = nil }
        return gone
    }

    /// A sheet from the computer or from this iPad's own copy. What's waiting here is newer.
    public mutating func take(_ sheet: Sheet) {
        var s = sheet
        for c in changes where c.rollId == s.roll.id {
            guard let i = s.frames.firstIndex(where: { $0.id == c.frameId }) else { continue }
            if let m = c.marks { s.frames[i].marks = m }
            if let r = c.rating { s.frames[i].rating = r }
            if let f = c.flag { s.frames[i].flag = f }
        }
        sheets[s.roll.id] = s
    }

    /// Replaces a frame's marks. Only the last change to a frame is sent.
    public mutating func mark(_ rollId: Int, frame: Int, _ marks: [Mark], at: Date) {
        guard edit(rollId, frame, { $0.marks = marks }) else { return }
        put("marks", rollId, frame) { $0.marks = marks; $0.at = (at.timeIntervalSince1970 * 1000).rounded() }
    }
    public mutating func rate(_ rollId: Int, frame: Int, stars: Int) {
        guard edit(rollId, frame, { $0.rating = stars }) else { return }
        put("rate", rollId, frame) { $0.rating = stars }
    }
    public mutating func flag(_ rollId: Int, frame: Int, _ flag: Int) {
        guard edit(rollId, frame, { $0.flag = flag }) else { return }
        put("rate", rollId, frame) { $0.flag = flag }
    }

    private mutating func edit(_ rollId: Int, _ frame: Int, _ change: (inout SheetFrame) -> Void) -> Bool {
        guard let i = sheets[rollId]?.frames.firstIndex(where: { $0.id == frame }) else { return false }
        change(&sheets[rollId]!.frames[i])
        return true
    }
    /// A new id each time, so an answer about an earlier version doesn't count for this one.
    private mutating func put(_ type: String, _ rollId: Int, _ frame: Int, _ set: (inout SheetChange) -> Void) {
        guard let roll = sheets[rollId]?.roll else { return }
        let old = changes.firstIndex { $0.type == type && $0.rollId == rollId && $0.frameId == frame }
        var c = old.map { changes.remove(at: $0) } ?? SheetChange(type: type, rollId: rollId, stockId: roll.stockId, rollCode: roll.code, frameId: frame)
        c.id = Ids.make()
        c.error = nil
        set(&c)
        changes.append(c)
    }

    /// The next changes to send. Few at a time, as marks can be large and the computer takes up to 2 MB.
    public func outgoing() -> [SheetChange] {
        var points = 0
        return Array(waiting.prefix(100).enumerated().prefix { i, c in
            points += (c.marks ?? []).reduce(0) { $0 + $1.points.count }
            return i == 0 || points < 30000
        }.map(\.element))
    }
    public static func message(_ changes: [SheetChange]) throws -> Data {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return try e.encode(["ops": changes])
    }
    public mutating func received(_ results: [PushResult]) {
        for r in results {
            guard let i = changes.firstIndex(where: { $0.id == r.id }) else { continue }
            if r.ok { changes.remove(at: i) } else { changes[i].error = r.error ?? "Not accepted" }
        }
    }
    public mutating func retry() { for i in changes.indices { changes[i].error = nil } }
    public mutating func discardRefused() { changes.removeAll { $0.error != nil } }
}

/// How film is cut: frames in a strip, and the frame's shape.
public struct Strips: Equatable, Sendable {
    public var perStrip: Int
    /// Width over height.
    public var ratio: Double
    public var narrowest: Double
    public var hasHoles: Bool

    /// The same as the desktop app (web/src/ContactSheet.jsx). Sheet film has no strips, so it's laid out four across.
    public init(_ roll: SheetRoll) {
        hasHoles = ["35mm", "half_frame"].contains(roll.format)
        switch roll.format {
        case "35mm": (perStrip, ratio, narrowest) = (6, 1.5, 130)
        case "half_frame": (perStrip, ratio, narrowest) = (8, 0.75, 90)
        case "120": (perStrip, ratio, narrowest) = (4, 1, 150)
        default:
            if let w = roll.widthMm, let h = roll.heightMm, w > 0, h > 0 { (perStrip, ratio, narrowest) = (w < 30 ? 8 : 5, w / h, 100) } else { (perStrip, ratio, narrowest) = (4, 1.25, 150) }
        }
    }
    public func columns(in width: Double) -> Int { max(2, min(perStrip, Int(width / narrowest))) }
}

/// A picture shown whole inside a box, and where a point in the box is on it.
public struct Fitted: Equatable, Sendable {
    public var x: Double, y: Double, width: Double, height: Double
    /// `ratio` is the picture's width over its height.
    public init(ratio: Double, x: Double, y: Double, width: Double, height: Double) {
        self.width = min(width, height * ratio)
        self.height = self.width / ratio
        self.x = x + (width - self.width) / 2
        self.y = y + (height - self.height) / 2
    }
    public func point(_ px: Double, _ py: Double, pressure: Double = 1) -> Mark.Point { .init((px - x) / width, (py - y) / width, pressure) }
    public func place(_ p: Mark.Point) -> (x: Double, y: Double) { (x + p.x * width, y + p.y * width) }
}
