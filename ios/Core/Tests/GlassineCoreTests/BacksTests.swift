import XCTest
@testable import GlassineCore

/// More than one roll in a camera with film backs, and values that aren't on the dials.
final class BacksTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_797_000_000)

    /// A Hasselblad with four rolls of 120 in stock, and two lenses.
    func hasselblad(backs: Bool = true) -> (Notebook, Int) {
        var n = Notebook()
        n.start()
        let lens = n.addLens("Planar 80mm", maxAperture: 2.8, serial: "L-1")
        n.addLens("Distagon 50mm", maxAperture: 4, serial: nil)
        let cam = n.addCamera("Hasselblad 500C/M", format: "120", lensId: lens, serial: "B-1", backs: backs)
        let film = n.film(Film.all.first { $0.title == "Ilford HP5 Plus" }!)
        n.purchase(nil, stockId: film, format: "120", exposures: 12, boxes: 4, pack: 1, expires: nil, own: true, at: now)
        return (n, cam)
    }
    func load(_ n: inout Notebook, _ cam: Int, at t: TimeInterval) -> Int {
        let r = n.library.inStock[0]
        n.load(r, into: n.library.camera(cam)!, iso: 400, at: now.addingTimeInterval(t))
        return r.id
    }
    func letters(_ n: Notebook, _ cam: Int) -> [String?] { n.library.rolls(in: n.library.camera(cam)!).map(\.back) }

    func testEachRollGetsALetter() throws {
        var (n, cam) = hasselblad()
        let a = load(&n, cam, at: 0), b = load(&n, cam, at: 60)
        XCTAssertEqual(n.library.emptyCameras(for: n.library.inStock[0]).map(\.id), [cam], "there's always room for another back")
        _ = load(&n, cam, at: 120)
        XCTAssertEqual(letters(n, cam), ["A", "B", "C"])
        n.finish(n.library.roll(b)!, at: now)
        XCTAssertEqual(n.library.roll(b)?.back, "B", "a finished roll keeps the letter it had")
        XCTAssertEqual(n.library.freeBack(in: n.library.camera(cam)!), "B")
        n.unload(n.library.roll(a)!, unused: false, storage: nil)
        XCTAssertNil(n.library.roll(a)?.back)
        n.reload(n.library.roll(a)!, into: n.library.camera(cam)!, at: now)
        XCTAssertEqual(letters(n, cam), ["A", "C"])
    }

    func testTheLensCarriesAcrossBacksAndTheRestDoesNot() throws {
        var (n, cam) = hasselblad()
        let a = load(&n, cam, at: 0), b = load(&n, cam, at: 60), wide = n.library.lenses.first { $0.name.hasPrefix("Distagon") }!.id
        n.quickShot(rollId: a, set: ["aperture": .double(8), "shutter": .string("1/250")], at: now.addingTimeInterval(100))
        n.quickShot(rollId: b, set: ["lens_id": .int(wide), "aperture": .double(4), "shutter": .string("1/50")], at: now.addingTimeInterval(200))
        XCTAssertEqual(Notebook.carried(n.library.roll(a)!, in: n.library), Exposure(lensId: wide, aperture: 8, shutter: "1/250"))
        XCTAssertEqual(n.library.roll(in: n.library.camera(cam)!)?.id, b, "the back used last")
        XCTAssertEqual(n.library.glance.map(\.back), ["B", "A"])
        n.quickShot(rollId: a, at: now.addingTimeInterval(300))
        XCTAssertEqual(n.library.glance.map(\.back), ["A", "B"])
        XCTAssertEqual(n.library.roll(a)?.shots.last?.lensId, wide)
        let c = load(&n, cam, at: 400)
        XCTAssertEqual(Notebook.carried(n.library.roll(c)!, in: n.library), Exposure(lensId: wide), "a new roll starts with the lens on the camera")
    }

    func testTurningItOnAndOff() throws {
        var (n, cam) = hasselblad(backs: false)
        let a = load(&n, cam, at: 0)
        XCTAssertNil(n.library.roll(a)?.back)
        XCTAssertEqual(n.library.emptyCameras(for: n.library.inStock[0]), [])
        n.change(.cameras, cam, ["backs": .int(1)])
        XCTAssertEqual(n.library.roll(a)?.back, "A")
        n.change(.cameras, cam, ["backs": .int(0)])
        XCTAssertNil(n.library.roll(a)?.back)
    }

    func testAComputerGetsThem() throws {
        var (n, cam) = hasselblad()
        _ = load(&n, cam, at: 0); _ = load(&n, cam, at: 60)
        XCTAssertTrue(n.library.canUseBacks)
        var lib = Library()
        lib.adds = 1
        XCTAssertFalse(lib.canUseBacks, "an older computer")
        lib.backs = 1
        XCTAssertTrue(lib.canUseBacks)
        _ = n.refresh(lib, at: now)
        XCTAssertEqual(n.changes.first { $0.fields["kind"] == .string("cameras") }?.fields["backs"], .int(1))
        XCTAssertEqual(n.changes.filter { $0.kind == .roll && $0.fields["status"] == .string("loaded") }.map { $0.fields["back"] }, [.string("A"), .string("B")])
        XCTAssertEqual(n.library.loaded.count, 2, "and they stay on screen meanwhile")
    }

    /// Saved by 1.3: none of the new fields are there.
    func testAnOlderCopyStillOpens() throws {
        let camera = try JSONDecoder().decode(Camera.self, from: Data(#"{"id":1,"name":"M4","format":"35mm","logMode":"frames"}"#.utf8))
        XCTAssertFalse(camera.takesBacks)
        let glance = try JSONDecoder().decode(GlanceRoll.self, from: Data(#"{"id":1,"cameraId":1,"camera":"M4","film":"HP5","shots":2}"#.utf8))
        XCTAssertNil(glance.back)
    }

    func testLoadDateSetsTheTime() throws {
        var (n, cam) = hasselblad()
        let r = n.library.inStock[0], then = now.addingTimeInterval(-40 * 86400)
        n.load(r, into: n.library.camera(cam)!, iso: 400, at: then)
        XCTAssertEqual(n.library.roll(r.id)?.loadedOn, LocalTime.string(then))
    }

    func testTypedValues() {
        XCTAssertEqual(["1/50", " 1/060 ", "3", "3 s", "3\"", "0,5", "2 sec", "1/1", "b", "Bulb", "1/3.5", "50"].map(Scales.readShutter),
                       ["1/50", "1/60", "3", "3", "3", "0.5", "2", "1", "B", "B", "1/3.5", "50"])
        XCTAssertEqual(["", "abc", "0", "1/0", "2/3", "1/", "-1", "1/2/3", "."].compactMap(Scales.readShutter), [])
        XCTAssertEqual(["3.5", "f/3.5", "F 3,5", "f3.5", "128", "0.95"].map(Scales.readAperture), [3.5, 3.5, 3.5, 3.5, 128, 0.95])
        XCTAssertEqual(["", "f/", "0", "1/50", "abc", "5000"].compactMap(Scales.readAperture), [])
    }

    func testSerialNumbersEndTheShotLog() throws {
        var (n, cam) = hasselblad()
        let a = load(&n, cam, at: 0)
        n.quickShot(rollId: a, at: now)
        _ = load(&n, cam, at: 60)
        let lines = ShotLog.csv(ShotLog.rolls(in: n.library), in: n.library).components(separatedBy: "\r\n")
        XCTAssertTrue(lines[0].hasSuffix("Scanned,Camera serial,Lens serial"))
        XCTAssertTrue(lines[1].hasSuffix(",B-1,L-1"), lines[1])
        XCTAssertTrue(lines[2].hasSuffix(",B-1,"), lines[2])
    }
}
