import Foundation

/// Where a shot was taken, to about 10 cm.
public struct Spot: Equatable, Sendable {
    public let lat: Double, lng: Double
    public init(lat: Double, lng: Double) { self.lat = (lat * 1e6).rounded() / 1e6; self.lng = (lng * 1e6).rounded() / 1e6 }

    /// For reading: 37.81620° S, 144.96120° E
    public var text: String {
        func part(_ v: Double, _ plus: String, _ minus: String) -> String { String(format: "%.5f° ", abs(v)) + (v < 0 ? minus : plus) }
        return "\(part(lat, "N", "S")), \(part(lng, "E", "W"))"
    }

    public func metres(to s: Spot) -> Double {
        let r = Double.pi / 180
        let a = pow(sin((s.lat - lat) * r / 2), 2) + cos(lat * r) * cos(s.lat * r) * pow(sin((s.lng - lng) * r / 2), 2)
        return 2 * 6_371_000 * asin(min(1, a.squareRoot()))
    }
}

extension Frame {
    public var spot: Spot? {
        get { if let lat, let lng { Spot(lat: lat, lng: lng) } else { nil } }
        set { (lat, lng, placePoint) = (newValue?.lat, newValue?.lng, nil) }
    }
    /// The spot, unless it's only the middle of a named place.
    public var exactSpot: Spot? { placePoint == 1 ? nil : spot }
}

extension Roll {
    /// The frame to copy a location from: the last one before `frame` that has one, or else the first after it.
    public func neighbour(of frame: Frame) -> Frame? {
        let placed = shots.filter { $0.clientId != frame.clientId && $0.exactSpot != nil }
        return placed.last { $0.number < frame.number } ?? placed.first { $0.number > frame.number }
    }
}
