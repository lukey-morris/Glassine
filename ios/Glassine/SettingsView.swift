import GlassineCore
import SwiftUI

/// What can be changed in Settings. Kept on this iPhone only.
enum Setting {
    static let appearance = "appearance", startPage = "startPage", saveLocation = "saveLocation", vibrate = "vibrate", keepAwake = "keepAwake", meterConstantly = "meterConstantly"

    /// Where the light meter starts without a roll, and stops to add to every reading.
    static var meterIso: Int { get { UserDefaults.standard.object(forKey: "meterIso") as? Int ?? 400 } set { UserDefaults.standard.set(newValue, forKey: "meterIso") } }
    static var meterMatch: Double { get { UserDefaults.standard.double(forKey: "meterMatch") } set { UserDefaults.standard.set(newValue, forKey: "meterMatch") } }
    /// A camera's fastest shutter, by its name: ids change when the phone is paired.
    static func fastest(_ camera: String?) -> String { UserDefaults.standard.string(forKey: "fastest:\(camera ?? "")").flatMap { LightMeter.fastestShutters.contains($0) ? $0 : nil } ?? "1/1000" }
    static func setFastest(_ shutter: String, _ camera: String?) { UserDefaults.standard.set(shutter, forKey: "fastest:\(camera ?? "")") }

    /// For places that aren't views.
    static var savesLocation: Bool { UserDefaults.standard.object(forKey: saveLocation) as? Bool ?? true }
}

enum Appearance: String, CaseIterable {
    case system, light, dark
    var name: String { switch self { case .system: "Same as \(device)"; case .light: "Light"; case .dark: "Dark" } }

    /// Set on the windows, because preferredColorScheme doesn't reach a sheet that's already open.
    @MainActor func apply() {
        let style: UIUserInterfaceStyle = switch self { case .system: .unspecified; case .light: .light; case .dark: .dark }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes { for w in scene.windows { w.overrideUserInterfaceStyle = style } }
    }
}

struct SettingsView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    private let version: String = {
        let of = { (key: String) in Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }
        return "\(of("CFBundleShortVersionString")) (\(of("CFBundleVersion")))"
    }()
    @AppStorage(Setting.appearance) private var appearance = Appearance.system
    @AppStorage(Setting.startPage) private var startPage = MainView.Page.cameras
    @AppStorage(Setting.saveLocation) private var saveLocation = true
    @AppStorage(Setting.vibrate) private var vibrate = true
    @AppStorage(Setting.keepAwake) private var keepAwake = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Save location with shots", isOn: $saveLocation).tint(Color.amber)
                    if saveLocation && store.location.denied {
                        Button("Allow location in \(device) Settings") { if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) } }
                    }
                    Toggle("Vibrate when you log a shot", isOn: $vibrate).tint(Color.amber)
                    Toggle("Keep the screen on", isOn: $keepAwake).tint(Color.amber)
                } header: { Text("Logging") } footer: { Text("The screen stays on only while a roll is open. That uses more battery.") }
                Section("App") {
                    Picker("Appearance", selection: $appearance) { ForEach(Appearance.allCases, id: \.self) { Text($0.name).tag($0) } }
                    Picker("Open on", selection: $startPage) { ForEach(MainView.Page.shown, id: \.self) { Text($0.name).tag($0) } }
                }
                Section {
                    ShotLogLink(title: "Export as a spreadsheet (CSV)").disabled(ShotLog.rolls(in: store.library).isEmpty)
                } header: { Text("Shot log") } footer: {
                    Text(store.canAdd ? "One line for each shot, for Numbers, Excel or Google Sheets." : "The rolls on this \(device), one line for each shot. Glassine on your computer can export every roll.")
                }
                Section("Sync") {
                    NavigationLink { DevicesView() } label: { LabeledContent("Your devices", value: !store.isSharing ? "Off" : [store.groupState.icloud ? "iCloud" : nil, store.groupState.web?.host].compactMap { $0 }.joined(separator: ", ")) }.accessibilityIdentifier("devices")
                    if !store.isSharing || Store.hasSheets { NavigationLink { SyncDetails() } label: { LabeledContent(store.isSharing ? "Contact sheets" : "Computer", value: store.computer?.name ?? "Not paired") } }
                }
                Section {
                    Link("Help and support", destination: URL(string: "https://lukeymorris.com/glassine-support.html")!)
                    Link("Privacy policy", destination: URL(string: "https://lukeymorris.com/glassine-privacy.html")!)
                }
                Section { LabeledContent("Version", value: version).accessibilityIdentifier("version") }
                    footer: { if store.isCompanion { Text("These settings are for this \(device). Your library's settings are in Glassine on your computer.") } }
            }
            .paperForm()
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}
