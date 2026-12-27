import XCTest
@testable import GlassineCore

final class CanisterTests: XCTestCase {
    func testEveryMatchedFilmIsInTheList() {
        let matched = Film.all.filter { Canister.isMatched($0.title) }
        XCTAssertEqual(matched.count, 188)
        for f in matched { XCTAssertEqual(Canister(film: f.title).blocks.isEmpty, false, f.title) }
    }

    func testEverythingFitsOnTheLabel() {
        for f in Film.all {
            let c = Canister(film: f.title)
            for b in c.blocks { XCTAssertTrue(b.x >= 9 && b.x + b.width <= 83.01 && b.y >= 25 && b.y + b.height <= 115.01, f.title) }
            for w in c.words { XCTAssertTrue(!w.text.isEmpty && w.size > 2.5, "\(f.title): \(w.text) at \(w.size)") }
        }
    }

    func testAFilmThatIsNotMatched() {
        XCTAssertEqual(Canister(film: "Agfa APX 25").words.map(\.text), ["APX", "25"])
        XCTAssertEqual(Canister(film: "My Own Film").words.map(\.text), ["Own Film"])
        XCTAssertEqual(Canister(film: "My Own Film").blocks.map(\.color), [0xCDD0D6])
        XCTAssertEqual(Canister(film: "Mystery").words.map(\.text), ["Mystery"])
        // The brand's colours, and the range's where the brand has several.
        XCTAssertEqual(Canister(film: "Agfa APX 25").blocks.map(\.color), [0xD8451F])
        XCTAssertEqual(Canister(film: "Kodak Vision3 500T").blocks.map(\.color), [0x1C1C1E, 0xF2B430])
        XCTAssertEqual(Canister(film: "Rollei RPX 25").words.map(\.color), [0xF5D638, 0xF5D638])
        XCTAssertEqual(Canister(film: "Konica Centuria 100").blocks.map(\.color), [0xC8283C, 0x22409A])
        XCTAssertEqual(Canister(film: "Yodica Vega").blocks.first?.fade, 0xD0522C)
        XCTAssertEqual(Canister(film: "Kodak Verichrome Pan").blocks.map(\.color), [0xCDD0D6, 0xF2B430])
    }
}
