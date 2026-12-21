import SwiftUI

@main
struct GlassineApp: App {
    @State private var store = Store()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if store.computer == nil { WelcomeView() } else { CamerasView() }
            }
            .environment(store)
            .onOpenURL { store.open($0) } // the pairing code, scanned with the Camera app
            .alert("Couldn't pair", isPresented: Binding(get: { store.pairingError != nil }, set: { if !$0 { store.pairingError = nil } })) {
            } message: { Text(store.pairingError ?? "") }
            .task {
                #if DEBUG
                if let link = ProcessInfo.processInfo.environment["PAIR_URL"], store.computer == nil { await store.pair(link) }
                #endif
            }
        }
        .onChange(of: phase) { _, now in if now == .active { store.syncSoon() } }
    }
}
