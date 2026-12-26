import XCTest
@testable import GlassineCore

final class LightMeterTests: XCTestCase {
    func testTheChosenPairIsAlwaysInLine() {
        for keep in [LightMeter.Keep.aperture, .shutter] {
            for tenths in 60...140 {
                let m = meter(Double(tenths) / 10, keep: keep, widest: 1.8, shutter: "1/125")
                guard m.problem == nil else { continue }
                XCTAssertEqual(m.offset(aperture: m.aperture) - (keep == .shutter ? m.slip : 0), 0, accuracy: 0.001, "\(tenths) \(keep)")
                XCTAssertEqual(m.offset(shutter: m.shutter) - (keep == .aperture ? m.slip : 0), 0, accuracy: 0.001, "\(tenths) \(keep)")
            }
        }
        XCTAssertEqual(meter(13.4).slip, 0.4, accuracy: 0.001)
        XCTAssertEqual(meter(25).slip, 0, "far past the fastest shutter")
    }

    private func meter(_ light: Double, iso: Double = 400, keep: LightMeter.Keep = .aperture, widest: Double? = 2, shutter: String? = nil) -> LightMeter {
        LightMeter(light: light, iso: iso, apertures: Scales.apertures(widest: widest), keep: keep, shutter: shutter)
    }

    func testSunnySixteen() {
        var m = meter(15, iso: 100)
        m.slide(to: LightMeter.stops(aperture: 16))
        XCTAssertEqual([m.aperture], [16])
        XCTAssertEqual(m.shutter, "1/125")
        XCTAssertNil(m.problem)
    }

    func testNamesAreWholeStops() {
        XCTAssertEqual([1, 1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22, 32].map(LightMeter.stops(aperture:)), (0...10).map(Double.init))
        XCTAssertEqual(LightMeter.shutters.map { LightMeter.stops(shutter: $0)! }, stride(from: 13.0, through: -8, by: -1).map { $0 })
        XCTAssertEqual(LightMeter.stops(aperture: 1.8), 5.0 / 3, accuracy: 0.001)
        XCTAssertNil(LightMeter.stops(shutter: "B"))
    }

    func testReadsThePhonesCamera() throws {
        // f/1.8, 1/60 and ISO 100 is about EV 7.6.
        XCTAssertEqual(try XCTUnwrap(LightMeter.light(aperture: 1.8, seconds: 1 / 60.0, iso: 100)), 7.6, accuracy: 0.05)
        XCTAssertEqual(try XCTUnwrap(LightMeter.light(aperture: 1.8, seconds: 1 / 60.0, iso: 400, off: -1)), 4.6, accuracy: 0.05)
        XCTAssertNil(LightMeter.light(aperture: 1.8, seconds: 0, iso: 100))
        XCTAssertNil(LightMeter.light(aperture: 1.8, seconds: 1, iso: 100, off: .nan))
    }

    func testFollowsTheLightWithoutFlickering() {
        XCTAssertEqual(LightMeter.smooth(nil, 10), 10)
        XCTAssertEqual(LightMeter.smooth(10, 10.5), 10.1, accuracy: 0.001)
        XCTAssertEqual(LightMeter.smooth(10, 12), 12)
    }

    func testWhatIsKeptStaysWhenTheLightChanges() {
        var m = meter(13)
        XCTAssertEqual([m.shutter, "\(m.aperture)"], ["1/500", "8.0"])
        m.light = 10
        XCTAssertEqual([m.shutter, "\(m.aperture)"], ["1/60", "8.0"])
        m.keep(.shutter)
        XCTAssertEqual([m.shutter, "\(m.aperture)"], ["1/60", "8.0"], "keeping the other one changes nothing")
        m.light = 12
        XCTAssertEqual([m.shutter, "\(m.aperture)"], ["1/60", "16.0"])
        m.light = 7
        XCTAssertEqual([m.shutter, "\(m.aperture)"], ["1/60", "2.8"])
    }

    func testMoreLightMeansSlowerOrWider() {
        var m = meter(13)
        m.compensation = 1
        XCTAssertEqual(m.shutter, "1/250")
        m.match = 1
        XCTAssertEqual(m.shutter, "1/125")
        m.compensation = 0; m.match = 0
        // A shadow should be dark, so it gets less than the meter says, and a highlight more.
        m.tone = .shadow
        XCTAssertEqual(m.shutter, "1/2000")
        m.tone = .highlight
        XCTAssertEqual(m.shutter, "1/125")
    }

    func testWarnings() {
        var m = meter(13)
        m.slide(to: LightMeter.stops(aperture: 4))
        XCTAssertEqual(m.shutter, "1/2000")
        XCTAssertEqual(m.problem, .tooBrightForShutter(1))
        m.fastest = "1/4000"
        XCTAssertNil(m.problem)
        XCTAssertEqual(meter(2, keep: .shutter, shutter: "1/60").problem, .tooDark(4))
        XCTAssertEqual(meter(16, keep: .shutter, shutter: "1/60").problem, .tooBrightForAperture(2), "f/32 is the smallest")
        XCTAssertEqual(meter(-6).problem, .tooLong)
        XCTAssertEqual(meter(1).long, 8)
        XCTAssertNil(meter(5).long)
        m.fastest = "1/1000"
        XCTAssertFalse(m.canShoot)
        XCTAssertTrue(meter(2, keep: .shutter, shutter: "1/60").canShoot, "the closest there is")
    }

    func testSlidingAndSettling() {
        var m = meter(13)
        m.slide(to: 4.6)
        XCTAssertEqual(m.apertureStops, 4.6)
        m.settle()
        XCTAssertEqual(m.aperture, 5.6)
        m.slide(to: -50)
        XCTAssertEqual(m.aperture, 2, "stops at the lens's widest")
        m.step(smaller: false)
        XCTAssertEqual(m.aperture, 2)
        m.step(smaller: true)
        XCTAssertEqual(m.aperture, 2.8)
        m = meter(13, keep: .shutter, shutter: "1/250")
        m.step(smaller: true)
        XCTAssertEqual(m.shutter, "1/125")
        m.slide(to: -50)
        XCTAssertEqual(m.shutter, "1/1000", "stops at the camera's fastest")
        XCTAssertEqual(m.offset(shutter: "1/500"), 1, "one stop to the right")
        XCTAssertFalse(m.canUse(shutter: "1/2000"))
    }

    func testALensWithItsOwnStops() {
        var m = LightMeter(light: 13, iso: 400, apertures: [2, 2.9, 4.5], aperture: 8)
        XCTAssertEqual(m.aperture, 4.5)
        m.step(smaller: false)
        XCTAssertEqual(m.aperture, 2.9)
        XCTAssertEqual(LightMeter(iso: 100, apertures: []).apertures.count, 11)
    }

    func testWhatAShotKeeps() {
        var m = meter(13)
        XCTAssertEqual(m.settings, ["aperture": .double(8), "shutter": .string("1/500")])
        m.compensation = -1
        XCTAssertEqual(m.settings["exposure_comp"], .double(-1))
    }
}
