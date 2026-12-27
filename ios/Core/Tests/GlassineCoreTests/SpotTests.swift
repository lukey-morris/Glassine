import XCTest
@testable import GlassineCore

final class SpotTests: XCTestCase {
    private func finished() throws -> Notebook {
        var n = Notebook()
        let frames = [#"{"client_id":"a","number":1,"lat":-37.8072,"lng":144.9708}"#, #"{"client_id":"b","number":2}"#,
                      #"{"client_id":"c","number":3,"lat":-37.8,"lng":144.98,"location":"Fitzroy","place_point":1}"#, #"{"client_id":"d","number":4,"lat":-37.8059,"lng":144.9722}"#]
        let json = #"{"cameras":[],"lenses":[],"stocks":[],"barcodes":[],"loaded":[],"in_stock":[],"developing":[{"id":5,"code":"2026-005","stock_id":12,"format":"35mm","status":"at_lab","log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400,"frames":[\#(frames.joined(separator: ","))]}]}"#
        _ = n.refresh(try Wire.decoder.decode(Library.self, from: Data(json.utf8)), at: .now)
        return n
    }

    func testReadsAndMeasures() {
        let a = Spot(lat: -37.8162, lng: 144.9612), b = Spot(lat: -37.8060, lng: 144.9710)
        XCTAssertEqual(a.text, "37.81620° S, 144.96120° E")
        XCTAssertEqual(Spot(lat: 51.5, lng: -0.12).text, "51.50000° N, 0.12000° W")
        XCTAssertEqual(a.metres(to: b), 1423, accuracy: 5)
        XCTAssertEqual(a.metres(to: a), 0)
        XCTAssertEqual(Spot(lat: 1.00000049, lng: 2), Spot(lat: 1, lng: 2))
    }

    func testMovesAndRemovesALocationOnAFinishedRoll() throws {
        var n = try finished()
        func roll() -> Roll { n.library.developing![0] }
        func shot(_ i: Int) -> Frame { roll().shots[i] }
        XCTAssertEqual(roll().neighbour(of: shot(1))?.number, 1)
        XCTAssertEqual(roll().neighbour(of: shot(3))?.number, 1, "not the middle of a suburb")
        XCTAssertEqual(roll().neighbour(of: shot(0))?.number, 4)

        n.edit(shot(2), in: roll(), ["lat": .double(-37.81), "lng": .double(144.96)])
        XCTAssertEqual(shot(2).exactSpot, Spot(lat: -37.81, lng: 144.96), "it's the spot itself now")
        n.edit(shot(3), in: roll(), ["lat": .null, "lng": .null])
        XCTAssertNil(shot(3).spot)
        XCTAssertEqual(n.changes.map(\.kind), [.frame, .frame])
        XCTAssertEqual(n.changes.last?.fields["lat"], .null, "the computer is told")
    }
}
