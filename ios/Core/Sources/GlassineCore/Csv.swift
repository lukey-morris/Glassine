import Foundation

/// The shot log as a spreadsheet: one line for every exposure. The desktop app writes the same columns (server/src/csv.js),
/// with the ones only it knows (rating, flag and scans) before the serial numbers.
public enum ShotLog {
    static let columns = ["Roll", "Film", "Film type", "Process", "Box ISO", "Shot at ISO", "Format", "Camera", "Lens", "Frame", "Exposure", "Taken",
                          "Aperture", "Shutter", "Exposure compensation", "Exposure mode", "Focus distance (m)", "Filter", "Place", "Latitude", "Longitude", "Notes", "Carried over",
                          "Loaded", "Finished", "Lab", "Sent to lab", "Developed", "Scanned", "Camera serial", "Lens serial"]
    private static let types = ["bw": "Black and white", "colour_neg": "Colour negative", "slide": "Slide"]
    private static let formats = ["sheet": "Sheet", "half_frame": "Half frame"]
    private static let modes = ["manual": "Manual", "program": "Program", "aperture": "Aperture priority", "shutter": "Shutter priority"]
    private static let fields = ["lens_id": "lens"]

    /// Every roll that has been in a camera, oldest first.
    public static func rolls(in lib: Library) -> [Roll] {
        (lib.loaded + (lib.parked ?? []) + (lib.developing ?? [])).sorted { ($0.loadedOn ?? "", $0.id) < ($1.loadedOn ?? "", $1.id) }
    }

    /// A roll without frames still gets a line.
    public static func csv(_ rolls: [Roll], in lib: Library) -> String {
        var lines = [columns]
        for r in rolls {
            let stock = lib.stocks.first { $0.id == r.stockId }, film = Film.all.first { $0.title == r.film }
            let about = [r.code ?? "", words(r.film), types[stock?.type ?? film?.type ?? ""] ?? "", stock?.process ?? film?.process ?? "", String(r.boxIso), String(r.shotIso ?? r.boxIso), words(formats[r.format] ?? r.format)]
            let dates = [day(r.loadedOn), day(r.finishedOn), r.lab == "home" ? "Home" : words(r.lab), day(r.sentOn), day(r.returnedOn), day(r.scannedOn)]
            let usual = lib.camera(r.cameraId ?? r.segments?.last?.cameraId)
            if r.shots.isEmpty { lines.append(about + [words(usual?.name)] + Array(repeating: "", count: 15) + dates + [words(usual?.serial), ""]) }
            for f in r.shots {
                let camera = lib.camera(r.segments?.last { $0.start <= f.number }?.cameraId ?? r.cameraId)
                let first = ExtraExposure(f), all = [first] + (f.exposures ?? [])
                for (i, e) in all.enumerated() {
                    // Frames without a lens of their own were shot with the camera's usual one.
                    let lens = lib.lens(e.lensId ?? f.lensId ?? camera?.defaultLensId)
                    let assumed = i == 0 ? (f.assumed ?? "").split(separator: ",").map { fields[String($0)] ?? String($0) }.joined(separator: ", ") : ""
                    var line = about
                    line += [words(camera?.name), words(lens?.name), String(f.number), String(i + 1), String((f.takenAt ?? "").replacingOccurrences(of: "T", with: " ").prefix(16))]
                    line += [number(e.aperture), shutter(e.shutter), i == 0 ? number(f.exposureComp) : "", modes[e.exposureMode ?? ""] ?? "", e.focus == "inf" ? "∞" : e.focus ?? ""]
                    line += [words(e.filter), words(f.location), number(f.lat), number(f.lng), words(e.notes), assumed]
                    lines.append(line + dates + [words(camera?.serial), words(lens?.serial)])
                }
            }
        }
        // The mark at the start tells Excel the file is UTF-8, so names with accents survive.
        return "\u{feff}" + lines.map { $0.map(cell).joined(separator: ",") + "\r\n" }.joined()
    }

    /// With its unit, because a spreadsheet reads a bare 1/8 as the first of August.
    private static func shutter(_ s: String?) -> String {
        var v = (s ?? "").trimmingCharacters(in: .whitespaces)
        if let last = v.last, "″\"sS".contains(last) { v = v.dropLast().trimmingCharacters(in: .whitespaces) }
        return !v.isEmpty && v.allSatisfy { "0123456789./".contains($0) } ? "\(v) s" : v
    }
    private static func number(_ n: Double?) -> String { n.map { Int(exactly: $0).map(String.init) ?? String($0) } ?? "" }
    private static func day(_ s: String?) -> String { String((s ?? "").prefix(10)) }
    /// Words someone typed. A spreadsheet would run a note that starts like a formula, such as "-1 stop".
    private static func words(_ s: String?) -> String { s?.first.map { "=+-@\t\r".contains($0) } == true ? "'" + s! : s ?? "" }
    private static func cell(_ s: String) -> String {
        s.unicodeScalars.contains { "\",\r\n".unicodeScalars.contains($0) } || s != s.trimmingCharacters(in: .whitespacesAndNewlines) ? "\"" + s.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : s
    }
}

private extension ExtraExposure {
    /// The frame's own exposure.
    init(_ f: Frame) {
        self.init(clientId: f.clientId, lensId: f.lensId, aperture: f.aperture, shutter: f.shutter)
        focus = f.focus; exposureMode = f.exposureMode; filter = f.filter; notes = f.notes
    }
}
