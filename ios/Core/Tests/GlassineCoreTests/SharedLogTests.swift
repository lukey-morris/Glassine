import XCTest
@testable import GlassineCore

final class SharedLogTests: XCTestCase {
    private struct Case: Decodable {
        struct Shown: Decodable { var items: [String: Item], into: [String: String], settled: [String: Fields] }
        struct Change: Decodable { var local: [String: Item], gone: [String], at: Double }
        var logs: [SharedLog.File], joined: [String: SharedLog.File.Entry], view: Shown, change: Change, changed: [String: SharedLog.File.Entry]
    }

    /// The desktop app's own results, so all three apps show the same log.
    func testAgreesWithTheComputer() throws {
        let file = URL(filePath: ProcessInfo.processInfo.environment["SYNC_CASES"] ?? #filePath.replacingOccurrences(of: "ios/Core/Tests/GlassineCoreTests/SharedLogTests.swift", with: "scripts/sync-cases.json"))
        for (n, c) in try JSONDecoder().decode([Case].self, from: Data(contentsOf: file)).enumerated() {
            var log = SharedLog(device: "d", name: "d")
            for l in c.logs.reversed() { try log.join(l) }
            XCTAssertEqual(log.file().items, c.joined, "case \(n)")
            let v = log.view()
            for uid in Set(v.items.keys).union(c.view.items.keys) { XCTAssertEqual(v.items[uid], c.view.items[uid], "case \(n), \(uid)") }
            XCTAssertEqual(v.into, c.view.into, "case \(n)")
            XCTAssertEqual(v.settled, c.view.settled, "case \(n)")
            log.note(c.change.local, gone: c.change.gone, at: Date(timeIntervalSince1970: c.change.at / 1000))
            XCTAssertEqual(log.file().items, c.changed, "case \(n)")
            var again = SharedLog(device: "e", name: "e")
            try again.join(JSONDecoder().decode(SharedLog.File.self, from: JSONEncoder().encode(log.file())))
            XCTAssertEqual(again.file().items, c.changed)
        }
    }

    func testANewerVersionStopsIt() throws {
        var log = SharedLog(device: "a", name: "a")
        XCTAssertThrowsError(try log.join(.init(v: 2, device: "b", name: nil, at: nil, devices: nil, items: [:])))
    }
}
