import Foundation

/// A grease pencil mark on a frame, stored as the computer stores it (server/src/sync/marks.js).
/// Positions and thickness are fractions of the picture's width, down as well as across, so a mark
/// stays where it was drawn whatever size the picture is shown at. It can run past the picture's edges.
public struct Mark: Codable, Equatable, Sendable {
    public enum Colour: String, Codable, CaseIterable, Sendable { case red, white, yellow }
    public enum Kind: String, Codable, Sendable { case pen, crop }
    public struct Point: Codable, Equatable, Sendable {
        public var x: Double, y: Double
        /// 0 to 1. The line is `width * pressure` thick here.
        public var pressure: Double
        public init(_ x: Double, _ y: Double, _ pressure: Double = 1) { self.x = Mark.round(x); self.y = Mark.round(y); self.pressure = Mark.round(min(1, max(0, pressure))) }
        public init(from decoder: Decoder) throws {
            var c = try decoder.unkeyedContainer()
            self.init(try c.decode(Double.self), try c.decode(Double.self), try c.decodeIfPresent(Double.self) ?? 1)
        }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.unkeyedContainer()
            for v in [x, y, pressure] { try c.encode(v) }
        }
    }
    public var colour: Colour
    public var kind: Kind
    public var width: Double
    /// A crop has two: opposite corners.
    public var points: [Point]
    enum CodingKeys: String, CodingKey { case colour = "c", kind = "t", width = "w", points = "p" }

    static func round(_ v: Double) -> Double { (v * 10000).rounded() / 10000 }

    /// A drawn line, without the points that are too close together to see.
    public init(_ colour: Colour, width: Double, line: [Point]) {
        self.colour = colour; kind = .pen; self.width = Self.round(width)
        points = line.enumerated().reduce(into: []) { out, p in
            guard let last = out.last, p.offset < line.count - 1 else { return out.append(p.element) }
            if hypot(last.x - p.element.x, last.y - p.element.y) >= 0.002 { out.append(p.element) }
        }
    }
    public init(_ colour: Colour, width: Double, crop a: Point, _ b: Point) {
        self.colour = colour; kind = .crop; self.width = Self.round(width); points = [Point(a.x, a.y), Point(b.x, b.y)]
    }

    /// The lines to draw or touch: a crop's four sides, or the line itself.
    public var path: [Point] {
        guard kind == .crop, points.count == 2 else { return points }
        let (a, b) = (points[0], points[1])
        return [a, Point(b.x, a.y), b, Point(a.x, b.y), a]
    }

    /// Whether an eraser of this radius touches it.
    public func isTouched(x: Double, y: Double, radius: Double) -> Bool {
        let p = path
        guard let first = p.first else { return false }
        if p.count == 1 { return hypot(first.x - x, first.y - y) <= radius + width / 2 }
        return zip(p, p.dropFirst()).contains { a, b in
            let (dx, dy) = (b.x - a.x, b.y - a.y), long = dx * dx + dy * dy
            let t = long == 0 ? 0 : min(1, max(0, ((x - a.x) * dx + (y - a.y) * dy) / long))
            return hypot(a.x + t * dx - x, a.y + t * dy - y) <= radius + width / 2
        }
    }
}
