import Foundation

public struct PushResult: Decodable, Equatable, Sendable {
    public var id: String?
    public var ok: Bool
    public var error: String?
    public var clientId: String?
    /// The computer's id for something added on the phone.
    public var made: Int?
    public init(id: String?, ok: Bool, error: String? = nil, clientId: String? = nil, made: Int? = nil) { self.id = id; self.ok = ok; self.error = error; self.clientId = clientId; self.made = made }
}

public struct Paired: Decodable, Sendable { public var token: String; public var computer: String }

public enum Wire {
    public static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()
    public static func push(_ changes: [Change]) throws -> Data { try JSONEncoder().encode(["ops": changes.map(\.message)]) }
    public static func results(_ data: Data) throws -> [PushResult] {
        struct R: Decodable { var results: [PushResult] }
        return try decoder.decode(R.self, from: data).results
    }
    public static func error(_ data: Data) -> String? {
        struct E: Decodable { var error: String }
        return try? decoder.decode(E.self, from: data).error
    }
}

/// The computer's address and the fingerprint of its certificate, from the pairing QR code.
public struct Computer: Codable, Equatable, Sendable {
    public var hosts: [String]
    public var port: Int
    public var fingerprint: String
    public var name = ""

    public func url(_ host: String, _ path: String) -> URL? { URL(string: "https://\(host):\(port)\(path)") }
}

public struct PairingLink: Equatable, Sendable {
    public var computer: Computer
    public var code: String

    /// nil for any QR code that isn't a Glassine pairing code.
    public init?(_ text: String) {
        guard let c = URLComponents(string: text), c.scheme == "glassine", c.host == "pair" else { return nil }
        let q = Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }
        let hosts = (q["h"] ?? "").split(separator: ",").map(String.init)
        guard q["v"] == "1", !hosts.isEmpty, hosts.allSatisfy({ $0.range(of: "^[A-Za-z0-9.-]+$", options: .regularExpression) != nil }),
              let port = Int(q["p"] ?? ""), (1...65535).contains(port),
              let f = q["f"], f.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
              let code = q["c"], !code.isEmpty else { return nil }
        computer = Computer(hosts: hosts, port: port, fingerprint: f)
        self.code = code
    }
}

public enum BarcodeText {
    /// EAN-8, UPC-A or EAN-13 with a correct check digit, written as the desktop app stores it.
    public static func normalise(_ text: String) -> String? {
        let d = text.filter { !$0.isWhitespace && $0 != "-" }
        guard [8, 12, 13].contains(d.count), d.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        let sum = d.reversed().enumerated().reduce(0) { $0 + $1.element.wholeNumberValue! * ($1.offset % 2 == 1 ? 3 : 1) }
        guard sum % 10 == 0 else { return nil }
        return d.count == 12 ? "0" + d : d
    }
}

/// Focus distances, kept as metres or "inf".
public enum Focus {
    public static func shown(_ stored: String?) -> String { stored == "inf" ? "∞" : stored ?? "" }
    public static func stored(_ typed: String) -> String? {
        let t = typed.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        return t.isEmpty ? nil : t == "∞" ? "inf" : t
    }
    public static func isValid(_ typed: String) -> Bool {
        guard let s = stored(typed), s != "inf" else { return true }
        return s.range(of: #"^(\d+(\.\d+)?|\.\d+)$"#, options: .regularExpression) != nil && (Double(s) ?? 0) > 0 && Double(s)! <= 10000
    }
}

public enum Scales {
    static let full = [1, 1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22, 32]
    static let half = [1.2, 1.7, 2.4, 3.3, 4.8, 6.7, 9.5, 13, 19, 27]
    public static let shutters = ["B", "30", "15", "8", "4", "2", "1", "1/2", "1/4", "1/8", "1/15", "1/30", "1/60", "1/125", "1/250", "1/500", "1/1000", "1/2000", "1/4000"]
    /// Settings on a roll that aren't usual stops, so they can stay on its dials.
    public static func odd(on roll: Roll) -> (apertures: [Double], shutters: [String]) {
        (Set(roll.shots.compactMap(\.aperture)).subtracting(full + half).sorted(), Set(roll.shots.compactMap(\.shutter)).subtracting(shutters).sorted())
    }
    /// A typed speed as a frame keeps it: "1/060" is "1/60", "3 s" is "3" and "0,5" is "0.5". Nil when it isn't one. The desktop app reads them the same way (web/src/scales.jsx).
    public static func readShutter(_ text: String) -> String? {
        var t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").lowercased()
        if t == "b" || t == "bulb" { return "B" }
        for end in ["\u{2033}", "\"", "seconds", "second", "sec", "s"] where t.hasSuffix(end) { t = String(t.dropLast(end.count)).trimmingCharacters(in: .whitespaces); break }
        let p = t.split(separator: "/", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        guard p.count == 1 || (p.count == 2 && p[0] == "1"), let n = plain(p.last!), n <= 99999 else { return nil }
        return p.count == 2 && n != 1 ? "1/\(short(n))" : short(n)
    }
    /// "f/3.5" or "3,5" as a number. Nil when it isn't an aperture.
    public static func readAperture(_ text: String) -> Double? {
        var t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").lowercased()
        if t.hasPrefix("f") { t = String(t.dropFirst()).trimmingCharacters(in: .whitespaces) }
        if t.hasPrefix("/") { t = String(t.dropFirst()).trimmingCharacters(in: .whitespaces) }
        guard let n = plain(t).map({ ($0 * 100).rounded() / 100 }), n > 0, n <= 999 else { return nil }
        return n
    }
    /// Digits and a point only, above zero.
    private static func plain(_ s: String) -> Double? {
        guard !s.isEmpty, s.allSatisfy({ "0123456789.".contains($0) }), let n = Double(s.hasPrefix(".") ? "0" + s : s), n > 0 else { return nil }
        return n
    }
    private static func short(_ n: Double) -> String { Int(exactly: n).map(String.init) ?? String(n) }

    /// "8 s" for whole seconds, which a frame keeps as "8". The rest as they are.
    public static func shown(_ shutter: String) -> String { Double(shutter) == nil ? shutter : shutter + " s" }
    /// The lens's own stops if it has them, or the usual ones it can do.
    public static func apertures(for lens: Lens?, including: Double? = nil, halfStops: Bool = false) -> [Double] {
        let own = (lens?.apertures ?? "").split(separator: ",").compactMap { Double($0) }
        guard !own.isEmpty else { return apertures(widest: lens?.maxAperture, including: including, halfStops: halfStops) }
        return Set(own + [including].compactMap { $0 }).sorted()
    }
    /// Stops the lens can do, always including the value already set.
    public static func apertures(widest: Double?, including: Double? = nil, halfStops: Bool = false) -> [Double] {
        var list = (halfStops ? full + half : full).filter { $0 >= (widest ?? 0) - 0.05 }
        for extra in [widest, including] { if let extra, !list.contains(extra) { list.append(extra) } }
        return list.sorted()
    }
}
