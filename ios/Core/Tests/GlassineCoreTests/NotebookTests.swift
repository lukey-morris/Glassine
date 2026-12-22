import XCTest
@testable import GlassineCore

final class NotebookTests: XCTestCase {
    // The shape /sync/state really sends.
    static let state = Data(#"""
    {"cameras":[{"id":1,"name":"Leica M4","format":"35mm","default_lens_id":7,"log_mode":"frames"},{"id":2,"name":"XA","format":"35mm","default_lens_id":null,"log_mode":"frames"}],
     "lenses":[{"id":7,"name":"50mm f/2","max_aperture":2}],"stocks":[{"id":12,"name":"Ilford HP5 Plus","box_iso":400}],"barcodes":[],
     "loaded":[{"id":5,"code":"2026-005","stock_id":12,"format":"35mm","exposures":36,"status":"loaded","camera_id":1,"shot_iso":800,"loaded_on":"2026-12-20T09:00:00","expires_on":null,"log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400,
       "frames":[{"id":90,"client_id":null,"number":1,"lens_id":7,"aperture":5.6,"shutter":"1/60","exposure_comp":null,"taken_at":"2026-12-20T10:00:00","lat":null,"lng":null,"filter":null,"notes":null,"assumed":null,"has_photo":0}]}],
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
}
