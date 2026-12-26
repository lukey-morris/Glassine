import Foundation

/// Which exposure suits the light. Every pair of aperture and shutter with the same sum of stops lets in as much light, so
/// the whole meter is a sum: Av + Tv = EV + the film's speed - what the user adds. The Android app has the same (core/LightMeter.kt).
public struct LightMeter: Equatable, Sendable {
    /// What stays put when the light changes.
    public enum Keep: String, Codable, Sendable { case aperture, shutter }
    /// What the spot is. Left alone, a meter makes anything a mid-tone.
    public enum Tone: Double, CaseIterable, Sendable { case shadow = -2, midtone = 0, highlight = 2 }
    public enum Problem: Equatable, Sendable {
        /// Stops too bright for the fastest shutter, or for the smallest aperture.
        case tooBrightForShutter(Int), tooBrightForAperture(Int)
        /// Stops too dark for the widest aperture.
        case tooDark(Int)
        /// Needs a longer exposure than there's a setting for.
        case tooLong
    }

    /// The light, as an exposure value at ISO 100.
    public var light: Double
    public var iso: Double
    /// Stops of extra light for the film: for this shot, and to match another meter.
    public var compensation = 0.0, match = 0.0
    public var tone: Tone = .midtone
    /// Widest first.
    public var apertures: [Double]
    public var fastest: String
    public private(set) var keep: Keep
    /// Where the kept setting is, in stops. Between two settings while it's dragged.
    public private(set) var kept: Double

    public init(light: Double = 0, iso: Double, apertures: [Double], fastest: String = "1/1000", keep: Keep = .aperture, aperture: Double? = nil, shutter: String? = nil) {
        self.light = light; self.iso = iso; self.apertures = apertures.isEmpty ? Scales.apertures(widest: nil) : apertures.sorted(); self.fastest = fastest
        let start = Self.nearest(Self.stops(aperture: aperture ?? 8), in: self.apertures)
        if keep == .shutter, let t = Self.stops(shutter: shutter) { self.keep = .shutter; kept = t } else { self.keep = .aperture; kept = Self.stops(aperture: start) }
        settle()
    }

    /// Fastest first. The long ones are for B.
    public static let shutters = ["1/8000", "1/4000", "1/2000", "1/1000", "1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8", "1/4", "1/2", "1", "2", "4", "8", "15", "30", "60", "120", "240"]
    /// A camera's own fastest shutter.
    public static let fastestShutters = Array(shutters[0...6])

    /// f/5.6 is really 5.66, so the names go to the nearest sixth of a stop.
    public static func stops(aperture: Double) -> Double { (log2(aperture * aperture) * 6).rounded() / 6 }
    static func stops(shutter: String?) -> Double? { Reciprocity.seconds(shutter).map { (-log2($0)).rounded() } }
    private static func nearest(_ stops: Double, in all: [Double]) -> Double { all.min { abs(self.stops(aperture: $0) - stops) < abs(self.stops(aperture: $1) - stops) }! }

    /// What the phone's own camera chose for the same light. `off` is how many stops brighter the scene is than that exposure.
    public static func light(aperture: Double, seconds: Double, iso: Double, off: Double = 0) -> Double? {
        guard aperture > 0, seconds > 0, iso > 0 else { return nil }
        let ev = log2(aperture * aperture / seconds) - log2(iso / 100) + off
        return ev.isFinite ? ev : nil
    }

    /// Follows the light without flickering between two settings. A real change shows at once.
    public static func smooth(_ before: Double?, _ now: Double) -> Double {
        guard let before, abs(now - before) <= 0.7 else { return now }
        return before + (now - before) * 0.2
    }

    private var sum: Double { light + log2(iso / 100) - compensation - match - tone.rawValue }
    /// Where the dial is, in stops of aperture. The two rows move together.
    public var apertureStops: Double { keep == .aperture ? kept : sum - kept }
    public var shutterStops: Double { sum - apertureStops }

    public var aperture: Double { Self.nearest(apertureStops, in: apertures) }
    public var shutter: String { Self.shutters.min { abs(Self.stops(shutter: $0)! - shutterStops) < abs(Self.stops(shutter: $1)! - shutterStops) }! }

    /// How far each setting is from the middle of the dial, in stops. An aperture is above the shutter it goes with.
    public func offset(aperture a: Double) -> Double { Self.stops(aperture: a) - apertureStops }
    public func offset(shutter s: String) -> Double { shutterStops - Self.stops(shutter: s)! }
    /// How far the row that isn't kept is from its nearest setting. The dial takes it off, so the chosen pair is always in line.
    /// 0 when the light is past the end of the row, where there's nothing to line up.
    public var slip: Double {
        let off = keep == .aperture ? offset(shutter: shutter) : offset(aperture: aperture)
        return abs(off) <= 1 ? off : 0
    }
    /// With the kept setting at the nearest one there is.
    public var settled: LightMeter { var m = self; m.settle(); return m }
    public func canUse(shutter s: String) -> Bool { Self.stops(shutter: s)! <= Self.stops(shutter: fastest)! }

    public var problem: Problem? {
        let over = shutterStops - Self.stops(shutter: fastest)!
        if over >= 0.5 { return .tooBrightForShutter(max(1, Int(over.rounded()))) }
        if shutterStops <= Self.stops(shutter: Self.shutters.last)! - 0.5 { return .tooLong }
        let wide = Self.stops(aperture: apertures.first!) - apertureStops, small = apertureStops - Self.stops(aperture: apertures.last!)
        if wide >= 0.5 { return .tooDark(max(1, Int(wide.rounded()))) }
        if small >= 0.5 { return .tooBrightForAperture(max(1, Int(small.rounded()))) }
        return nil
    }

    /// Whether the camera can be set to this. In the dark or with the lens stopped right down, it's still the closest there is.
    public var canShoot: Bool {
        switch problem { case .tooBrightForShutter, .tooLong: false; default: true }
    }

    // MARK: Changing it

    /// Slides the dial towards smaller apertures, by stops.
    public mutating func slide(to stops: Double) {
        let at = keep == .aperture ? stops : sum - stops
        kept = min(max(at, limits.lowerBound), limits.upperBound)
    }
    /// The kept setting goes to the nearest one there is.
    public mutating func settle() {
        kept = keep == .aperture ? Self.stops(aperture: Self.nearest(kept, in: apertures)) : min(max(kept.rounded(), limits.lowerBound), limits.upperBound)
    }
    /// The settings stay as they are.
    public mutating func keep(_ k: Keep) {
        guard k != keep else { return }
        let next = k == .aperture ? Self.stops(aperture: aperture) : Self.stops(shutter: shutter)!
        keep = k
        kept = next
        settle()
    }
    /// One setting along, for VoiceOver and keyboards.
    public mutating func step(smaller: Bool) {
        if keep == .aperture {
            let i = apertures.firstIndex(of: aperture)! + (smaller ? 1 : -1)
            if apertures.indices.contains(i) { kept = Self.stops(aperture: apertures[i]) }
        } else { kept += smaller ? -1 : 1; settle() }
    }
    private var limits: ClosedRange<Double> {
        keep == .aperture ? Self.stops(aperture: apertures.first!)...Self.stops(aperture: apertures.last!) : Self.stops(shutter: Self.shutters.last)!...Self.stops(shutter: fastest)!
    }

    /// What a shot logged from the meter keeps.
    public var settings: [String: Value] {
        var s: [String: Value] = ["aperture": .double(aperture), "shutter": .string(shutter)]
        if compensation != 0 { s["exposure_comp"] = .double(compensation) }
        return s
    }
    /// Seconds, when it's a time that film may need more than.
    public var long: Double? { Reciprocity.seconds(shutter).flatMap { $0 >= 1 ? $0 : nil } }
}
