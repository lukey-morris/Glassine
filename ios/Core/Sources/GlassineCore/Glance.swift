import Foundation

/// What the widgets and Siri know about a loaded roll.
public struct GlanceRoll: Codable, Identifiable, Equatable, Sendable {
    public var id: Int
    public var cameraId: Int
    public var camera: String
    public var film: String
    public var shots: Int
    public var exposures: Int?
    /// What the next shot carries over.
    public var aperture: Double?
    public var shutter: String?
    public var lens: String?
    /// Missing from a summary written before 1.3.
    public var format: String?
    /// The film back it's in, when the camera takes them.
    public var back: String?
    /// "Hasselblad 500C/M, back B"
    public var place: String { back.map { "\(camera), back \($0)" } ?? camera }

    public init(id: Int, cameraId: Int, camera: String, film: String, shots: Int, exposures: Int? = nil, aperture: Double? = nil, shutter: String? = nil, lens: String? = nil, format: String? = nil, back: String? = nil) {
        self.id = id; self.cameraId = cameraId; self.camera = camera; self.film = film; self.shots = shots; self.exposures = exposures
        self.aperture = aperture; self.shutter = shutter; self.lens = lens; self.format = format; self.back = back
    }
}

/// A shot logged outside the app, until the app opens and takes it in. Its id becomes the frame's.
public struct WaitingShot: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var rollId: Int
    /// The clock time where it was taken, as the frame keeps it.
    public var takenAt: String
    public var at: Date
}

extension Library {
    /// The rolls that can be logged from a widget, the one used last first.
    public var glance: [GlanceRoll] {
        let rolls = loaded.compactMap { r in camera(r.cameraId).map { (r, $0) } }.filter { $0.0.logMode != "roll_only" }
        return rolls.sorted { $0.0.used > $1.0.used }.map { r, c in
            let next = Notebook.carried(r, in: self)
            return GlanceRoll(id: r.id, cameraId: c.id, camera: title(c), film: r.film, shots: r.nextNumber - 1, exposures: r.exposures,
                              aperture: next.aperture, shutter: next.shutter, lens: lens(next.lensId)?.name, format: r.format, back: r.back)
        }
    }
}

/// The folder the app shares with its widgets. Only the app writes the glance, and every waiting shot is a file of its own,
/// so neither can undo what the other wrote. The notebook itself stays in the app.
public struct Shelf: Sendable {
    private let folder: URL
    private var shotsFolder: URL { folder.appendingPathComponent("shots", isDirectory: true) }
    private var glanceFile: URL { folder.appendingPathComponent("glance.json") }

    public init(folder: URL) { self.folder = folder }

    /// Readable once the iPhone has been unlocked after starting, so it also works from the Lock Screen.
    private func write(_ data: Data, to file: URL) throws {
        #if os(iOS)
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: file, options: .atomic)
        #endif
    }

    /// The loaded rolls as the app last saw them.
    var saved: [GlanceRoll] { (try? Data(contentsOf: glanceFile)).flatMap { try? JSONDecoder().decode([GlanceRoll].self, from: $0) } ?? [] }

    /// Returns whether anything changed.
    @discardableResult
    public func save(_ rolls: [GlanceRoll]) -> Bool {
        guard rolls != saved || !FileManager.default.fileExists(atPath: glanceFile.path) else { return false }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try write(JSONEncoder().encode(rolls), to: glanceFile)
            return true
        } catch { return false }
    }

    /// The loaded rolls with the waiting shots counted, the one used last first.
    public var rolls: [GlanceRoll] {
        let waiting = Dictionary(grouping: self.waiting, by: \.rollId)
        var all = saved
        for i in all.indices { all[i].shots += waiting[all[i].id]?.count ?? 0 }
        guard let last = self.waiting.last?.rollId, let i = all.firstIndex(where: { $0.id == last }) else { return all }
        all.insert(all.remove(at: i), at: 0)
        return all
    }

    /// Oldest first.
    public var waiting: [WaitingShot] {
        let files = (try? FileManager.default.contentsOfDirectory(at: shotsFolder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }.compactMap { (try? Data(contentsOf: $0)).flatMap { try? JSONDecoder().decode(WaitingShot.self, from: $0) } }
            .sorted { ($0.at, $0.id) < ($1.at, $1.id) }
    }

    /// Returns the roll with the new shot counted, or nil if it's no longer in a camera.
    public func log(rollId: Int, at date: Date = .now) throws -> GlanceRoll? {
        guard saved.contains(where: { $0.id == rollId }) else { return nil }
        let shot = WaitingShot(id: Ids.make(), rollId: rollId, takenAt: LocalTime.string(date), at: date)
        try FileManager.default.createDirectory(at: shotsFolder, withIntermediateDirectories: true)
        try write(JSONEncoder().encode(shot), to: file(shot))
        return rolls.first { $0.id == rollId }
    }

    /// Takes back the last shot that the app hasn't taken in yet.
    public func undo(rollId: Int) { if let s = waiting.last(where: { $0.rollId == rollId }) { remove(s) } }
    public func remove(_ s: WaitingShot) { try? FileManager.default.removeItem(at: file(s)) }
    private func file(_ s: WaitingShot) -> URL { shotsFolder.appendingPathComponent(s.id + ".json") }
}
