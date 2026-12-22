import SwiftUI

struct MainView: View {
    enum Page: Hashable { case cameras, stock, lab, stats }
    @State private var page = Page.cameras

    var body: some View {
        TabView(selection: $page) {
            CamerasView().tabItem { Label("Cameras", systemImage: "camera") }.tag(Page.cameras)
            StockView().tabItem { Label("Stock", systemImage: "film.stack") }.tag(Page.stock)
            LabView().tabItem { Label("Lab", systemImage: "testtube.2") }.tag(Page.lab)
            StatsView().tabItem { Label("Stats", systemImage: "chart.bar") }.tag(Page.stats)
        }
    }
}

/// The sync button at the top left, and pulling down to sync. The same on every tab.
private struct Syncing: ViewModifier {
    @Environment(Store.self) private var store
    @State private var showing = false
    func body(content: Content) -> some View {
        content
            .refreshable { store.syncSoon() }
            .toolbar { ToolbarItem(placement: .topBarLeading) { SyncButton { showing = true } } }
            .sheet(isPresented: $showing) { SyncView() }
    }
}
extension View { func syncing() -> some View { modifier(Syncing()) } }

/// Shown where a computer on an older version can't send what this screen needs.
struct UpdateNote: View {
    let what: String
    var body: some View { Label("To \(what), update Glassine on your computer to 0.5.0 or later, then sync.", systemImage: "arrow.down.circle").font(.callout).foregroundStyle(.secondary) }
}
