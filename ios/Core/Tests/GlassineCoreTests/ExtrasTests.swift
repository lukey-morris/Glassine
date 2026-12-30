import XCTest
@testable import GlassineCore

/// Filters and accessories chosen while logging.
final class ExtrasTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_797_000_000)

    func camera(backs: Bool = false, rolls: Int = 1) -> (Notebook, [Int]) {
        var n = Notebook()
        n.start()
        let cam = n.addCamera("Hasselblad 500C/M", format: "120", lensId: nil, serial: nil, backs: backs)
        let film = n.film(Film.all.first { $0.title == "Ilford HP5 Plus" }!)
        n.purchase(nil, stockId: film, format: "120", exposures: 12, boxes: rolls + 1, pack: 1, expires: nil, own: true, at: now)
        let ids = (0..<rolls).map { i in
            let r = n.library.inStock[0]
            n.load(r, into: n.library.camera(cam)!, iso: 400, at: now.addingTimeInterval(Double(i)))
            return r.id
        }
        return (n, ids)
    }
    func on(_ n: Notebook, _ id: Int) -> String? { n.extrasOn(n.library.roll(id)!, in: n.library) }

    func testAFilterStaysOnAndAFlashComesOff() throws {
        var (n, ids) = camera()
        let id = ids[0]
        XCTAssertNil(on(n, id))
        let f = try XCTUnwrap(n.quickShot(rollId: id, set: ["filter": .string("Yellow, Flash 1/4")], at: now))
        XCTAssertEqual(f.filter, "Yellow, Flash 1/4")
        XCTAssertFalse(f.isAssumed("filter"))
        XCTAssertEqual(on(n, id), "Yellow")
        XCTAssertTrue(n.take(WaitingShot(id: "w", rollId: id, takenAt: "2026-12-30T10:00:00", at: now)))
        XCTAssertEqual(n.library.roll(id)?.shots.last?.filter, "Yellow", "a widget's shot has it too")
        n.quickShot(rollId: id, set: ["filter": .null], at: now)
        XCTAssertNil(n.library.roll(id)?.shots.last?.filter)
        XCTAssertNil(on(n, id), "taken off, it stays off")
    }

    func testEachOneRemembersHowLongItStays() {
        var (n, ids) = camera()
        n.quickShot(rollId: ids[0], set: ["filter": .string("Red, Extension tube")], at: now)
        XCTAssertEqual(on(n, ids[0]), "Red")
        var tube = n.extras.first { $0.name == "Extension tube" }!, red = n.extras.first { $0.name == "Red" }!
        (tube.once, red.once) = (false, true)
        n.change(tube); n.change(red)
        XCTAssertEqual(on(n, ids[0]), "Extension tube")
    }

    func testTheFilterFollowsTheCameraAcrossBacks() {
        var (n, ids) = camera(backs: true, rolls: 2)
        n.quickShot(rollId: ids[0], set: ["filter": .string("Yellow")], at: now.addingTimeInterval(60))
        XCTAssertEqual(on(n, ids[1]), "Yellow")
        n.quickShot(rollId: ids[1], set: ["filter": .null], at: now.addingTimeInterval(120))
        XCTAssertNil(on(n, ids[0]))
    }

    func testTheList() throws {
        var n = Notebook()
        XCTAssertTrue(n.add(Extra(" 85B,  warm ")))
        XCTAssertEqual(n.extras.last?.name, "85B warm")
        XCTAssertFalse(n.add(Extra("85b warm")))
        XCTAssertFalse(n.add(Extra("yellow")))
        XCTAssertFalse(n.add(Extra(" , ")))
        n = try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(n))
        XCTAssertEqual(n.extras.count, Extras.starter.count + 1)
        n.remove(n.extras[0])
        XCTAssertFalse(n.extras.contains { $0.name == "Yellow" })
        let saved = #"{"synced":{"cameras":[],"lenses":[],"stocks":[],"barcodes":[],"loaded":[],"inStock":[]},"changes":[],"photos":{}}"#
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: Data(saved.utf8)).extras, Extras.starter, "a copy saved by an earlier version still opens")
    }

    func testWritingItOnAFrame() {
        let list = Extras.starter, yellow = list[0]
        var flash = list.first { $0.hasPower }!
        flash.power = "1/4"
        var t = Extras.adding(yellow, to: nil)
        t = Extras.adding(flash, to: t)
        XCTAssertEqual(t, "Yellow, Flash 1/4")
        XCTAssertTrue(Extras.isOn(flash, in: t))
        XCTAssertEqual(Extras.power(in: t, of: flash), "1/4")
        XCTAssertEqual(Extras.power(in: "Flash", of: flash), "")
        flash.power = " 1/8, bounced"
        XCTAssertEqual(Extras.setting(flash, in: "Flash 1/4, Yellow"), "Flash 1/8 bounced, Yellow")
        XCTAssertEqual(Extras.once(t, list: list), ["Flash 1/4"])
        XCTAssertEqual(Extras.removing(flash, from: t), "Yellow")
        XCTAssertNil(Extras.removing(yellow, from: "yellow"))
        XCTAssertFalse(Extras.isOn(list[5], in: "ND grad"), "ND isn't ND grad")
        XCTAssertEqual(Extras.others(in: "Wratten 25, Yellow", list: list), ["Wratten 25"], "one typed before there was a list is kept")
    }
}
