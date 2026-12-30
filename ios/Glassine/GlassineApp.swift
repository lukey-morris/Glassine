import SwiftUI

@main
struct GlassineApp: App {
    @State private var store = Store()
    @Environment(\.scenePhase) private var phase
    @State private var loading = LoadingView.wanted
    @AppStorage(Setting.appearance) private var appearance = Appearance.system

    // Alerts don't follow the tint below.
    init() { UIView.appearance(whenContainedInInstancesOf: [UIAlertController.self]).tintColor = .label; useAppFont() }

    var body: some Scene {
        WindowGroup {
            Group {
                if store.computer == nil && !store.alone { WelcomeView() } else { MainView() }
            }
            .overlay { if loading { LoadingView { withAnimation(.easeOut(duration: 0.15)) { loading = false } }.transition(.opacity) } }
            .environment(store)
            .font(.app(.body))
            .tint(Color.primary) // amber is too pale to read as text, so it's only a fill: Color.amber
            .onAppear { appearance.apply() }
            .onChange(of: appearance) { _, a in a.apply() }
            .onOpenURL { loading = false; store.open($0) } // the pairing code, scanned with the Camera app
            .sheet(item: Binding(get: { store.shareLink }, set: { store.shareLink = $0 })) { link in NavigationStack { DevicesView(link: link) } }
            .alert("Couldn't pair", isPresented: Binding(get: { store.pairingError != nil }, set: { if !$0 { store.pairingError = nil } })) {
            } message: { Text(store.pairingError ?? "") }
            .task {
                #if DEBUG
                if let link = ProcessInfo.processInfo.environment["PAIR_URL"], store.computer == nil { await store.pair(link) }
                #endif
            }
        }
        .onChange(of: phase) { _, now in if now == .active { store.takeIn(); store.syncSoon(); store.groupAwake() } else if now == .background { store.groupAsleep() } }
    }
}
