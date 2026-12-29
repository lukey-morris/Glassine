import AppIntents
import GlassineCore
import WidgetKit

// In the app and in its widgets. A shot logged here goes on the shelf, and the app takes it in when it next opens.

extension Shelf {
    /// Nil if the app was signed without its App Group.
    static let shared = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.lukeymorris.glassine").map { Shelf(folder: $0) }
}

extension Notification.Name {
    /// Siri can log a shot while the app is open.
    static let shotLogged = Notification.Name("shotLogged")
}

struct CameraEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Camera"
    static let defaultQuery = LoadedCameras()
    let id: Int
    let name: String // AppEntity needs each on its own line
    let film: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(film)") }
    init(_ r: GlanceRoll) { id = r.cameraId; name = r.camera; film = r.film }
}

struct LoadedCameras: EntityQuery {
    func entities(for ids: [Int]) async throws -> [CameraEntity] { try await suggestedEntities().filter { ids.contains($0.id) } }
    func suggestedEntities() async throws -> [CameraEntity] { 
        // A camera with film backs has a roll in each. The one used last comes first, and stands for it.
        (Shelf.shared?.rolls ?? []).reduce(into: [GlanceRoll]()) { out, r in if !out.contains(where: { $0.cameraId == r.cameraId }) { out.append(r) } }.map(CameraEntity.init)
    }
}

enum LogShotError: Error, CustomLocalizedStringResourceConvertible {
    case noRoll, notSaved
    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .noRoll: "There's no roll to log. Load one in Glassine first."
        case .notSaved: "Glassine couldn't save the shot. Open Glassine and log it there."
        }
    }
}

/// For Siri, Shortcuts, the Action button and Control Center.
struct LogShotIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a shot"
    static let description = IntentDescription("Logs the next frame with the lens, aperture and shutter speed of the one before.")

    @Parameter(title: "Camera", description: "The camera used last, if you don't choose one.")
    var camera: CameraEntity?

    static var parameterSummary: some ParameterSummary { Summary("Log a shot with \(\.$camera)") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let rolls = Shelf.shared?.rolls ?? []
        guard let roll = camera.map({ c in rolls.first { $0.cameraId == c.id } }) ?? rolls.first else { throw LogShotError.noRoll }
        guard let now = try? Shelf.shared?.log(rollId: roll.id) else { throw LogShotError.notSaved }
        WidgetCenter.shared.reloadAllTimelines()
        NotificationCenter.default.post(name: .shotLogged, object: nil)
        return .result(dialog: now.back == nil ? "Shot \(now.shots) logged on \(now.camera)." : "Shot \(now.shots) logged on \(now.place), \(now.film).")
    }
}

/// The button on a widget, which already knows its roll.
struct WidgetShotIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a shot on a roll"
    static let isDiscoverable = false
    @Parameter(title: "Roll") var rollId: Int
    init() {}
    init(rollId: Int) { self.rollId = rollId }
    func perform() async throws -> some IntentResult {
        _ = try? Shelf.shared?.log(rollId: rollId)
        return .result()
    }
}

struct WidgetUndoIntent: AppIntent {
    static let title: LocalizedStringResource = "Undo the last shot on a roll"
    static let isDiscoverable = false
    @Parameter(title: "Roll") var rollId: Int
    init() {}
    init(rollId: Int) { self.rollId = rollId }
    func perform() async throws -> some IntentResult {
        Shelf.shared?.undo(rollId: rollId)
        return .result()
    }
}
