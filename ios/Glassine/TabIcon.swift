import SwiftUI

/// A tab's line icon, on a 26 grid. It makes a small move of its own when its tab is chosen: the lens closes and opens,
/// film stacks up, the tubes fill or the bars grow. `Dock.kt` on Android draws the same.
struct TabIcon: View {
    let page: MainView.Page, on: Bool
    @State private var moves = 0
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        Glyph(page: page, moved: Double(moves), moves: moves)
            .stroke(style: StrokeStyle(lineWidth: on ? 2 : 1.55, lineCap: .round, lineJoin: .round))
            .frame(width: 27, height: 27)
            .onChange(of: on) { _, now in if now && !still { withAnimation(.linear(duration: Glyph.length)) { moves += 1 } } }
    }
}

private struct Glyph: Shape {
    static let length = 0.42
    let page: MainView.Page
    /// Follows `moves` while the icon is moving.
    var moved: Double
    let moves: Int
    nonisolated var animatableData: Double { get { moved } set { moved = newValue } }

    nonisolated func path(in r: CGRect) -> Path {
        let t = 1 - min(max(Double(moves) - moved, 0), 1)
        let k = r.width / 26, grown = 1 + 0.16 * rise(t)
        return drawing(t).applying(CGAffineTransform(translationX: r.minX + r.width / 2, y: r.maxY).scaledBy(x: grown * k, y: grown * k).translatedBy(x: -13, y: -26))
    }

    /// Up and back again, without a bounce.
    nonisolated private func rise(_ t: Double) -> Double { t >= 1 ? 0 : pow(sin(.pi * t), 2) }
    /// How far along a part is that starts at `from` and takes `ms`. Fast at first, soft at the end.
    nonisolated private func part(_ t: Double, _ from: Double, _ ms: Double) -> Double { 1 - pow(1 - min(max((t * Self.length * 1000 - from) / ms, 0), 1), 3) }

    nonisolated private func drawing(_ t: Double) -> Path {
        var p = Path()
        func line(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) { p.move(to: CGPoint(x: x1, y: y1)); p.addLine(to: CGPoint(x: x2, y: y2)) }
        func box(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double) { p.addRoundedRect(in: CGRect(x: x, y: y, width: w, height: h), cornerSize: CGSize(width: r, height: r)) }
        switch page {
        case .cameras:
            p.move(to: CGPoint(x: 3.5, y: 8.7))
            p.addQuadCurve(to: CGPoint(x: 5.5, y: 6.7), control: CGPoint(x: 3.5, y: 6.7))
            for (x, y) in [(8.2, 6.7), (9.8, 4.5), (16.2, 4.5), (17.8, 6.7), (20.5, 6.7)] { p.addLine(to: CGPoint(x: x, y: y)) }
            p.addQuadCurve(to: CGPoint(x: 22.5, y: 8.7), control: CGPoint(x: 22.5, y: 6.7))
            p.addLine(to: CGPoint(x: 22.5, y: 19))
            p.addQuadCurve(to: CGPoint(x: 20.5, y: 21), control: CGPoint(x: 22.5, y: 21))
            p.addLine(to: CGPoint(x: 5.5, y: 21))
            p.addQuadCurve(to: CGPoint(x: 3.5, y: 19), control: CGPoint(x: 3.5, y: 21))
            p.closeSubpath()
            let lens = 4.1 * (1 - 0.7 * rise(t))
            p.addEllipse(in: CGRect(x: 13 - lens, y: 13.6 - lens, width: lens * 2, height: lens * 2))
        case .stock:
            box(4, 9.5, 18, 13, 1.5)
            line(8.2, 9.5, 8.2, 22.5); line(17.8, 9.5, 17.8, 22.5); line(8.2, 16, 17.8, 16)
            for y in [13.8, 18.2] { line(4, y, 8.2, y); line(17.8, y, 22, y) }
            for (y, half, from) in [(6.5, 7.0, 40.0), (3.5, 5.0, 130.0)] {
                let on = part(t, from, 280), at = 9.5 + (y - 9.5) * on
                if on > 0 { line(13 - half * on, at, 13 + half * on, at) }
            }
        case .lab:
            for (x, level, from) in [(3.5, 11.0, 0.0), (14.5, 14.5, 60.0)] {
                line(x, 4, x + 8, 4)
                p.move(to: CGPoint(x: x + 1.5, y: 4))
                p.addLine(to: CGPoint(x: x + 1.5, y: 19.5))
                p.addArc(center: CGPoint(x: x + 4, y: 19.5), radius: 2.5, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: true)
                p.addLine(to: CGPoint(x: x + 6.5, y: 4))
                let y = level + (1 - part(t, from, 360)) * (19.5 - level)
                line(x + 1.5, y, x + 6.5, y)
            }
        case .sheets: // Three strips of frames. The middle one slides into place.
            box(3.5, 4.5, 19, 17, 1.5)
            line(3.5, 10.2, 22.5, 10.2); line(3.5, 15.8, 22.5, 15.8)
            let shift = (1 - part(t, 0, 420)) * 6.3
            for (top, bottom, move) in [(4.5, 10.2, 0.0), (10.2, 15.8, shift), (15.8, 21.5, 0.0)] {
                for x in [9.8 + move, 16.2 + move] where x < 22.5 { line(x, top, x, bottom) }
            }
        case .stats:
            for (x, tall, from) in [(3.5, 8.0, 0.0), (10.6, 13.0, 70.0), (17.7, 18.0, 140.0)] {
                let h = tall * (0.25 + 0.75 * part(t, from, 280))
                box(x, 22 - h, 4.8, h, 1)
            }
        }
        return p
    }
}
