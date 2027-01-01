#if DEBUG
import Foundation
import GlassineCore

/// A made-up library for the App Store screenshots (GlassineUITests/StoreScreenshots.swift). Not in the released app.
enum Demo {
    /// Dated from 9:41 today, the time on the screenshots' status bar.
    static func notebook(now: Date = Calendar.current.date(bySettingHour: 9, minute: 41, second: 0, of: .now) ?? .now) -> Notebook {
        var n = Notebook()
        n.start()
        let nikkor = n.addLens("Nikkor 50mm f/1.8", maxAperture: 1.8, serial: nil), wide = n.addLens("Nikkor 28mm f/2.8", maxAperture: 2.8, serial: nil)
        let mamiya80 = n.addLens("Mamiya 80mm f/2.8", maxAperture: 2.8, serial: nil)
        let fm2 = n.addCamera("Nikon FM2", format: "35mm", lensId: nikkor, serial: nil), m645 = n.addCamera("Mamiya 645", format: "120", lensId: mamiya80, serial: nil, backs: true)
        n.addCamera("Olympus XA", format: "35mm", lensId: nil, serial: nil)

        n.change(Extra("Polariser")) // left on, so it shows on the logging screen
        let day = { (ago: Double) in now.addingTimeInterval(-ago * 86400) }
        let text = { (d: Date) in String(LocalTime.string(d).prefix(10)) }
        func buy(_ title: String, _ format: String, _ count: Int, _ cents: Int, _ place: String, expires: Double) {
            guard let f = Film.all.first(where: { $0.title == title }) else { return assertionFailure(title) }
            n.purchase(nil, stockId: n.film(f), format: format, exposures: format == "120" ? 15 : 36, boxes: count, pack: 1, expires: text(day(-expires)), storage: place, cents: cents, own: true, at: day(360))
        }
        buy("Kodak Portra 400", "35mm", 5, 2600, "fridge", expires: 500)
        buy("Kodak Gold 200", "35mm", 6, 1700, "fridge", expires: 420)
        buy("Ilford HP5 Plus", "35mm", 6, 1400, "shelf", expires: 700)
        buy("Kodak Ektar 100", "120", 4, 1900, "fridge", expires: 120)
        buy("Ilford HP5 Plus", "120", 4, 1300, "freezer", expires: 800)

        // Around Melbourne.
        let places = [(-37.8183, 144.9671), (-37.8142, 144.9632), (-37.7963, 144.9614), (-37.8304, 144.9796), (-37.8679, 144.9740)]
        let settings: [(Double, String)] = [(5.6, "1/250"), (8, "1/250"), (2.8, "1/125"), (4, "1/500"), (11, "1/125"), (1.8, "1/60")]
        func shoot(_ film: String, in camera: Int, frames: Int, ago: Double) -> Int? {
            let lib = n.library
            guard let cam = lib.camera(camera), let roll = lib.inStock.first(where: { $0.film == film && $0.format == cam.format }) else { return nil }
            n.load(roll, into: cam, iso: roll.boxIso, at: day(ago))
            for i in 0..<frames {
                let (a, s) = settings[(i * 5 + frames) % settings.count], p = places[(i / 4) % places.count]
                let lens = camera == m645 ? mamiya80 : i % 5 == 3 ? wide : nikkor
                var set: [String: Value] = ["lens_id": .int(lens), "aperture": .double(camera == m645 || lens == wide ? max(a, 2.8) : a), "shutter": .string(s)]
                if camera == fm2, ago < 1 { set["filter"] = .string("Polariser") }
                n.quickShot(rollId: roll.id, set: set,
                            at: day(ago).addingTimeInterval(Double(i) * 540), lat: p.0 + Double(i % 4) * 0.0011, lng: p.1 + Double(i % 3) * 0.0013)
            }
            return roll.id
        }
        func finish(_ id: Int?, ago: Double) -> Roll? {
            guard let id, let r = n.library.roll(id) else { return nil }
            n.finish(r, at: day(ago))
            return n.library.roll(id)
        }
        // Shot, developed and scanned over the year.
        for (film, camera, frames, ago) in [("Kodak Gold 200", fm2, 36, 330.0), ("Ilford HP5 Plus", fm2, 34, 285), ("Kodak Portra 400", fm2, 36, 240), ("Kodak Ektar 100", m645, 15, 200), ("Ilford HP5 Plus", fm2, 36, 160),
                                            ("Kodak Gold 200", fm2, 37, 120), ("Ilford HP5 Plus", m645, 15, 95), ("Kodak Portra 400", fm2, 36, 70)] {
            guard let r = finish(shoot(film, in: camera, frames: frames, ago: ago), ago: ago - 6) else { continue }
            n.developed(r, lab: "Sunny Lab", cents: 1800, day: text(day(ago - 14)))
            if let d = n.library.roll(r.id) { n.scanned(d, day: text(day(ago - 16))) }
        }
        if let r = finish(shoot("Kodak Portra 400", in: fm2, frames: 36, ago: 30), ago: 24) { n.developed(r, lab: "Sunny Lab", cents: 1800, day: text(day(8))) }
        if let r = finish(shoot("Ilford HP5 Plus", in: fm2, frames: 35, ago: 20), ago: 12) { n.sendToLab(r, lab: "Sunny Lab", day: text(day(9))) }
        _ = finish(shoot("Kodak Ektar 100", in: m645, frames: 15, ago: 10), ago: 3)
        _ = shoot("Kodak Gold 200", in: fm2, frames: 14, ago: 0.12)
        _ = shoot("Ilford HP5 Plus", in: m645, frames: 6, ago: 2)
        _ = shoot("Kodak Ektar 100", in: m645, frames: 9, ago: 1)
        if let roll = n.library.loaded.first(where: { $0.cameraId == fm2 }), let last = roll.shots.last { n.edit(last, in: roll, ["notes": .string("Golden light")]) }
        return n
    }
}
#endif
