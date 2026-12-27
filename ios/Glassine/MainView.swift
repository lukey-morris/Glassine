import SwiftUI

struct MainView: View {
    enum Page: String, CaseIterable {
        case cameras, stock, lab, sheets, stats
        var name: String { self == .sheets ? "Contact sheets" : rawValue.capitalized }
        /// Contact sheets are only on the iPad.
        @MainActor static var shown: [Page] { allCases.filter { $0 != .sheets || Store.hasSheets } }
    }
    @Environment(Store.self) private var store
    @Environment(\.horizontalSizeClass) private var size
    @State private var page = Page(rawValue: UserDefaults.standard.string(forKey: Setting.startPage) ?? "") ?? .cameras

    var body: some View {
        TabView(selection: $page) {
            CamerasView().tabItem { Label("Cameras", systemImage: "camera") }.tag(Page.cameras)
            StockView().tabItem { Label("Stock", systemImage: "film.stack") }.tag(Page.stock)
            LabView().tabItem { Label("Lab", systemImage: "testtube.2") }.tag(Page.lab)
            if Store.hasSheets { SheetsView().tabItem { Label("Contact sheets", systemImage: "rectangle.split.3x3") }.tag(Page.sheets) }
            StatsView().tabItem { Label("Stats", systemImage: "chart.bar") }.tag(Page.stats)
        }
        .environment(\.isWide, size == .regular && UIDevice.current.userInterfaceIdiom == .pad)
        .onChange(of: store.showedSheet) { page = .sheets } // from the Lab tab
        .onChange(of: store.opened, initial: true) { _, n in if n > 0 { page = .cameras } }
    }
}

/// The sync and Settings buttons at the top left, and pulling down to sync. The same on every tab.
private struct Syncing: ViewModifier {
    @Environment(Store.self) private var store
    @State private var showing = false
    @State private var settings = false
    func body(content: Content) -> some View {
        content
            .refreshable { store.syncSoon() }
            .toolbar {
                if store.computer != nil { ToolbarItem(placement: .topBarLeading) { SyncButton { showing = true } } }
                ToolbarItem(placement: .topBarLeading) { Button("Settings", systemImage: "gearshape") { settings = true } }
            }
            .sheet(isPresented: $showing) { SyncView() }
            .sheet(isPresented: $settings) { SettingsView() }
    }
}
extension View { func syncing() -> some View { modifier(Syncing()) } }

/// Shown where a computer on an older version can't send what this screen needs.
struct UpdateNote: View {
    let what: String
    var version = "0.5.0 or later"
    var body: some View { Label("To \(what), update Glassine on your computer to \(version), then sync.", systemImage: "arrow.down.circle").font(.app(.callout)).foregroundStyle(.secondary) }
}
