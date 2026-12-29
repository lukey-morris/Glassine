import XCTest
@testable import GlassineCore

/// Widgets, the shot log export and long exposures.
final class OnePointOhTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_797_000_000)
    var folder: URL!

    override func setUp() { folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString) }
    override func tearDown() { try? FileManager.default.removeItem(at: folder) }

    /// Two cameras with a roll each. The second was used last.
    func shooting() throws -> (Notebook, first: Int, second: Int) {
        var n = Notebook()
        n.start()
        let lens = n.addLens("50mm f/2, \"rigid\"", maxAperture: 2, serial: nil)
        let m4 = n.addCamera("Leica M4", format: "35mm", lensId: lens, serial: nil), xa = n.addCamera("XA", format: "35mm", lensId: nil, serial: nil)
        let film = n.film(Film.all.first { $0.title == "Ilford HP5 Plus" }!)
        n.purchase(nil, stockId: film, format: "35mm", exposures: 36, boxes: 2, pack: 1, expires: nil, own: true, at: now)
        for (i, c) in [m4, xa].enumerated() { n.load(n.library.inStock[0], into: try XCTUnwrap(n.library.camera(c)), iso: 800, at: now.addingTimeInterval(Double(i) * 60)) }
        let id = { (c: Int) in try XCTUnwrap(n.library.loaded.first { $0.cameraId == c }).id }
        return (n, try id(m4), try id(xa))
    }

    func testAWidgetsShotsReachTheNotebookOnce() throws {
        var (n, m4, xa) = try shooting()
        n.quickShot(rollId: m4, set: ["aperture": .double(8), "shutter": .string("1/250")], at: now.addingTimeInterval(30))
        let shelf = Shelf(folder: folder)
        XCTAssertEqual(shelf.rolls, [], "before the app has ever written anything")
        XCTAssertTrue(shelf.save(n.library.glance))
        XCTAssertFalse(shelf.save(n.library.glance), "nothing changed")
        XCTAssertEqual(shelf.rolls.map(\.camera), ["XA", "Leica M4"])

        XCTAssertNil(try shelf.log(rollId: 999))
        let after = try XCTUnwrap(shelf.log(rollId: m4, at: now.addingTimeInterval(100)))
        XCTAssertEqual([after.shots, after.exposures], [2, 36])
        XCTAssertEqual(shelf.rolls.map(\.camera), ["Leica M4", "XA"], "the one used last comes first")
        _ = try shelf.log(rollId: m4, at: now.addingTimeInterval(200))
        _ = try shelf.log(rollId: m4, at: now.addingTimeInterval(300))
        shelf.undo(rollId: m4)
        shelf.undo(rollId: xa) // nothing there
        XCTAssertEqual(shelf.rolls[0].shots, 3)

        let waiting = shelf.waiting
        for s in waiting + waiting { XCTAssertTrue(n.take(s)) } // as if the app stopped before clearing them
        waiting.forEach(shelf.remove)
        let shots = n.library.roll(m4)!.shots
        XCTAssertEqual(shots.map(\.number), [1, 2, 3])
        XCTAssertEqual(shots.map(\.shutter), ["1/250", "1/250", "1/250"])
        XCTAssertEqual(shots[1].assumed, "lens_id,aperture,shutter", "carried over, so not confirmed")
        XCTAssertEqual(shots[2].takenAt, LocalTime.string(now.addingTimeInterval(200)))
        shelf.save(n.library.glance)
        XCTAssertEqual(shelf.rolls[0].shots, 3, "not counted twice")
    }

    func testAWidgetsShotStillCountsAfterTheRollIsFinishedOrPaired() throws {
        var (n, m4, _) = try shooting()
        let shelf = Shelf(folder: folder)
        shelf.save(n.library.glance)
        _ = try shelf.log(rollId: m4)
        n.finish(n.library.roll(m4)!, at: now)
        XCTAssertTrue(n.take(shelf.waiting[0]))
        XCTAssertEqual(n.library.developing?[0].shots.count, 1)
        XCTAssertFalse(n.take(WaitingShot(id: "x", rollId: 12345, takenAt: "2026-12-24T10:00:00", at: now)), "kept until its roll is known")
    }

    func testAPairedPhoneSendsAWidgetsShotOnce() throws {
        var n = Notebook()
        var lib = Library()
        lib.cameras = [Camera(id: 1, name: "M4", format: "35mm", logMode: "full")]
        lib.loaded = [Roll(id: 5, code: "2026-001", stockId: 1, film: "Ilford HP5 Plus", boxIso: 400, format: "35mm", status: "loaded", cameraId: 1, logMode: "full", frames: [])]
        _ = n.refresh(lib, at: now)
        let shot = WaitingShot(id: "abc", rollId: 5, takenAt: "2026-12-24T10:00:00", at: now)
        XCTAssertTrue(n.take(shot) && n.take(shot))
        XCTAssertEqual(n.outgoing().map { $0.fields["client_id"] }, [.string("abc")])
    }

    func testCamerasThatOnlyKeepTheRollHaveNoWidget() throws {
        var lib = try shooting().0.library
        lib.loaded[0].logMode = "roll_only"
        XCTAssertEqual(lib.glance.count, 1)
    }

    func testShotLog() throws {
        var (n, m4, _) = try shooting()
        n.quickShot(rollId: m4, set: ["aperture": .double(5.6), "shutter": .string("1/8"), "notes": .string("-1 stop, \"dusk\"\nwindy")], at: now, lat: -37.8, lng: 144.9)
        let roll = n.library.roll(m4)!
        var second = ExtraExposure(aperture: 8, shutter: "2")
        second.focus = "inf"
        n.save(second, of: roll.shots[0], in: roll)
        let text = ShotLog.csv(ShotLog.rolls(in: n.library), in: n.library)
        XCTAssertTrue(text.hasPrefix("\u{feff}Roll,Film,Film type,"))
        let day = String(LocalTime.string(now).prefix(10)), time = String(LocalTime.string(now).prefix(16)).replacingOccurrences(of: "T", with: " ")
        XCTAssertTrue(text.contains("Ilford HP5 Plus,Black and white,BW,400,800,35mm,Leica M4,\"50mm f/2, \"\"rigid\"\"\",1,1,\(time),5.6,1/8 s,,,,,,-37.8,144.9,\"'-1 stop, \"\"dusk\"\"\nwindy\",lens,\(day),,,,,,,\r\n"), text)
        XCTAssertTrue(text.contains(",1,2,\(time),8,2 s,,,∞,,,-37.8,144.9,,,\(day),,,,,,,\r\n"), text)
        // Every line has every column, a roll without frames too.
        let plain = text.replacingOccurrences(of: "\"[^,]*,[^,]*\"", with: "x", options: .regularExpression)
        XCTAssertEqual(Set(plain.components(separatedBy: "\r\n").dropLast().map { $0.components(separatedBy: ",").count }), [ShotLog.columns.count], plain)
        XCTAssertEqual(text.components(separatedBy: "\r\n").count, 5)
    }

    func testLongExposures() {
        XCTAssertEqual(Reciprocity.answer("Ilford HP5 Plus", metered: 0.5), .asMetered)
        XCTAssertEqual(Reciprocity.answer("Ilford HP5 Plus", metered: 1), .asMetered)
        XCTAssertEqual(Reciprocity.answer("Ilford HP5 Plus", metered: 8), .time(15))
        XCTAssertEqual(Reciprocity.answer("Kodak Tri-X 400", metered: 10), .time(50))
        XCTAssertEqual(Reciprocity.answer("Kodak Tri-X 400", metered: 100), .time(1200))
        XCTAssertEqual(Reciprocity.answer("Kodak Tri-X 400", metered: 120), .tooLong)
        guard case .time(let t) = Reciprocity.answer("Kodak Tri-X 400", metered: 4) else { return XCTFail() }
        XCTAssertTrue(t > 10 && t < 20, "between the 2 and 50 seconds on the sheet: \(t)")
        XCTAssertEqual(Reciprocity.answer("Fujifilm Velvia 50", metered: 6), .open(stops: 0.5, filter: "7.5M"))
        XCTAssertEqual(Reciprocity.answer("Fujifilm Velvia 50", metered: 64), .tooLong)
        XCTAssertEqual(Reciprocity.answer("Fujifilm Neopan Acros 100 II", metered: 90), .asMetered)
        XCTAssertEqual(Reciprocity.answer("Fujifilm Neopan Acros 100 II", metered: 120), .open(stops: 0.5, filter: nil))
        XCTAssertEqual(Reciprocity.answer("Kodak Ektachrome E100", metered: 60), .open(stops: 0, filter: "CC10R"))
        XCTAssertEqual(Reciprocity.answer("Kodak Portra 400", metered: 4), .unknown(testing: true))
        XCTAssertEqual(Reciprocity.answer("My own film", metered: 4), .unknown(testing: false))
        XCTAssertEqual(Reciprocity.films.keys.filter { name in !Film.all.contains { $0.title == name } }, [], "every name is one in the film list")
        // More metered time never needs less.
        for (name, _) in Reciprocity.films {
            var last = 0.0
            for m in Reciprocity.metered { if case .time(let s) = Reciprocity.answer(name, metered: m) { XCTAssertTrue(s >= max(last, m), "\(name) at \(m)"); last = s } }
        }
        XCTAssertEqual(["8", "1/4", "2s", "B", "", nil].map(Reciprocity.seconds), [8, 0.25, 2, nil, nil, nil])
        XCTAssertEqual(["8", "1.5", "1/250", "B", "2s"].map(Scales.shown), ["8 s", "1.5 s", "1/250", "B", "2s"])
        XCTAssertEqual([15, 1.5].map(Reciprocity.shutter), ["15", "1.5"])
    }
}
