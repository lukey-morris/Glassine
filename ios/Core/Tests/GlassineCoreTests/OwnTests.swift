import XCTest
@testable import GlassineCore

/// Using the phone without a computer, and bringing everything across later.
final class OwnTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_797_000_000)
    let hp5 = Film.all.first { $0.title == "Ilford HP5 Plus" }!

    /// A lens, two cameras and four rolls: one shot, one part-shot, one loaded and one in stock.
    func alone() throws -> Notebook {
        var n = Notebook()
        n.start()
        let lens = n.addLens("50mm f/2", maxAperture: 2, serial: nil)
        let m4 = n.addCamera("Leica M4", format: "35mm", lensId: lens, serial: nil)
        n.addCamera("XA", format: "35mm", lensId: nil, serial: "A1")
        let film = n.film(hp5)
        XCTAssertEqual(n.film(hp5), film, "not added twice")
        n.purchase(Barcode(code: "4006381333931", stockId: film, format: "35mm", exposures: 36, pack: 4), stockId: film, format: "35mm", exposures: 36, boxes: 1, pack: 4, expires: nil, storage: "fridge", cents: 1000, own: true, at: now)

        let cam = { (n: Notebook, id: Int) in try XCTUnwrap(n.library.camera(id)) }
        n.load(n.library.inStock[0], into: try cam(n, m4), iso: 800, at: now)
        n.quickShot(rollId: n.library.loaded[0].id, set: ["aperture": .double(4)], at: now)
        n.quickShot(rollId: n.library.loaded[0].id, at: now)
        n.finish(n.library.loaded[0], at: now)
        n.developed(n.library.developing![0], lab: "Hillvale", cents: 800, day: "2026-12-29")

        n.load(n.library.inStock[0], into: try cam(n, m4), iso: 400, at: now.addingTimeInterval(60))
        n.quickShot(rollId: n.library.loaded[0].id, at: now)
        n.unload(n.library.loaded[0], unused: false, storage: "shelf")
        n.load(n.library.inStock[0], into: try cam(n, m4), iso: 400, at: now.addingTimeInterval(120))
        return n
    }

    func testNothingPilesUpWithoutAComputer() throws {
        var n = try alone()
        XCTAssertTrue(n.changes.isEmpty)
        XCTAssertTrue(n.library.canManageStock && n.library.canLogDetails)
        let lib = n.library
        XCTAssertEqual([lib.loaded.count, lib.parked?.count, lib.developing?.count, lib.inStock.count], [1, 1, 1, 1])
        XCTAssertEqual(lib.developing?[0].shots.map(\.aperture), [4, 4], "a finished roll keeps its frames")
        XCTAssertEqual(lib.developing?[0].shots[0].lensId, lib.lenses[0].id)
        XCTAssertEqual([lib.labs, ["Hillvale"]], [["Hillvale"], ["Hillvale"]])
        XCTAssertEqual(lib.barcodes.map(\.pack), [4])
        n.edit(lib.developing![0].shots[0], in: lib.developing![0], ["notes": .string("later")])
        XCTAssertEqual(n.library.developing?[0].shots[0].notes, "later")
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n)), n)
        _ = n.setPhoto("a.jpg", for: lib.developing![0].shots[0].clientId)
        XCTAssertEqual(n.delete(lib.developing![0]), ["a.jpg"])
        XCTAssertEqual(n.library.developing, [])
    }

    func testStatsAndLowStockAreWorkedOutHere() throws {
        let lib = try alone().library
        let s = try XCTUnwrap(lib.stats?.last)
        XCTAssertNil(s.year)
        XCTAssertEqual([s.totals.rolls, s.totals.frames, s.totals.costCents, s.totals.costPerFrameCents], [3, 3, 3800, 900], "the cost per frame is for finished rolls")
        XCTAssertEqual(s.cameras.map(\.name), ["Leica M4"])
        XCTAssertEqual(s.lenses.map(\.count), [3])
        XCTAssertEqual(lib.stats?.first?.months?.last?.rolls, 3)
        XCTAssertEqual(lib.low?.map(\.left), [1])
        XCTAssertEqual(LowStock.all(lib, today: "2030-01-01").map(\.left), [1])
    }

    func testGearCanBeCorrected() throws {
        var n = try alone()
        let xa = try XCTUnwrap(n.library.cameras.first { $0.name == "XA" })
        XCTAssertTrue(n.library.isTaken(.cameras, name: "xa", format: "35mm", serial: "a1"))
        XCTAssertFalse(n.library.isTaken(.cameras, name: "XA", format: "35mm", serial: nil))
        XCTAssertFalse(n.library.isTaken(.cameras, name: "XA", format: "35mm", serial: "A1", except: xa.id))
        n.change(.cameras, xa.id, ["name": .string("Olympus XA"), "default_lens_id": .int(n.library.lenses[0].id)])
        n.setArchived(true, .cameras, xa.id)
        XCTAssertEqual(n.library.camera(xa.id)?.name, "Olympus XA")
        XCTAssertEqual(n.library.camerasInUse.count, 1)
        XCTAssertTrue(n.changes.isEmpty)
    }

    /// A computer that has a camera already, and answers like server/src/sync/ops.js.
    func computer(adds: Bool = true) throws -> Library {
        let more = adds ? #","adds":1,"developing":[],"parked":[],"formats":[]"# : ""
        return try Wire.decoder.decode(Library.self, from: Data(#"{"cameras":[{"id":1,"name":"Leica M4","format":"35mm","log_mode":"frames"}],"lenses":[],"stocks":[{"id":12,"name":"Ilford HP5 Plus","box_iso":400}],"barcodes":[],"loaded":[],"in_stock":[]\#(more)}"#.utf8))
    }
    func answer(_ out: [Change], from: Int = 50) -> [PushResult] {
        var next = from
        return out.map { c in
            guard [.add, .roll].contains(c.kind) else { return PushResult(id: c.id, ok: true, clientId: c.fields["client_id"]?.string) }
            if c.fields["name"]?.string == "Leica M4" { return PushResult(id: c.id, ok: true, made: 1) }
            if c.fields["name"]?.string == "HP5 Plus" { return PushResult(id: c.id, ok: true, made: 12) }
            next += 1
            return PushResult(id: c.id, ok: true, made: next)
        }
    }

    func testEverythingComesAcrossWhenPaired() throws {
        var n = try alone()
        let before = n.library, onScreen = before.loaded[0]
        let shot = before.developing![0].shots[0]
        _ = n.setPhoto("a.jpg", for: shot.clientId)
        XCTAssertEqual(n.waitingPhotos, [], "its frame has to go first")
        n.paired(with: "one")
        XCTAssertTrue(n.outgoing().isEmpty)
        _ = n.refresh(try computer(), at: now)
        XCTAssertEqual(n.library.loaded.map(\.film), before.loaded.map(\.film), "nothing disappears meanwhile")
        XCTAssertEqual(n.library.developing?[0].shots, before.developing?[0].shots)
        XCTAssertEqual(n.waitingPhotos, [shot.clientId])

        let out = n.outgoing()
        XCTAssertEqual(out.map(\.kind).prefix(5), [.add, .add, .add, .add, .barcode])
        XCTAssertEqual(out.filter { $0.kind == .roll }.map { $0.fields["status"]?.string }, ["developed", "loaded", "loaded", "in_stock"], "oldest first")
        let names = Set(out.map(\.id))
        for c in out {
            for k in ["camera_id", "lens_id", "stock_id", "roll_id", "default_lens_id"] {
                if let v = c.fields[k], v != .null { XCTAssertTrue(names.contains(v.string ?? ""), "\(c.kind) \(k) names the change that adds it") }
            }
        }
        let parked = try XCTUnwrap(out.first { $0.kind == .roll && $0.fields["storage"]?.string == "shelf" })
        XCTAssertEqual(parked.fields["cameras"]?.string?.hasSuffix(":1"), true)

        // Shots logged while that's on its way, on a roll whose id is about to change.
        n.quickShot(rollId: onScreen.id, at: now)
        n.received(answer(out))
        XCTAssertEqual(n.changes.map(\.kind), [.frame])
        XCTAssertGreaterThan(try XCTUnwrap(n.changes[0].fields["roll_id"]?.int), 0)
        n.quickShot(rollId: onScreen.id, at: now)
        XCTAssertEqual(n.changes.count, 2, "the old id still finds the roll")
        n.edit(n.library.roll(n.current(onScreen.id))!.shots[0], in: onScreen, ["notes": .string("x")])
        XCTAssertEqual(n.library.loaded[0].shots.map(\.notes), ["x", nil])
        XCTAssertEqual(n.library.cameras.map(\.id).sorted(), [1, 52], "the computer's own Leica is used")
        XCTAssertEqual(n.library.stocks.map(\.id), [12])
        XCTAssertEqual(n.library.loaded[0].cameraId, 1)
        XCTAssertFalse(n.hasOwn)
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n)), n)
    }

    func testAScannedRollStaysHereWithoutAComputer() throws {
        var n = try alone()
        n.scanned(n.library.developing![0], day: "2027-01-03")
        let r = try XCTUnwrap(n.library.developing?.first)
        XCTAssertEqual([r.status, r.scannedOn, r.returnedOn, r.lab], ["scanned", "2027-01-03", "2026-12-29", "Hillvale"])
        XCTAssertEqual(r.shots.count, 2)
        XCTAssertEqual(n.library.stats?.last?.totals.rolls, 3)
        _ = n.refresh(try computer(), at: now)
        let sent = try XCTUnwrap(n.outgoing().first { $0.kind == .roll })
        XCTAssertEqual([sent.fields["status"], sent.fields["scanned_on"]], [.string("scanned"), .string("2027-01-03")])
    }

    func testFinishedRollsKeepTheirFramesHere() throws {
        var n = try alone()
        let shots = n.library.developing![0].shots
        _ = n.setPhoto("a.jpg", for: shots[0].clientId)
        _ = n.refresh(try computer(), at: now)
        n.received(answer(n.outgoing()))
        n.uploaded(shots[0].clientId, file: "a.jpg")
        var fresh = try computer() // sends finished rolls without frames
        var roll = n.library.developing![0]
        roll.frames = nil
        fresh.developing = [roll]
        XCTAssertEqual(n.refresh(fresh, at: now), [], "and the photo stays")
        XCTAssertEqual(n.library.developing?[0].shots.map(\.clientId), shots.map(\.clientId))
        n.edit(shots[1], in: n.library.developing![0], ["notes": .string("late")])
        XCTAssertEqual(n.library.developing?[0].shots[1].notes, "late")
        XCTAssertEqual(n.changes.map(\.kind), [.frame])
        n.unpaired(from: "one")
        XCTAssertEqual(n.library.developing?[0].shots.count, 2)
        fresh.developing = []
        XCTAssertEqual(n.refresh(fresh, at: now), ["a.jpg"], "until it's scanned")
    }

    func testAnOlderComputerDoesntHideWhatWasAdded() throws {
        var n = try alone()
        XCTAssertFalse(n.canTake(try computer(adds: false)))
        XCTAssertTrue(n.canTake(try computer()))
        XCTAssertTrue(Notebook().canTake(try computer(adds: false)))
        XCTAssertEqual(n.read(Answer(at: 1, state: try computer(adds: false))), [])
        XCTAssertEqual(n.library.loaded.count, 1)
    }

    func testAFailedAddIsKept() throws {
        var n = Notebook()
        n.paired(with: "one")
        _ = n.refresh(try computer(), at: now)
        n.addCamera("XA", format: "35mm", lensId: nil, serial: nil)
        XCTAssertEqual(n.changes.count, 1, "sent straight away when there's a computer")
        n.received([PushResult(id: n.changes[0].id, ok: false, error: "No")])
        XCTAssertEqual(n.refused.map(\.error), ["No"])
        _ = n.refresh(try computer(), at: now)
        XCTAssertEqual(n.library.cameras.map(\.name), ["Leica M4", "XA"])
        XCTAssertFalse(n.canTake(try computer(adds: false)))
    }

    func testFilmAddedWhilePairedCanBeLoadedAtOnce() throws {
        var n = Notebook()
        _ = n.refresh(try computer(), at: now)
        n.purchase(nil, stockId: 12, format: "35mm", exposures: 36, boxes: 2, pack: 1, expires: nil, own: true, at: now)
        XCTAssertEqual(n.library.inStock.count, 2)
        n.load(n.library.inStock[0], into: n.library.cameras[0], iso: 400, at: now)
        XCTAssertEqual(n.changes.map(\.kind), [.roll, .roll, .load])
        XCTAssertEqual(n.outgoing()[2].fields["roll_id"], .string(n.changes[0].id))
        XCTAssertEqual(n.outgoing()[2].fields["camera_id"], .int(1))
    }

    func testAnotherComputerDoesntMixUpItsIds() throws {
        var n = Notebook()
        n.paired(with: "one")
        _ = n.refresh(try computer(), at: now)
        n.unpaired(from: "one")
        // On its own again: new film in the old computer's camera.
        n.purchase(nil, stockId: 12, format: "35mm", exposures: 36, boxes: 1, pack: 1, expires: nil, own: true, at: now)
        n.load(n.library.inStock[0], into: n.library.cameras[0], iso: 400, at: now)
        n.quickShot(rollId: n.library.loaded[0].id, at: now)
        n.setSerial("9", .cameras, 1)
        XCTAssertEqual(n.changes.map(\.kind), [.gear])

        var same = n
        same.paired(with: "one")
        XCTAssertEqual(same, n)

        n.paired(with: "two")
        XCTAssertTrue(n.changes.isEmpty)
        XCTAssertEqual(n.library.cameras.map(\.name), ["Leica M4"])
        XCTAssertLessThan(n.library.cameras[0].id, 0)
        XCTAssertEqual(n.library.loaded[0].cameraId, n.library.cameras[0].id)
        XCTAssertEqual(n.library.loaded[0].film, "Ilford HP5 Plus")
        XCTAssertEqual(n.library.stocks[0].manufacturer, "Ilford")
        _ = n.refresh(try computer(), at: now)
        XCTAssertEqual(n.outgoing().map(\.kind), [.add, .add, .roll, .frame])
    }

    func testTheFilmListIsComplete() {
        XCTAssertEqual(Film.all.count, FilmList.text.split(separator: "\n").count)
        XCTAssertGreaterThan(Film.all.count, 250)
        XCTAssertEqual(Set(Film.all.map(\.id)).count, Film.all.count)
        XCTAssertEqual(hp5.process, "BW")
    }
}
