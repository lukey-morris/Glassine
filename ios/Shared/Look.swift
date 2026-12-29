import GlassineCore
import SwiftUI

extension Color {
    init(hex: UInt32) { self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255) }
    init(light: UInt32, dark: UInt32) { self.init(UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) }) }

    /// Behind the big buttons, with primary text on it. Amber itself is for small things: switches, markers and progress.
    static let softAmber = Color(light: 0xFAEBCD, dark: 0x4D3F26)
    /// The line that marks where you are, which amber is too pale for on white.
    static let amberLine = Color(light: 0xE5A823, dark: 0xFAB617)
    /// Behind every screen.
    static let paper = Color(light: 0xFCFCFA, dark: 0x161719)
    /// Behind white text, on a button that deletes. The app's tint is black or white, and would colour that button too.
    static let deleteRed = Color(light: 0xA3261A, dark: 0xC2412F)
    /// The words of a button that deletes, without a colour behind them.
    static let deleteInk = Color(light: 0xA3261A, dark: 0xFF9D8A)
    /// The tabs that aren't chosen.
    static let quiet = Color(light: 0x5C5E65, dark: 0xA9ABB1)
    static let hairline = Color(light: 0xDCDDDD, dark: 0x34363A)
    static let tick = Color(light: 0x8B8D93, dark: 0x75787F)
}

extension Font {
    /// Barlow, at the size the iPhone's own font would have, and growing with the text size chosen in iOS.
    static func app(_ style: TextStyle, _ weight: Weight = .regular) -> Font { .custom(face(weight), size: size(style), relativeTo: style) }
    /// Narrow and thin, for one large number on a screen.
    static func number(_ size: CGFloat) -> Font { .custom("BarlowCondensed-Light", size: size, relativeTo: .largeTitle) }

    static func face(_ w: Weight) -> String { w == .regular ? "Barlow-Regular" : w == .medium ? "Barlow-Medium" : "Barlow-SemiBold" }
    static func size(_ style: TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: 36
        case .title: 29
        case .title2: 23
        case .title3: 21
        case .headline, .body: 18
        case .callout: 17
        case .subheadline: 16
        case .footnote: 14
        default: 13
        }
    }
}

/// A film as you'd recognise it: a 35mm canister, 120 on its spool, or a flat box of sheets. `Canister` has the colours.
struct CanisterView: View {
    let film: String, format: String
    let height: CGFloat
    init(_ film: String, format: String = "35mm", height: CGFloat) { self.film = film; self.format = format; self.height = height }

    var body: some View {
        Canvas { c, size in
            let look = Canister(film: film), k = size.height / 138
            c.scaleBy(x: k, y: k)
            let metal = Color(light: 0x26272A, dark: 0x5B5E66)
            func box(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double = 0) -> Path { Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r) }
            let ends: [Path] = switch format {
            case "120": [box(8, 13, 76, 9), box(8, 118, 76, 9), box(40, 7, 12, 6), box(40, 127, 12, 6)]
            case "sheet": [box(5, 21, 82, 98)]
            default: [box(33, 3, 26, 16, 3), box(38, 126, 16, 8, 2), box(6, 15, 80, 11, 4), box(6, 114, 80, 12, 4)]
            }
            for p in ends { c.fill(p, with: .color(metal)) }

            // 120 is a little slimmer than its ends.
            var label = c
            if format == "120" { label.translateBy(x: 5.5, y: -1.4); label.scaleBy(x: 0.88, y: 1.02) }
            for b in look.blocks {
                let p = box(b.x, b.y, b.width, b.height, b.width == 6 ? 1 : 0)
                if let to = b.fade { label.fill(p, with: .linearGradient(Gradient(colors: [Color(hex: b.color), Color(hex: to)]), startPoint: CGPoint(x: 0, y: b.y), endPoint: CGPoint(x: 0, y: b.y + b.height))) }
                else { label.fill(p, with: .color(Color(hex: b.color))) }
            }
            for w in look.words {
                func draw(_ color: UInt32, dx: Double = 0, dy: Double = 0) {
                    label.draw(Text(w.text).font(.custom("Barlow-SemiBold", fixedSize: w.size)).foregroundStyle(Color(hex: color)), at: CGPoint(x: w.x + dx, y: w.y - w.size * 0.35 + dy))
                }
                if let e = w.edge { for i in 0..<8 { let a = Double(i) * .pi / 4; draw(e, dx: cos(a) * 2.2, dy: sin(a) * 2.2) } }
                draw(w.color)
            }

            // An edge, so a black label doesn't disappear on a dark screen.
            if format != "sheet", c.environment.colorScheme == .dark { c.stroke(format == "120" ? box(13.4, 25, 65.2, 90) : box(9, 25, 74, 90), with: .color(metal), lineWidth: 1) }

            // Round, with light from the left.
            guard format != "sheet" else { return }
            let shine = Gradient(stops: [.init(color: .black.opacity(0.3), location: 0), .init(color: .black.opacity(0.04), location: 0.14), .init(color: .white.opacity(0.3), location: 0.27), .init(color: .white.opacity(0), location: 0.44),
                                         .init(color: .black.opacity(0.03), location: 0.78), .init(color: .black.opacity(0.36), location: 1)])
            let round = format == "120" ? [box(8, 13, 76, 9), box(13.4, 22, 65.2, 96), box(8, 118, 76, 9)] : [box(6, 15, 80, 11, 4), box(9, 26, 74, 88), box(6, 114, 80, 12, 4)]
            for p in round { let b = p.boundingRect; c.fill(p, with: .linearGradient(shine, startPoint: CGPoint(x: b.minX, y: 0), endPoint: CGPoint(x: b.maxX, y: 0))) }
        }
        .frame(width: height * 92 / 138, height: height)
        .accessibilityHidden(true) // the film's name is always beside it
    }
}

/// How far through a roll it is: a tick for each frame, with the line where you are.
struct FrameScale: View {
    let shot: Int, of: Int
    var numbers = true

    var body: some View {
        // The most ticks that still read as ticks, and a number at every long one.
        let each = [1, 2, 5, 10].first { of / $0 <= 40 } ?? 20, long = each * (of <= 16 ? 3 : 6)
        Canvas { c, size in
            let x = { (n: Int) in 1.5 + (size.width - 3) * CGFloat(n) / CGFloat(max(1, of)) }, floor: CGFloat = 26
            for n in stride(from: 0, through: of, by: each) {
                let big = n % long == 0
                c.fill(Path(CGRect(x: x(n) - 0.5, y: floor - (big ? 13 : 7), width: 1, height: big ? 13 : 7)), with: .color(big ? .primary : .tick))
                if numbers, big { c.draw(Text("\(n)").font(.custom("Barlow-Regular", fixedSize: 13)).foregroundStyle(.secondary), at: CGPoint(x: x(n), y: floor + 10), anchor: n == 0 ? .leading : n == of ? .trailing : .center) }
            }
            c.fill(Path(roundedRect: CGRect(x: x(min(shot, of)) - 1.5, y: 0, width: 3, height: floor + 2), cornerRadius: 1.5), with: .color(.amberLine))
        }
        .frame(height: numbers ? 44 : 28)
        .accessibilityHidden(true) // the count beside it says the same
    }
}
