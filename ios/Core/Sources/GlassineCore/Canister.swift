import Foundation

/// How a film's canister looks: its colours, and what's printed on it. The desktop app draws the same ones.
/// The colours were matched to product photos. No logos or copied label artwork.
public struct Canister: Equatable, Sendable {
    /// A part of the label, on a canister 92 wide and 138 high. The label goes from 9 to 83 across and 25 to 115 down.
    public struct Block: Equatable, Sendable {
        public var x, y, width, height: Double
        public var color: UInt32
        /// Where it fades to at the bottom.
        public var fade: UInt32?
        init(_ x: Double, _ y: Double, _ width: Double, _ height: Double, _ color: UInt32, fade: UInt32? = nil) { self.x = x; self.y = y; self.width = width; self.height = height; self.color = color; self.fade = fade }
    }
    /// Words centred on `x`, with their baseline at `y`.
    public struct Words: Equatable, Sendable {
        public var text: String
        public var x, y, size: Double
        public var color: UInt32
        /// A thick edge, where the words cross a pattern.
        public var edge: UInt32?
    }
    public var blocks: [Block] = []
    public var words: [Words] = []

    /// `film` is the maker and name, like "Kodak Portra 400". A film that hasn't been matched wears its brand's usual colours, or plain grey.
    public init(film: String) {
        let look = Self.looks[film] ?? Self.more[film.lowercased()] ?? Self.usual(film)
        var l = 9.0, r = 83.0, name = look.name ?? look.ink, number = look.number ?? look.ink, nameY = 58.0, numberY = 91.0
        func block(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ c: UInt32, fade: UInt32? = nil) { blocks.append(Block(x, y, w, h, c, fade: fade)) }
        switch look.kind {
        case .pro: block(9, 25, 74, 90, Self.black); block(9, 25, 21, 90, Self.yellow); l = 30
        case .fade(let to): block(9, 25, 74, 90, look.bg, fade: to)
        case .velvia:
            block(9, 25, 74, 62, 0x43AB38); block(9, 87, 74, 28, Self.white); block(9, 25, 13, 31, Self.white); block(9, 56, 13, 31, 0x2B5FC4)
            l = 22; number = 0x0F2A0C; name = Self.black; nameY = 106; numberY = 68
        case .provia: block(9, 25, 74, 90, 0x3F9F38); block(9, 43, 74, 52, 0x2622A6); block(9, 25, 13, 90, Self.white); l = 22; nameY = 60; numberY = 87
        case .foma(let n): block(9, 25, 74, 90, 0x26378F); block(70, 25, 8, 90, Self.white); r = 70; number = n
        case .plain, .holes, .pin, .lines:
            block(9, 25, 74, 90, look.bg, fade: look.fade)
            if let two = look.two { block(9, 62, 74, 53, two); nameY = 53 }
            if let s = look.spine { let w = look.wide ? 21.0 : 13; block(9, 25, w, 90, s); l = 9 + w }
            if let e = look.end { let w = look.wide ? 7.0 : 11; block(83 - w, 25, w, 90, e); r = 83 - w }
        }
        let middle = (l + r) / 2, width = r - l - 5
        if case .holes = look.kind { for y in [30.0, 104] { for i in 0..<6 { block(12 + Double(i) * 11.4, y, 6, 6, Self.black) } } }
        if case .pin = look.kind { for i in 0..<3 { block(l, 96 + Double(i) * 2.6, r - l, 1.1, Self.black) } }
        if case .lines = look.kind, let s = look.spine { for i in 0..<4 { let w = 16 + Double(i) * 11; block(middle - w / 2, 97 + Double(i) * 4, w, 1.7, s) } }

        let fits = { (text: String, most: Double) in min(most, width / (Double(max(1, text.count)) * 0.6)) }
        if case .holes = look.kind { words = [Words(text: look.short, x: middle, y: 80, size: fits(look.short, 30), color: number)]; return }
        words = [Words(text: look.short, x: middle, y: nameY, size: fits(look.short, 17), color: name)]
        if let iso = look.iso {
            var edge: UInt32?
            if case .pin = look.kind { edge = Self.yellow }
            words.append(Words(text: String(iso), x: middle, y: numberY, size: fits(String(iso), 36), color: number, edge: edge))
        }
    }

    /// Whether the film's own colours are known.
    public static func isMatched(_ film: String) -> Bool { looks[film] != nil || more[film.lowercased()] != nil }

    private static let yellow: UInt32 = 0xF2B430, black: UInt32 = 0x1C1C1E, white: UInt32 = 0xF4F4F1, silver: UInt32 = 0xCDD0D6

    private static let listed = Dictionary(Film.all.map { ($0.title, $0) }) { a, _ in a }

    /// As many words of the name as fit, without the maker, or the speed that's written underneath: "Rollei RPX 25" as "RPX".
    static func short(_ film: String) -> String {
        var words = film.split(separator: " ").map(String.init)
        let maker = listed[film]?.manufacturer.split(separator: " ").count ?? 1
        if words.count > maker { words.removeFirst(maker) }
        let iso = speed(film).map(String.init), named = words.filter { $0 != iso }
        var short = named.first ?? film.split(separator: " ").first.map(String.init) ?? film
        for w in named.dropFirst() { if short.count + 1 + w.count <= 10 { short += " " + w } else { break } }
        return String(short.prefix(12))
    }
    static func speed(_ film: String) -> Int? {
        listed[film]?.boxIso ?? film.split(separator: " ").compactMap { Int($0) }.last { (3...6400).contains($0) }
    }

    /// The brand's usual colours. Where a brand has clearly different ranges, a word in the name picks one.
    private static func usual(_ film: String) -> Look {
        let name = film.lowercased(), has = { (words: String...) in words.contains { name.contains($0) } }
        var look = Look(short: short(film), iso: speed(film))
        switch name.split(separator: " ").first ?? "" {
        case "kodak":
            if has("portra", "ektar", "ektacolor") { look.kind = .pro }
            else if has("vision3", "double-x") { look.end = yellow }
            else if has("chrome") && !has("verichrome") { look.bg = 0x2F6BDC; look.end = yellow }
            else if has("tri-x", "t-max", "plus-x", "panatomic", "technical", "infrared", "verichrome", "bw400") { look.bg = silver; look.ink = black; look.spine = yellow; look.wide = true }
            else { look.bg = yellow; look.ink = black; look.spine = black }
        case "fujifilm":
            if has("neopan") { look.bg = 0x1F7A3A }
            else if has("velvia") { look.kind = .velvia }
            else if has("provia", "astia", "sensia", "t64") { look.kind = .provia }
            else { look.bg = white; look.ink = black; look.name = 0x2B7D22; look.spine = 0x46A536 }
        case "ilford": look.bg = white; look.ink = black; look.spine = 0x8B8D93
        case "kentmere": look.bg = 0x30298F
        case "harman": look.bg = has("azure") ? 0x1F7FC4 : 0xDE442F
        case "foma": look.bg = 0x26378F; look.end = white
        case "cinestill": look.bg = has("redrum") ? 0xB0121B : black
        case "lomography": look.bg = has("purple") ? 0x6D3AA3 : has("turquoise") ? 0x12908F : has("redscale") ? 0xB83222 : has("grey", "kino", "orca") ? 0x4A4D53 : black
        case "agfaphoto": look.bg = 0xC8202B
        case "agfa": look.bg = 0xD8451F
        default: look.bg = silver; look.ink = black
        }
        return look
    }

    private enum Kind { case plain, pro, fade(UInt32), velvia, provia, foma(UInt32), holes, pin, lines }
    private struct Look {
        var short: String, iso: Int?
        var kind = Kind.plain
        var bg: UInt32 = black, ink: UInt32 = 0xFFFFFF
        var name: UInt32?, spine: UInt32?, end: UInt32?, number: UInt32?, two: UInt32?, fade: UInt32?
        var wide = false
    }
    private static let more: [String: Look] = {
        var all: [String: Look] = [:]
        for line in CanisterColours.text.split(separator: "\n") {
            let parts = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            guard let film = parts.first, !film.isEmpty else { continue }
            var look = Look(short: short(film), iso: speed(film))
            for part in parts.dropFirst() {
                let pair = part.split(separator: "=")
                guard pair.count == 2, let c = UInt32(pair[1], radix: 16) else { continue }
                switch pair[0] {
                case "bg": look.bg = c
                case "two": look.two = c
                case "fade": look.fade = c
                case "ink": look.ink = c
                case "name": look.name = c
                case "num": look.number = c
                case "spine": look.spine = c
                case "right": look.end = c
                default: break
                }
            }
            all[film.lowercased()] = look
        }
        return all
    }()
    private static let looks: [String: Look] = {
        let ilford = { (short: String, iso: Int, kind: Kind, name: UInt32, spine: UInt32) in Look(short: short, iso: iso, kind: kind, bg: white, ink: black, name: name, spine: spine) }
        let gold = { (short: String, iso: Int, kind: Kind) in Look(short: short, iso: iso, kind: kind, bg: yellow, ink: black, spine: black) }
        return [
            "Kodak Portra 160": Look(short: "Portra", iso: 160, kind: .pro),
            "Kodak Portra 400": Look(short: "Portra", iso: 400, kind: .pro),
            "Kodak Portra 800": Look(short: "Portra", iso: 800, kind: .pro),
            "Kodak Ektar 100": Look(short: "Ektar", iso: 100, kind: .pro),
            "Kodak Gold 200": gold("Gold", 200, .plain),
            "Kodak UltraMax 400": gold("UltraMax", 400, .plain),
            "Kodak ColorPlus 200": gold("ColorPlus", 200, .pin),
            "Kodak Ektachrome E100": Look(short: "Ektachrome", iso: 100, bg: 0x2F6BDC, end: yellow),
            "Kodak Tri-X 400": Look(short: "Tri-X", iso: 400, bg: silver, ink: black, spine: yellow, end: black, wide: true),
            "Kodak T-Max 100": Look(short: "T-Max", iso: 100, bg: silver, ink: 0x46288C, spine: yellow, wide: true),
            "Kodak T-Max 400": Look(short: "T-Max", iso: 400, bg: silver, ink: 0x0C7A68, spine: yellow, wide: true),
            "Ilford HP5 Plus": ilford("HP5", 400, .plain, 0x2F8F2C, 0x45B53C),
            "Ilford FP4 Plus": ilford("FP4", 125, .plain, 0x1C74BB, 0x2F90D8),
            "Ilford Delta 100": ilford("Delta", 100, .lines, 0x1C74BB, 0x2F90D8),
            "Ilford Delta 400": ilford("Delta", 400, .lines, 0x22803D, 0x34A853),
            "Ilford Delta 3200": ilford("Delta", 3200, .lines, 0x5B2EA6, 0x5B2EA6),
            "Ilford Pan F Plus": ilford("Pan F", 50, .plain, 0xA86400, 0xF3A529),
            "Ilford XP2 Super": ilford("XP2", 400, .plain, 0xD2331F, 0xE8452F),
            "Kentmere Pan 100": Look(short: "Kentmere", iso: 100, kind: .fade(0x1C8175), bg: 0x2355A8),
            "Kentmere Pan 400": Look(short: "Kentmere", iso: 400, kind: .fade(0x84409C), bg: 0x30298F),
            "Fujifilm 400": Look(short: "Fujifilm", iso: 400, bg: white, ink: black, name: 0x2B7D22, spine: 0x46A536, end: 0x46A536),
            "Fujifilm Velvia 50": Look(short: "Velvia", iso: 50, kind: .velvia),
            "Fujifilm Provia 100F": Look(short: "Provia", iso: 100, kind: .provia),
            "CineStill 800T": Look(short: "800T", iso: 800, kind: .holes, bg: 0xCB2229),
            "CineStill 400D": Look(short: "400D", iso: 400, kind: .holes, bg: 0x5B2FC4),
            "CineStill 50D": Look(short: "50D", iso: 50, kind: .holes, bg: 0x1F6DDB),
            "Foma Fomapan 100": Look(short: "Fomapan", iso: 100, kind: .foma(0xF7D922)),
            "Foma Fomapan 200": Look(short: "Fomapan", iso: 200, kind: .foma(0xFF8A42)),
            "Foma Fomapan 400": Look(short: "Fomapan", iso: 400, kind: .foma(0x8FE04A)),
            "Lomography Color Negative 400": Look(short: "Lomo", iso: 400),
            "Lomography Color Negative 800": Look(short: "Lomo", iso: 800),
            "Harman Phoenix 200": Look(short: "Phoenix", iso: 200, bg: 0xDE442F),
        ]
    }()
}
