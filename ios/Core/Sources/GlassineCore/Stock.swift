import Foundation

/// Film you use that's nearly gone, as the computer worked it out at the last sync.
public struct LowStock: Codable, Equatable, Sendable, Identifiable {
    public var stockId: Int
    public var stock: String
    public var format: String
    public var left: Int
    public var id: String { "\(stockId)-\(format)" }
}

/// Rolls of one film and format.
public struct StockGroup: Identifiable, Equatable, Sendable {
    /// Rolls that are the same in every way that matters: exposures, expiry and where they're kept.
    public struct Lot: Identifiable, Equatable, Sendable {
        public var rolls: [Roll]
        public var id: Int { rolls[0].id }
        public var first: Roll { rolls[0] }
    }

    public var lots: [Lot]
    public var rolls: [Roll] { lots.flatMap(\.rolls) }
    public var first: Roll { lots[0].first }
    public var id: String { "\(first.stockId)-\(first.format)" }
    public var places: [String] { Array(Set(rolls.compactMap(\.storage))).sorted() }

    /// By film name. Within a film, what expires first comes first and undated rolls come last.
    public static func all(_ rolls: [Roll]) -> [StockGroup] {
        Dictionary(grouping: rolls) { "\($0.stockId)-\($0.format)" }.values.map { mine in
            let sorted = mine.sorted { a, b in
                let x = a.expiresOn ?? "9999", y = b.expiresOn ?? "9999"
                return x == y ? a.id < b.id : x < y
            }
            var lots: [Lot] = []
            for r in sorted {
                if let i = lots.firstIndex(where: { $0.first.expiresOn == r.expiresOn && $0.first.storage == r.storage && $0.first.exposures == r.exposures }) { lots[i].rolls.append(r) }
                else { lots.append(Lot(rolls: [r])) }
            }
            return StockGroup(lots: lots)
        }
        .sorted { ($0.first.film.lowercased(), $0.first.format) < ($1.first.film.lowercased(), $1.first.format) }
    }
}

/// Film added on the phone that the computer hasn't received yet. It can't be moved or loaded until it has.
public struct Arriving: Identifiable, Equatable, Sendable {
    public var id: String
    public var film: String
    public var format: String
    public var rolls: Int
    public var storage: String?
    public init(id: String, film: String, format: String, rolls: Int, storage: String?) { self.id = id; self.film = film; self.format = format; self.rolls = rolls; self.storage = storage }
}

public extension Notebook {
    var arriving: [Arriving] {
        waiting.filter { $0.kind == .purchase }.map { c in
            Arriving(id: c.id, film: synced.stocks.first { $0.id == c.fields["stock_id"]?.int }?.name ?? "Film", format: c.fields["format"]?.string ?? "",
                     rolls: c.fields["qty"]?.int ?? 1, storage: c.fields["storage"]?.string)
        }
    }
}

public enum Expiry: Sendable {
    case expired, soon, fine

    /// Dates are yyyy-MM-dd. Soon means within six months, as on the computer.
    public init(_ expires: String?, today: String) {
        guard let e = expires?.prefix(10), !e.isEmpty else { self = .fine; return }
        let p = today.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { self = .fine; return }
        let m = p[1] + 6
        let limit = String(format: "%04d-%02d-%02d", p[0] + (m - 1) / 12, (m - 1) % 12 + 1, p[2])
        self = e < today ? .expired : e <= limit ? .soon : .fine
    }
}

public enum Cents {
    /// "14.50" or "14,5" as 1450. nil for anything that isn't clearly a price.
    public static func parse(_ text: String) -> Int? {
        let t = text.filter { !$0.isWhitespace && $0 != "$" }.replacingOccurrences(of: ",", with: ".")
        guard t.range(of: #"^\d{1,6}(\.\d{0,2})?$"#, options: .regularExpression) != nil else { return nil }
        let p = t.split(separator: ".", omittingEmptySubsequences: false)
        let part = p.count > 1 ? String(p[1]) : ""
        return Int(p[0])! * 100 + (Int(part.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
    }
}

/// One year, or every year together when `year` is nil. Worked out by the computer, so it covers all rolls, not only those on the phone.
public struct Stats: Codable, Equatable, Sendable, Identifiable {
    public struct Totals: Codable, Equatable, Sendable {
        public var rolls: Int
        public var frames: Int
        public var costCents: Int
        public var costPerFrameCents: Int?
    }
    public struct Month: Codable, Equatable, Sendable { public var month: Int; public var rolls: Int; public var frames: Int }
    public struct Count: Codable, Equatable, Sendable, Identifiable { public var id: Int; public var name: String?; public var count: Int }

    public var year: String?
    public var months: [Month]?
    public var totals: Totals
    public var films: [Count]
    public var cameras: [Count]
    public var lenses: [Count]
    public var id: String { year ?? "all" }
}

// Worked out on the phone while there's no computer to do it. The same rules as server/src/routes/insights.js.

extension Roll {
    var shotDay: String { loadedOn ?? finishedOn ?? sentOn ?? returnedOn ?? purchasedOn ?? "" }
    /// Every camera it was in.
    var cameraIds: Set<Int> { Set((segments?.map(\.cameraId) ?? []) + [cameraId].compactMap { $0 }) }
    func cameraId(at number: Int) -> Int? { segments?.last { $0.start <= number }?.cameraId ?? cameraId }
}

extension LowStock {
    static func all(_ lib: Library, today: String = String(LocalTime.string(.now).prefix(10)), limit: Int = 2) -> [LowStock] {
        let shot = lib.loaded + (lib.parked ?? []) + (lib.developing ?? [])
        let yearAgo = String(format: "%04d", (Int(today.prefix(4)) ?? 0) - 1) + today.dropFirst(4)
        return Dictionary(grouping: shot + lib.inStock) { "\($0.stockId)-\($0.format)" }.values.compactMap { mine in
            let left = mine.filter { $0.status == "in_stock" }.count, used = mine.filter { $0.status != "in_stock" }
            guard left <= limit, !used.isEmpty, left > 0 || (used.count > 1 && used.contains { $0.shotDay >= yearAgo }) else { return nil }
            return LowStock(stockId: mine[0].stockId, stock: mine[0].film, format: mine[0].format, left: left)
        }
        .sorted { ($0.left, $0.stock.lowercased(), $0.format) < ($1.left, $1.stock.lowercased(), $1.format) }
    }
}

extension Stats {
    /// Every year that has rolls, newest first, then all of them together.
    static func all(_ lib: Library) -> [Stats] {
        let rolls = lib.loaded + (lib.parked ?? []) + (lib.developing ?? [])
        guard !rolls.isEmpty else { return [] }
        let byYear = Dictionary(grouping: rolls) { String($0.shotDay.prefix(4)) }
        let years = byYear.keys.filter { !$0.isEmpty }.sorted(by: >)
        return years.map { summary(byYear[$0]!, year: $0, lib) } + [summary(rolls, year: nil, lib)]
    }

    private static func summary(_ rolls: [Roll], year: String?, _ lib: Library) -> Stats {
        var films: [Int: Int] = [:], cameras: [Int: Int] = [:], lenses: [Int: Int] = [:]
        var cents = 0, priced = 0, pricedFrames = 0
        for r in rolls {
            films[r.stockId, default: 0] += 1
            for c in r.cameraIds { cameras[c, default: 0] += 1 }
            for f in r.shots { if let l = f.lensId ?? lib.camera(r.cameraId(at: f.number))?.defaultLensId { lenses[l, default: 0] += 1 } }
            guard r.priceCents != nil || r.devCostCents != nil else { continue }
            let cost = (r.priceCents ?? 0) + (r.devCostCents ?? 0), n = r.shots.isEmpty ? r.exposures ?? 0 : r.shots.count
            cents += cost
            if r.status != "loaded" && n > 0 { priced += cost; pricedFrames += n } // one still in the camera would look far too dear
        }
        let frames = { (rs: [Roll]) in rs.reduce(0) { $0 + $1.shots.count } }
        let top = { (counts: [Int: Int], name: (Int) -> String?) in
            Array(counts.map { Count(id: $0.key, name: name($0.key), count: $0.value) }.sorted { ($1.count, $0.name ?? "") < ($0.count, $1.name ?? "") }.prefix(10))
        }
        let months = year == nil ? nil : (1...12).map { m in
            let mine = rolls.filter { Int($0.shotDay.dropFirst(5).prefix(2)) == m }
            return Month(month: m, rolls: mine.count, frames: frames(mine))
        }
        return Stats(year: year, months: months,
                     totals: Totals(rolls: rolls.count, frames: frames(rolls), costCents: cents, costPerFrameCents: pricedFrames > 0 ? Int((Double(priced) / Double(pricedFrames)).rounded()) : nil),
                     films: top(films) { id in lib.stocks.first { $0.id == id }?.name }, cameras: top(cameras) { lib.camera($0)?.name }, lenses: top(lenses) { lib.lens($0)?.name })
    }
}
