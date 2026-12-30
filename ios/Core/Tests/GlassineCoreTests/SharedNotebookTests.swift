import XCTest
@testable import GlassineCore

/// Devices that keep one log between them.
final class SharedNotebookTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_797_000_000)
    struct Phone {
        var n = Notebook(), log: SharedLog
        init(_ id: String) { log = SharedLog(device: id, name: id); n.start() }
        mutating func note(_ at: Date) -> Bool { n.note(in: &log, at: at) }
        @discardableResult mutating func take(_ others: [Phone], _ at: Date) throws -> [String] {
            _ = note(at)
            for o in others { try log.join(JSONDecoder().decode(SharedLog.File.self, from: JSONEncoder().encode(o.log.file()))) }
            let files = n.write(log)
            _ = note(at) // what was settled
            return files
        }
    }
    func share(_ a: inout Phone, _ b: inout Phone, _ at: Date) throws {
        _ = a.note(at); _ = b.note(at)
        for i in 1...2 { let s = Double(i); try a.take([b], at + s); try b.take([a], at + s) }
        XCTAssertFalse(a.note(at + 5)); XCTAssertFalse(b.note(at + 5))
        XCTAssertEqual(a.log.file(at: at).items, b.log.file(at: at).items)
        XCTAssertEqual(look(a), look(b))
    }
    /// A library without the ids, which are each device's own.
    func look(_ p: Phone) -> [String] {
        let l = p.n.library
        func shot(_ f: Frame) -> String {
            let extra: [String] = (f.exposures ?? []).map { "\($0.clientId) \($0.shutter ?? "")" }
            let parts: [String] = ["\(f.number)", f.clientId, l.lens(f.lensId)?.name ?? "-", "\(f.aperture ?? 0)", f.notes ?? "", f.filter ?? "", p.n.photos[f.clientId]?.file ?? ""]
            return (parts + extra).joined(separator: "/")
        }
        func rolls(_ all: [Roll]) -> [String] {
            all.map { r in
                let cameras: [String] = (r.segments ?? []).map { "\(l.camera($0.cameraId)?.name ?? "?"):\($0.start)" }
                let parts: [String] = [r.film, r.status, l.camera(r.cameraId)?.name ?? "-", r.back ?? "-", r.storage ?? "-", r.lab ?? "-", r.check ?? "-"]
                return (parts + cameras + r.shots.map(shot)).joined(separator: " ")
            }
        }
        var out: [String] = l.cameras.map { "\($0.name) \(l.lens($0.defaultLensId)?.name ?? "-")" }
        out += l.lenses.map(\.name)
        out += l.stocks.map(\.name)
        for list in [l.loaded, l.parked ?? [], l.developing ?? [], l.inStock] { out += rolls(list) }
        out += p.n.extras.map(\.text)
        return out + (l.labs ?? [])
    }
    func fill(_ p: inout Phone, _ film: String) -> Int {
        let lens = p.n.addLens("Summicron 50", maxAperture: 2, serial: nil), cam = p.n.addCamera("Leica M4", format: "35mm", lensId: lens, serial: nil)
        let stock = p.n.film(Film.all.first { $0.title == film }!)
        p.n.purchase(Barcode(code: "4006381333931", stockId: stock, format: "35mm", exposures: 36, pack: 2), stockId: stock, format: "35mm", exposures: 36, boxes: 1, pack: 2, expires: nil, storage: "Fridge", own: true, at: now)
        p.n.load(p.n.library.inStock[0], into: p.n.library.camera(cam)!, iso: 400, at: now)
        p.n.quickShot(rollId: p.n.library.loaded[0].id, set: ["aperture": .double(8)], at: now)
        return cam
    }

    func testTwoPhonesBecomeOneLog() throws {
        var a = Phone("a"), b = Phone("b")
        a.n.startSharing(); b.n.startSharing()
        _ = fill(&a, "Ilford HP5 Plus")
        let cam = fill(&b, "Kodak Portra 400")
        try share(&a, &b, now + 10)
        XCTAssertEqual([a.n.library.cameras.count, a.n.library.lenses.count, a.n.library.stocks.count, a.n.library.inStock.count, a.n.library.loaded.count, a.n.library.parked!.count], [1, 1, 2, 2, 1, 1])
        XCTAssertNotNil(b.n.library.camera(b.n.current(cam)), "a camera that's on screen is still found")
        XCTAssertEqual(try JSONDecoder().decode(Notebook.self, from: JSONEncoder().encode(a.n)), a.n)

        // Both log on the same roll without seeing each other.
        a.n.quickShot(rollId: a.n.library.loaded[0].id, set: ["filter": .string("Yellow")], at: now + 100)
        b.n.quickShot(rollId: b.n.library.loaded[0].id, at: now + 200)
        let f = b.n.library.loaded[0].shots[1]
        XCTAssertNil(b.n.setPhoto("p.jpg", for: f.clientId))
        b.n.save(ExtraExposure(shutter: "1/60"), of: f, in: b.n.library.loaded[0])
        try share(&a, &b, now + 300)
        XCTAssertEqual(a.n.library.loaded[0].shots.map(\.number), [1, 2, 3])
        XCTAssertEqual(a.n.library.loaded[0].shots[1].filter, "Yellow")
        XCTAssertEqual(a.n.library.loaded[0].shots[2].exposures?.first?.shutter, "1/60")
        XCTAssertEqual(a.n.photos[f.clientId]?.file, "p.jpg")
        XCTAssertEqual(a.n.toCheck.map(\.check), ["2,3"])
        a.n.checked(a.n.toCheck[0])
        a.n.add(Extra("85B"))
        a.n.remove(Extra("Red"))
        try share(&a, &b, now + 400)
        XCTAssertEqual(b.n.toCheck, [])
        XCTAssertEqual(b.n.extras.last?.name, "85B")
        XCTAssertFalse(b.n.extras.contains { $0.name == "Red" })

        // Deleted there, its photo goes here.
        let roll = a.n.library.loaded[0]
        XCTAssertEqual(a.n.delete(roll.shots[2], in: roll), "p.jpg")
        _ = a.note(now + 500)
        XCTAssertEqual(try b.take([a], now + 501), ["p.jpg"])
        try share(&a, &b, now + 510)
        b.n.finish(b.n.library.loaded[0], at: now + 600)
        b.n.sendToLab(b.n.library.developing![0], lab: "Hillvale", day: "2026-12-30")
        try share(&a, &b, now + 700)
        XCTAssertEqual(a.n.library.labs, ["Hillvale"])
        XCTAssertEqual(a.n.library.loaded, [])
    }

    func testAPhoneThatBelongedToAComputer() throws {
        var a = Phone("a"), b = Phone("b")
        a.n.startSharing()
        _ = fill(&a, "Ilford HP5 Plus")
        b.n.paired(with: "f")
        _ = b.n.refresh(Library(), at: now)
        _ = b.n.addLens("Mine", maxAperture: nil, serial: nil)
        XCTAssertFalse(b.n.leaveForSharing(), "it hasn't been sent")
        b.n.received([])
        b.n = Notebook()
        XCTAssertTrue(b.n.leaveForSharing())
        try share(&a, &b, now + 10)
        XCTAssertEqual(b.n.library.loaded.count, 1)
        b.n.stopSharing()
        XCTAssertEqual(b.n.library.loaded.count, 1)
    }
}
