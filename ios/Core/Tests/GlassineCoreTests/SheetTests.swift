import XCTest
@testable import GlassineCore

final class SheetTests: XCTestCase {
    // As the computer sends it.
    let json = Data(#"{"roll":{"id":7,"stock_id":3,"code":"2026-001","format":"35mm","status":"scanned","loaded_on":null,"scanned_on":"2026-12-24","film":"Ilford HP5 Plus","box_iso":400,"shot_iso":800,"camera":"Leica M4","frames":2,"marked":1,"width_mm":null,"height_mm":null},"frames":[{"id":11,"number":1,"aperture":4,"shutter":"1/125","assumed":null,"notes":null,"rating":null,"flag":null,"marks_at":5,"lens":"50mm f/2","scan_id":21,"marks":[{"c":"red","t":"pen","w":0.02,"p":[[0.1,0.2,0.5],[0.4,0.3,1]]}],"version":"abc"},{"id":12,"number":2,"aperture":null,"shutter":null,"assumed":null,"notes":"x","rating":3,"flag":-1,"marks_at":null,"lens":null,"scan_id":22,"marks":[],"version":null}]}"#.utf8)
    func book() throws -> SheetBook {
        var b = SheetBook()
        let s = try Wire.decoder.decode(Sheet.self, from: json)
        b.take([s.roll]); b.take(s)
        return b
    }
    let line = Mark(.white, width: 0.01, line: [.init(0, 0), .init(0.5, 0.5)])

    func testReadsTheComputersSheet() throws {
        let s = try XCTUnwrap(book().sheets[7])
        XCTAssertEqual(s.frames[0].marks, [Mark(.red, width: 0.02, line: [.init(0.1, 0.2, 0.5), .init(0.4, 0.3)])])
        XCTAssertEqual([s.frames[1].flag, s.frames[1].rating, s.frames[1].scanId], [-1, 3, 22])
        XCTAssertNil(s.frames[1].version)
    }

    func testOnlyTheLastMarksAreSentInTheComputersFormat() throws {
        var b = try book()
        b.mark(7, frame: 11, [line], at: Date(timeIntervalSince1970: 1))
        let first = b.outgoing()
        b.mark(7, frame: 11, [], at: Date(timeIntervalSince1970: 2))
        b.received([PushResult(id: first[0].id, ok: true)])
        XCTAssertEqual(b.waiting.count, 1, "the answer was for the earlier marks")
        b.mark(7, frame: 11, [line], at: Date(timeIntervalSince1970: 3))
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: SheetBook.message(b.outgoing())) as? [String: [[String: Any]]])["ops"]![0]
        XCTAssertEqual(sent["type"] as? String, "marks")
        XCTAssertEqual([sent["roll_id"], sent["stock_id"], sent["frame_id"], sent["at"]] as? [Int], [7, 3, 11, 3000])
        XCTAssertEqual(sent["roll_code"] as? String, "2026-001")
        let m = try XCTUnwrap(sent["marks"] as? [[String: Any]])[0]
        XCTAssertEqual([m["c"], m["t"]] as? [String], ["white", "pen"])
        XCTAssertEqual(m["p"] as? [[Double]], [[0, 0, 1], [0.5, 0.5, 1]])
        XCTAssertNil(sent["rating"])
        b.received([PushResult(id: b.outgoing()[0].id, ok: true)])
        XCTAssertTrue(b.changes.isEmpty)
    }

    func testStarsAndPicksTravelTogetherAndSurviveARefresh() throws {
        var b = try book()
        b.rate(7, frame: 12, stars: 5)
        b.flag(7, frame: 12, 1)
        b.mark(7, frame: 12, [line], at: .now)
        XCTAssertEqual(b.changes.count, 2)
        b.take(try Wire.decoder.decode(Sheet.self, from: json))
        let f = try XCTUnwrap(b.sheets[7]?.frames[1])
        XCTAssertEqual([f.rating, f.flag, f.marks.count], [5, 1, 1])
        // Saved and opened again, before syncing.
        var again = try JSONDecoder().decode(SheetBook.self, from: JSONEncoder().encode(b))
        XCTAssertEqual(again.changes, b.changes)
        again.received(again.changes.map { PushResult(id: $0.id, ok: false, error: "no") })
        XCTAssertEqual([again.waiting.count, again.refused.count], [0, 2])
        again.retry()
        XCTAssertEqual(again.waiting.count, 2)
    }

    func testMarksAreSentInPartsThatFit() throws {
        var b = try book()
        let long = Mark(.red, width: 0.01, line: (0..<20000).map { Mark.Point(Double($0 % 2), 0) })
        for f in [11, 12] { b.mark(7, frame: f, [long], at: .now) }
        XCTAssertEqual(b.outgoing().map(\.frameId), [11])
        XCTAssertLessThan(try SheetBook.message(b.outgoing()).count, 1_000_000)
    }

    func testARollWithChangesWaitingIsKept() throws {
        var b = try book()
        b.mark(7, frame: 11, [line], at: .now)
        XCTAssertEqual(b.take([]), [])
        XCTAssertNotNil(b.sheets[7])
        b = try book()
        XCTAssertEqual(b.take([]), [7])
        XCTAssertNil(b.sheets[7])
    }

    func testTheEraserTouchesLinesAndCropSides() {
        XCTAssertTrue(line.isTouched(x: 0.25, y: 0.26, radius: 0.01))
        XCTAssertFalse(line.isTouched(x: 0.25, y: 0.4, radius: 0.01))
        let crop = Mark(.red, width: 0.01, crop: .init(0.1, 0.1), .init(0.9, 0.6))
        XCTAssertTrue(crop.isTouched(x: 0.9, y: 0.3, radius: 0.01))
        XCTAssertFalse(crop.isTouched(x: 0.5, y: 0.3, radius: 0.01), "inside a crop, not on it")
        XCTAssertTrue(Mark(.red, width: 0.02, line: [.init(0.5, 0.5)]).isTouched(x: 0.505, y: 0.5, radius: 0))
        let dense: [Mark.Point] = (0...100).map { Mark.Point(Double($0) / 10000, 0) }
        let kept = Mark(.red, width: 0.02, line: dense).points
        XCTAssertEqual(kept.last?.x, 0.01)
        XCTAssertLessThan(kept.count, 10)
    }

    func testAPointStaysOnThePictureAtAnySize() {
        // A portrait picture in a landscape cell, and the same picture opened large.
        let r = 2.0 / 3.0, narrow: Double = 100 * r
        let small = Fitted(ratio: r, x: 10, y: 20, width: 150, height: 100), large = Fitted(ratio: r, x: 0, y: 0, width: 800, height: 900)
        XCTAssertEqual(small.x, 10 + (150 - narrow) / 2, accuracy: 1e-9)
        let p = small.point(small.x + small.width / 2, small.y + small.height)
        let at = large.place(p)
        XCTAssertEqual(at.x, 400, accuracy: 0.1)
        XCTAssertEqual(at.y, 900, accuracy: 0.1)
    }
}
