import GlassineCore
import UIKit

extension Mark.Colour {
    /// The same colours as on the computer (web/src/Marks.jsx).
    var ink: UIColor {
        switch self {
        case .red: UIColor(red: 0.84, green: 0.14, blue: 0.12, alpha: 1)
        case .white: .white
        case .yellow: UIColor(red: 1, green: 0.82, blue: 0.24, alpha: 1)
        }
    }
}

extension Mark {
    /// Draws the mark on a picture that's shown at `at`. White and yellow get a dark edge on white paper.
    func draw(in c: CGContext, at: Fitted, paper: Bool = false) {
        let edge = paper && colour != .red ? 0.004 : 0
        if edge > 0 { stroke(c, at, UIColor(white: 0.2, alpha: 1), extra: edge) }
        stroke(c, at, colour.ink, extra: 0)
    }

    private func stroke(_ c: CGContext, _ at: Fitted, _ ink: UIColor, extra: Double) {
        let p = path.map { q in let o = at.place(q); return CGPoint(x: o.x, y: o.y) }
        guard let first = p.first else { return }
        c.setStrokeColor(ink.cgColor)
        c.setLineCap(.round)
        c.setLineJoin(.round)
        let thick = { (pressure: Double) in (width * max(1, (pressure * 8).rounded()) / 8 + extra) * at.width }
        if kind == .crop || p.count == 1 {
            c.setLineWidth(thick(kind == .crop ? 1 : points[0].pressure))
            c.move(to: first)
            if p.count == 1 { c.addLine(to: first) } else { c.addLines(between: p); c.closePath() }
            c.strokePath()
            return
        }
        // One path for each run of the same thickness.
        var i = 1
        while i < p.count {
            let w = thick(points[i].pressure)
            c.setLineWidth(w)
            c.move(to: p[i - 1])
            while i < p.count, thick(points[i].pressure) == w { c.addLine(to: p[i]); i += 1 }
            c.strokePath()
        }
    }
}
