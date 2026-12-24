import Foundation

/// How much more light a film needs in a long exposure, from its maker's own data sheet.
public enum Reciprocity {
    public enum Answer: Equatable, Sendable {
        /// The metered time is right.
        case asMetered
        /// Leave the shutter open for this many seconds.
        case time(Double)
        /// Keep the time and open the lens, with a colour filter if the maker lists one. 0 stops means only the filter.
        case open(stops: Double, filter: String?)
        /// Longer than the maker recommends.
        case tooLong
        /// The maker says to test it, or Glassine has no figures for this film.
        case unknown(testing: Bool)
    }

    public struct Film: Sendable {
        /// Who published the figures, and where.
        public let maker: String, sheet: String
        let table: Table
    }
    enum Table: Sendable {
        /// The metered time to the power of p, above one second.
        case power(Double)
        /// Metered and corrected seconds. In between, the curve through them.
        case times([(Double, Double)])
        /// Nothing up to `none` seconds, then what's listed for the next time on the sheet.
        case stops(none: Double, [(upTo: Double, stops: Double, filter: String?)])
        /// Nothing up to `none` seconds, and no figures after it.
        case test(none: Double)
    }

    /// By the names in FilmList.swift.
    public static let films: [String: Film] = {
        var all: [String: Film] = [:]
        let harman = [("Ilford SFX 200", 1.43), ("Ilford Pan F Plus", 1.33), ("Ilford Delta 100", 1.26), ("Ilford Delta 400", 1.41), ("Ilford Delta 3200", 1.33), ("Ilford FP4 Plus", 1.26),
                      ("Ilford HP5 Plus", 1.31), ("Ilford XP2 Super", 1.31), ("Ilford Ortho Plus", 1.25), ("Kentmere Pan 100", 1.26), ("Kentmere Pan 400", 1.30)]
        for (name, p) in harman { all[name] = Film(maker: "Ilford", sheet: "Film reciprocity failure compensation", table: .power(p)) }
        let kodak: [(String, String, Table)] = [
            ("Tri-X 320", "F-4017", .times([(1, 2), (10, 50), (100, 1200)])), ("Tri-X 400", "F-4017", .times([(1, 2), (10, 50), (100, 1200)])),
            // One second is listed as a third of a stop.
            ("T-Max 100", "F-4016", .times([(1, 1.26), (10, 15), (100, 200)])), ("T-Max 400", "F-4016", .times([(1, 1.26), (10, 15), (100, 300)])), ("T-Max P3200", "F-4016", .times([(1, 1.26), (10, 15), (100, 400)])),
            ("Portra 160", "E-4051", .test(none: 1)), ("Portra 400", "E-4050", .test(none: 1)), ("Portra 800", "E-4040", .test(none: 1)), ("Ektar 100", "E-4046", .test(none: 1)),
            ("Gold 200", "E-7022", .test(none: 1)), ("UltraMax 400", "E-7023", .test(none: 1)), ("Ektachrome E100", "E-4000", .stops(none: 10, [(120, 0, "CC10R")])),
        ]
        for (name, sheet, table) in kodak { all["Kodak " + name] = Film(maker: "Kodak", sheet: sheet, table: table) }
        let fuji: [(String, Table)] = [
            ("Velvia 50", .stops(none: 1, [(4, 1.0 / 3, "5M"), (8, 0.5, "7.5M"), (16, 2.0 / 3, "10M"), (32, 1, "12.5M")])),
            ("Provia 100F", .stops(none: 128, [(240, 1.0 / 3, "2.5G")])),
            ("Neopan Acros 100 II", .stops(none: 119, [(1000, 0.5, nil)])),
        ]
        for (name, table) in fuji { all["Fujifilm " + name] = Film(maker: "Fujifilm", sheet: "Film data sheet", table: table) }
        for (iso, one, ten, hundred) in [(100, 2.0, 80.0, 1600.0), (200, 3, 90, 1800), (400, 1.5, 60, 800)] {
            all["Foma Fomapan \(iso)"] = Film(maker: "Foma", sheet: "Film data sheet", table: .times([(1, one), (10, ten), (100, hundred)]))
        }
        return all
    }()

    /// For metered times of a second or more.
    public static func answer(_ film: String, metered t: Double) -> Answer {
        guard t >= 1 else { return .asMetered }
        switch films[film]?.table {
        case nil: return .unknown(testing: false)
        case .power(let p): return t <= 1 ? .asMetered : .time(rounded(pow(t, p)))
        case .times(let points):
            guard let j = points.firstIndex(where: { $0.0 >= t }) else { return .tooLong }
            if points[j].0 == t { return .time(rounded(points[j].1)) }
            let (a, b) = (points[j - 1], points[j])
            let k = log(t / a.0) / log(b.0 / a.0)
            return .time(rounded(exp(log(a.1) + k * log(b.1 / a.1))))
        case .stops(let none, let list):
            if t <= none { return .asMetered }
            return list.first { t <= $0.upTo }.map { .open(stops: $0.stops, filter: $0.filter) } ?? .tooLong
        case .test(let none): return t <= none ? .asMetered : .unknown(testing: true)
        }
    }

    /// To what a person can time: a tenth under 3 seconds, whole seconds up to a minute, then 5 and 30 seconds.
    static func rounded(_ s: Double) -> Double {
        let step = s < 3 ? 0.1 : s < 60 ? 1 : s < 600 ? 5 : 30
        return step == 0.1 ? (s * 10).rounded() / 10 : (s / step).rounded() * step
    }

    /// Times to choose from as the meter's reading.
    public static let metered: [Double] = [1, 1.5, 2, 3, 4, 6, 8, 10, 12, 15, 20, 25, 30, 45, 60, 90, 120, 180, 240, 300, 480, 600, 900]

    /// Seconds from a shutter setting like "8", "1/4" or "2s". Nil for B.
    public static func seconds(_ shutter: String?) -> Double? {
        let p = (shutter ?? "").trimmingCharacters(in: CharacterSet(charactersIn: " ″\"sS")).split(separator: "/").map { Double($0) }
        if p.count == 1, let a = p[0], a > 0 { return a }
        if p.count == 2, let a = p[0], let b = p[1], a > 0, b > 0 { return a / b }
        return nil
    }
    /// As a frame keeps it: "15" or "1.5".
    public static func shutter(_ seconds: Double) -> String { Int(exactly: seconds).map(String.init) ?? String(seconds) }
}
