import XCTest
@testable import GlassineCore

final class NotebookTests: XCTestCase {
    // The shape /sync/state really sends.
    static let state = Data(#"""
    {"cameras":[{"id":1,"name":"Leica M4","format":"35mm","default_lens_id":7,"log_mode":"frames"},{"id":2,"name":"XA","format":"35mm","default_lens_id":null,"log_mode":"frames"}],
     "lenses":[{"id":7,"name":"50mm f/2","max_aperture":2}],"stocks":[{"id":12,"name":"Ilford HP5 Plus","box_iso":400}],"barcodes":[],
     "loaded":[{"id":5,"code":"2026-005","stock_id":12,"format":"35mm","exposures":36,"status":"loaded","camera_id":1,"shot_iso":800,"loaded_on":"2026-12-20T09:00:00","expires_on":null,"log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400,
       "frames":[{"id":90,"client_id":null,"number":1,"lens_id":7,"aperture":5.6,"shutter":"1/60","exposure_comp":null,"taken_at":"2026-12-20T10:00:00","lat":-37.8,"lng":144.96,"location":"Melbourne","place_point":1,"filter":null,"notes":null,"assumed":null,"has_photo":0}]}],
     "in_stock":[{"id":6,"code":null,"stock_id":12,"format":"35mm","exposures":36,"status":"in_stock","camera_id":null,"shot_iso":null,"loaded_on":null,"expires_on":"2027-02-01","log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400}]}
    """#.utf8)
    let now = Date(timeIntervalSince1970: 1_797_000_000)

    func notebook() throws -> Notebook {
        var n = Notebook()
        _ = n.refresh(try Wire.decoder.decode(Library.self, from: Self.state), at: now)
        return n
    }

    func testQuickShotsAreNumberedAndCarrySettingsAsAssumed() throws {
        var n = try notebook()
        for _ in 0..<10 { n.quickShot(rollId: 5, at: now) }
        let shots = n.library.loaded[0].shots
        XCTAssertEqual(shots.map(\.number), Array(1...11))
        XCTAssertEqual(shots[10].aperture, 5.6)
        XCTAssertEqual(shots[10].assumed, "lens_id,aperture,shutter")
        XCTAssertEqual(Set(shots.map(\.clientId)).count, 11)
        let f = try XCTUnwrap(n.quickShot(rollId: 5, set: ["aperture": .double(2)], at: now, lat: -37.8, lng: 144.9))
        XCTAssertEqual(f.aperture, 2)
        XCTAssertEqual(f.assumed, "lens_id,shutter", "a value chosen for the shot isn't a guess")
        XCTAssertEqual(f.lat, -37.8)
    }

    func testAPlaceFromTheComputerIsKeptUntilThereIsAPoint() throws {
        var n = try notebook()
        let f = n.library.loaded[0].shots[0]
        XCTAssertEqual([f.location, f.lat?.description, f.placePoint?.description], ["Melbourne", "-37.8", "1"])
        XCTAssertEqual(try JSONDecoder().decode(Frame.self, from: JSONEncoder().encode(f)), f)
        n.edit(f, in: n.library.loaded[0], ["lat": .double(1), "lng": .double(2)])
        XCTAssertNil(n.library.loaded[0].shots[0].placePoint)
    }

    func testAWholeRollOffline() throws {
        var n = try notebook()
        n.finish(n.library.loaded[0], at: now)
        XCTAssertNil(n.library.roll(in: n.library.cameras[0]))
        n.load(n.library.inStock[0], into: n.library.cameras[0], iso: 200, at: now)
        let f = try XCTUnwrap(n.quickShot(rollId: 6, at: now))
        XCTAssertEqual([f.number, f.lensId], [1, 7], "starts from the camera's usual lens")
        XCTAssertNil(f.aperture)
        XCTAssertEqual(n.library.loaded[0].shotIso, 200)
        XCTAssertTrue(n.library.inStock.isEmpty)
        XCTAssertEqual(n.outgoing().map(\.kind), [.finish, .load, .frame])
    }

    func testEditsSendOnlyWhatChangedAndConfirmIt() throws {
        var n = try notebook()
        let f = try XCTUnwrap(n.quickShot(rollId: 5, at: now))
        n.edit(f, in: n.library.loaded[0], ["aperture": .double(8), "notes": .null])
        let sent = try JSONSerialization.jsonObject(with: Wire.push([n.changes[1]])) as? [String: [[String: Any]]]
        let op = try XCTUnwrap(sent?["ops"]?.first)
        XCTAssertEqual(op["type"] as? String, "frame")
        XCTAssertEqual(op["aperture"] as? Double, 8)
        XCTAssertTrue(op["notes"] is NSNull, "cleared, not left out")
        XCTAssertNil(op["shutter"])
        XCTAssertEqual(op["roll_code"] as? String, "2026-005")
        XCTAssertEqual(n.library.loaded[0].shots.last?.assumed, "lens_id,shutter")
    }

    func testRefusedChangesAreKeptAndSurviveARefresh() throws {
        var n = try notebook()
        let a = try XCTUnwrap(n.quickShot(rollId: 5, at: now)), b = try XCTUnwrap(n.quickShot(rollId: 5, at: now))
        let ids = n.changes.map(\.id)
        n.received([PushResult(id: ids[0], ok: true, clientId: a.clientId), PushResult(id: ids[1], ok: false, error: "No")])
        XCTAssertEqual(n.library.loaded[0].shots.count, 3, "a sent frame stays visible until the refresh")
        _ = n.refresh(try Wire.decoder.decode(Library.self, from: Self.state), at: now)
        XCTAssertEqual(n.refused.map(\.error), ["No"])
        XCTAssertTrue(n.library.loaded[0].shots.contains { $0.clientId == b.clientId })
        XCTAssertTrue(n.outgoing().isEmpty)
        n.retry()
        XCTAssertEqual(n.outgoing().count, 1)
    }

    func testFollowsAFrameTheComputerKnowsUnderAnotherId() throws {
        var n = try notebook()
        let f = try XCTUnwrap(n.quickShot(rollId: 5, at: now))
        XCTAssertNil(n.setPhoto("a.jpg", for: f.clientId))
        let first = n.changes[0].id
        n.edit(f, in: n.library.loaded[0], ["notes": .string("x")])
        n.received([PushResult(id: first, ok: true, clientId: "other")])
        XCTAssertEqual(n.changes[0].fields["client_id"], .string("other"))
        XCTAssertEqual(n.waitingPhotos, ["other"])
        XCTAssertEqual(n.library.loaded[0].shots.last?.notes, "x")
    }

    func testPhotosAreKeptUntilSentAndTheRollIsDone() throws {
        var n = try notebook()
        let f = n.library.loaded[0].shots[0]
        _ = n.setPhoto("a.jpg", for: f.clientId)
        XCTAssertEqual(n.setPhoto("b.jpg", for: f.clientId), "a.jpg")
        n.uploaded(f.clientId, file: "a.jpg")
        XCTAssertEqual(n.waitingPhotos, [f.clientId], "the newer photo still has to go")
        n.uploaded(f.clientId, file: "b.jpg")
        XCTAssertEqual(n.refresh(try Wire.decoder.decode(Library.self, from: Self.state), at: now), [])
        var done = Library(); done.cameras = []
        XCTAssertEqual(n.refresh(done, at: now), ["b.jpg"])
    }

    func testDeletingAFrameLoggedOnTheComputer() throws {
        var n = try notebook()
        XCTAssertNil(n.delete(n.library.loaded[0].shots[0], in: n.library.loaded[0]))
        XCTAssertTrue(n.library.loaded[0].shots.isEmpty)
        XCTAssertEqual(n.library.loaded[0].nextNumber, 1)
    }

    func testASavedNotebookReadsBack() throws {
        var n = try notebook()
        n.quickShot(rollId: 5, at: now, lat: 1.5, lng: 2)
        n.purchase(Barcode(code: "4006381333931", stockId: 12, format: "35mm", exposures: 36, pack: 5), stockId: 12, format: "35mm", exposures: 36, boxes: 2, pack: 5, expires: nil, at: now)
        XCTAssertEqual(n.changes.last?.fields["qty"], .int(10))
        XCTAssertEqual(n.library.barcodes.first?.pack, 5)
        let copy = try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n))
        XCTAssertEqual(copy, n)
    }

    /// What a 0.5.0 computer adds.
    func newer() throws -> Notebook {
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: Self.state) as? [String: Any])
        var six = (json["in_stock"] as! [[String: Any]])[0]
        six["storage"] = "fridge"
        var seven = six; seven["id"] = 7
        var eight = six; eight["id"] = 8; eight["expires_on"] = "2026-03-01"
        json["in_stock"] = [six, seven, eight]
        json["developing"] = [[String: Any]]()
        json["parked"] = [[String: Any]]()
        json["labs"] = ["Hillvale"]
        json["low"] = [["stock_id": 12, "stock": "Ilford HP5 Plus", "format": "120", "left": 1]]
        json["stats"] = [["year": "2026", "months": [["month": 1, "rolls": 2, "frames": 72]], "totals": ["rolls": 2, "frames": 72, "cost_cents": 5000, "cost_per_frame_cents": 69],
                          "films": [["id": 12, "name": "Ilford HP5 Plus", "count": 2]], "cameras": [[String: Any]](), "lenses": [[String: Any]]()]]
        var n = Notebook()
        _ = n.refresh(try Wire.decoder.decode(Library.self, from: JSONSerialization.data(withJSONObject: json)), at: now)
        return n
    }

    func testWhatAnEarlierVersionSavedStillReads() throws {
        // Nothing the phone saved before may become unreadable, or unsent shots are lost.
        var old = try notebook()
        old.quickShot(rollId: 5, at: now)
        XCTAssertFalse(old.library.canManageStock)
        let saved = try XCTUnwrap(String(data: JSONEncoder().encode(old), encoding: .utf8))
        for key in ["developing", "parked", "stats", "labs", "low", "storage", "sentOn", "serial", "archived", "focus", "exposureMode", "apertures", "formats", "relay", "at"] { XCTAssertFalse(saved.contains("\"\(key)\""), key) }
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: Data(saved.utf8)).unsent, 1)
        old.finish(old.library.loaded[0], at: now)
        XCTAssertNil(old.library.developing)
    }

    func testStockIsGroupedMovedAndRemoved() throws {
        var n = try newer()
        var g = try XCTUnwrap(StockGroup.all(n.library.inStock).first)
        XCTAssertEqual(g.rolls.count, 3)
        XCTAssertEqual(g.lots.map { $0.rolls.map(\.id) }, [[8], [6, 7]], "the soonest to expire comes first")
        n.restock([g.lots[1].rolls[0]], storage: "freezer", expires: "2027-02-01")
        XCTAssertEqual(n.changes.count, 1)
        XCTAssertEqual(n.changes[0].fields["storage"], .string("freezer"))
        XCTAssertNil(n.changes[0].fields["expires_on"], "only what changed is sent")
        n.restock(n.library.inStock, storage: "freezer", expires: nil)
        XCTAssertEqual(n.library.inStock.map(\.storage), ["freezer", "freezer", "freezer"])
        XCTAssertEqual(n.changes.last?.fields["expires_on"], .null)
        n.remove([n.library.inStock[0]])
        g = try XCTUnwrap(StockGroup.all(n.library.inStock).first)
        XCTAssertEqual(g.lots.map(\.rolls.count), [2])
        XCTAssertEqual(n.library.stats?.first?.totals.costPerFrameCents, 69)
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n)), n)
    }

    func testARollMovesBetweenStorageAndACamera() throws {
        var n = try newer()
        let xa = n.library.cameras[1]
        XCTAssertEqual(n.library.emptyCameras(for: n.library.inStock[0]).map(\.id), [2], "the Leica has film in it")
        n.load(n.library.inStock[0], into: xa, iso: 400, at: now)
        n.unload(try XCTUnwrap(n.library.roll(in: xa)), unused: true, storage: "shelf")
        XCTAssertEqual(n.library.inStock.last?.storage, "shelf")
        XCTAssertNil(n.library.inStock.last?.cameraId)
        XCTAssertNil(n.library.roll(in: xa))

        let shot = n.library.loaded[0]
        _ = n.setPhoto("a.jpg", for: shot.shots[0].clientId)
        n.unload(shot, unused: true, storage: "fridge")
        XCTAssertEqual(n.changes.last?.fields["to"], .string("parked"), "a roll with frames never goes back to stock")
        let parked = try XCTUnwrap(n.library.parked?.first)
        XCTAssertEqual(parked.shots.count, 1)
        n.reload(parked, into: xa, at: now)
        XCTAssertEqual(n.library.roll(in: xa)?.id, shot.id)
        XCTAssertEqual(n.library.parked, [])
        n.quickShot(rollId: shot.id, at: now)
        XCTAssertEqual(n.library.roll(in: xa)?.shots.map(\.number), [1, 2], "logging carries on")
    }

    func testArchivedGearLeavesTheListsButKeepsItsName() throws {
        var n = try newer()
        n.setArchived(true, .lenses, 7)
        n.setSerial("X9", .lenses, 7)
        n.setArchived(true, .cameras, 2)
        let lib = n.library
        XCTAssertEqual(lib.lensesInUse().count, 0)
        XCTAssertEqual(lib.lensesInUse(including: 7).map(\.serial), ["X9"])
        XCTAssertEqual(lib.lens(7)?.name, "50mm f/2")
        XCTAssertEqual(lib.camerasInUse.map(\.id), [1])
        n.finish(lib.loaded[0], at: now)
        n.load(n.library.inStock[0], into: n.library.cameras[0], iso: 400, at: now)
        XCTAssertNil(Notebook.carried(n.library.loaded[0], in: n.library).lensId, "a new roll doesn't start with an archived lens")
        n.setArchived(false, .cameras, 2)
        XCTAssertEqual(n.library.camerasInUse.count, 2)
    }

    func testTwoOfTheSameAreToldApart() {
        var lib = Library()
        lib.cameras = [Camera(id: 1, name: "XA", format: "35mm", logMode: "frames", serial: "A1"), Camera(id: 2, name: "XA", format: "35mm", logMode: "frames"), Camera(id: 3, name: "M4", format: "35mm", logMode: "frames", serial: "Z")]
        XCTAssertEqual(lib.cameras.map { lib.title($0) }, ["XA (A1)", "XA", "M4"])
    }

    func testARollGoesToTheLabAndBackOffline() throws {
        var n = try newer()
        n.finish(n.library.loaded[0], at: now)
        var r = try XCTUnwrap(n.library.developing?.first)
        XCTAssertEqual(r.status, "exposed")
        n.sendToLab(r, lab: "Hillvale", day: "2026-12-22")
        r = try XCTUnwrap(n.library.developing?.first)
        XCTAssertEqual([r.status, r.lab, r.sentOn], ["at_lab", "Hillvale", "2026-12-22"])
        n.developed(r, lab: r.lab, cents: 1800, day: "2026-12-29")
        XCTAssertEqual(n.library.developing?.first?.status, "developed")
        XCTAssertEqual(n.changes.last?.fields["dev_cost_cents"], .int(1800))
        XCTAssertEqual(n.changes.map(\.kind), [.finish, .status, .status])
    }

    func testFilmAddedOfflineIsListedAsWaiting() throws {
        var n = try newer()
        n.purchase(nil, stockId: 12, format: "120", exposures: 12, boxes: 3, pack: 1, expires: nil, storage: "shelf", cents: 1450, at: now)
        XCTAssertEqual(n.arriving, [Arriving(id: n.changes[0].id, film: "Ilford HP5 Plus", format: "120", rolls: 3, storage: "shelf")])
        n.received([PushResult(id: n.changes[0].id, ok: false, error: "No")])
        XCTAssertTrue(n.arriving.isEmpty, "a refused purchase is on the Sync screen instead")
    }

    func testExpiryAndMoney() {
        XCTAssertEqual(Expiry("2026-12-21", today: "2026-12-22"), .expired)
        XCTAssertEqual(Expiry("2026-12-22", today: "2026-12-22"), .soon)
        XCTAssertEqual(Expiry("2027-06-22", today: "2026-12-22"), .soon)
        XCTAssertEqual(Expiry("2027-06-23", today: "2026-12-22"), .fine)
        XCTAssertEqual(Expiry(nil, today: "2026-12-22"), .fine)
        XCTAssertEqual(Cents.parse("14.50"), 1450)
        XCTAssertEqual(Cents.parse("$14,5"), 1450)
        XCTAssertEqual(Cents.parse("19.99"), 1999)
        XCTAssertNil(Cents.parse(""))
        XCTAssertNil(Cents.parse("1,234.50"), "not guessed at")
        XCTAssertNil(Cents.parse("-3"))
    }

    func testPairingLinksAndBarcodes() {
        let f = String(repeating: "ab", count: 32)
        let link = PairingLink("glassine://pair?v=1&h=Lukes-Mac.local%2C192.168.1.4&p=47312&f=\(f)&c=x_y-z")
        XCTAssertEqual(link?.computer.hosts, ["Lukes-Mac.local", "192.168.1.4"])
        XCTAssertEqual(link?.code, "x_y-z")
        XCTAssertEqual(link?.computer.url("192.168.1.4", "/sync/state")?.absoluteString, "https://192.168.1.4:47312/sync/state")
        for bad in ["glassine://roll/2026-001", "https://example.com", "glassine://pair?v=1&h=a@b&p=1&f=\(f)&c=x", "glassine://pair?v=1&h=a&p=1&f=zz&c=x"] { XCTAssertNil(PairingLink(bad)) }
        XCTAssertEqual(BarcodeText.normalise("036000291452"), "0036000291452")
        XCTAssertNil(BarcodeText.normalise("4006381333932"))
    }

    func testScales() {
        XCTAssertEqual(Scales.apertures(widest: 2.8).first, 2.8)
        XCTAssertEqual(Scales.apertures(widest: 1.8, including: 6.3).prefix(2), [1.8, 2])
        XCTAssertTrue(Scales.apertures(widest: nil, including: 6.3).contains(6.3))
        let utc = TimeZone(identifier: "UTC")!
        XCTAssertEqual(LocalTime.string(Date(timeIntervalSince1970: 0), zone: utc), "1970-01-01T00:00:00")
        XCTAssertEqual(LocalTime.date("1970-01-01T00:01:00", zone: utc), Date(timeIntervalSince1970: 60))
    }

    // MARK: Details added after 0.5.0

    func detailed() throws -> Notebook {
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: Self.state) as? [String: Any])
        json["formats"] = [["name": "Minox", "exposures": 50]]
        json["lenses"] = [["id": 7, "name": "50mm f/2", "max_aperture": 2, "apertures": "2,2.9,4.5"]]
        json["relay"] = ["url": "https://example.com/film/glassine-relay.php", "key": "k"]
        json["at"] = 1000
        var n = Notebook()
        _ = n.refresh(try Wire.decoder.decode(Library.self, from: JSONSerialization.data(withJSONObject: json)), at: now)
        return n
    }

    func testDoubleExposuresFocusAndOwnStops() throws {
        XCTAssertFalse(try notebook().library.canLogDetails)
        var n = try detailed()
        XCTAssertTrue(n.library.canLogDetails)
        XCTAssertEqual(Scales.apertures(for: n.library.lenses[0], including: 8, halfStops: true), [2, 2.9, 4.5, 8])
        let roll = n.library.loaded[0], frame = roll.shots[0]
        n.edit(frame, in: roll, ["focus": .string("1.5"), "exposure_mode": .string("manual")])
        var e = ExtraExposure(lensId: 7, aperture: 4.5, shutter: "1/30")
        n.save(e, of: frame, in: roll, at: now)
        e.focus = "inf"
        n.save(e, of: frame, in: roll)
        n.save(ExtraExposure(aperture: 8), of: frame, in: roll)
        var shown = n.library.loaded[0].shots[0]
        XCTAssertEqual([shown.focus, shown.exposureMode], ["1.5", "manual"])
        XCTAssertEqual(shown.exposures?.map(\.aperture), [4.5, 8])
        XCTAssertEqual(shown.exposures?[0].focus, "inf")
        XCTAssertEqual(n.library.loaded[0].nextNumber, 2, "still one frame")
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n)), n)
        n.delete(e, of: frame, in: roll)
        shown = n.library.loaded[0].shots[0]
        XCTAssertEqual(shown.exposures?.count, 1)
        for ok in ["", "1.5", "0,7", ".5", "∞"] { XCTAssertTrue(Focus.isValid(ok), ok) }
        for bad in ["far", "0", "1.5 m", "-1", "99999"] { XCTAssertFalse(Focus.isValid(bad), bad) }
        XCTAssertEqual([Focus.stored("∞"), Focus.stored("0,7"), Focus.stored(" ")], ["inf", "0.7", nil])
    }

    func testCloudMessages() throws {
        var n = try detailed()
        XCTAssertEqual(n.library.relay?.host, "example.com")
        XCTAssertTrue(n.letter().isEmpty)
        let a = try XCTUnwrap(n.quickShot(rollId: 5, at: now)), b = try XCTUnwrap(n.quickShot(rollId: 5, at: now))
        _ = n.setPhoto("one.jpg", for: a.clientId)
        let letter = n.letter()
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: letter.encoded(id: "m1")) as? [String: Any])
        XCTAssertEqual(sent["id"] as? String, "m1")
        XCTAssertEqual((sent["ops"] as? [[String: Any]])?.map { $0["client_id"] as? String }, [a.clientId, b.clientId])
        XCTAssertEqual((sent["photos"] as? [[String: String]]), [["client_id": a.clientId, "file": "one.jpg"]])

        // An older copy than the last sync on Wi-Fi is ignored, but its answers count.
        let ids = n.changes.map(\.id)
        func answer(_ at: Int, _ extra: String) throws -> Answer { try Wire.decoder.decode(Answer.self, from: Data(#"{"at":\#(at),\#(extra)}"#.utf8)) }
        let empty = #""state":{"cameras":[],"lenses":[],"stocks":[],"barcodes":[],"loaded":[],"in_stock":[]}"#
        _ = n.read(try answer(900, #""results":[{"id":"\#(ids[0])","ok":true},{"id":"\#(ids[1])","ok":false,"error":"No"}],"photos":[{"file":"one.jpg","ok":true}],\#(empty)"#))
        XCTAssertEqual([n.waiting.count, n.refused.count, n.waitingPhotos.count], [0, 1, 0])
        XCTAssertEqual(n.library.cameras.count, 2)
        XCTAssertEqual(n.read(try answer(2000, empty)), ["one.jpg"], "a sent photo whose roll is gone")
        XCTAssertEqual(n.library.cameras.count, 0)
        XCTAssertEqual(n.syncedAt, Date(timeIntervalSince1970: 2))

        n = try detailed()
        _ = n.read(try answer(3000, #""off":true"#))
        XCTAssertNil(n.library.relay)
        XCTAssertEqual(n.library.cameras.count, 2, "only the relay goes")
    }

    #if canImport(CryptoKit)
    func testReadsWhatTheComputerEncrypts() throws {
        // Made by server/src/sync/box.js with the token "phone-token".
        let box = CloudBox(token: "phone-token")
        XCTAssertEqual(box.id, "93e9af0855af56bcf88db6462c21b982")
        let sealed = try XCTUnwrap(Data(base64Encoded: "pxMbTHC7GWWpIPFPotpGa5xqDy/2RSx4I3u+PwwahNUBRpcANLrLR0Krsp+5aUir22ek"))
        XCTAssertEqual(String(data: try box.open(sealed, name: "computer"), encoding: .utf8), "hello from the computer")
        XCTAssertThrowsError(try box.open(sealed, name: "phone"))
        XCTAssertEqual(try box.open(box.seal(Data("hi".utf8), name: "phone"), name: "phone"), Data("hi".utf8))
    }
    #endif
}
