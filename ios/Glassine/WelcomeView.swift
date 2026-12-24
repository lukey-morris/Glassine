import SwiftUI

/// First launch: start on this iPhone alone, or pair with the computer.
struct WelcomeView: View {
    @Environment(Store.self) private var store
    @State private var pairing = false

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image("Logo").resizable().scaledToFit().frame(width: 112, height: 112).clipShape(.rect(cornerRadius: 26)).accessibilityHidden(true)
            Text("Glassine").font(.largeTitle.bold())
            Text("Keep track of your film, and log every frame as you shoot it.").multilineTextAlignment(.center)
            Spacer()
            Text("Use it on its own, or as a companion to Glassine on your computer. You can start on your \(device) and pair later.").font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            VStack(spacing: 8) {
                Button("Use on this \(device)") { store.startAlone() }.buttonStyle(InkButton())
                Button { pairing = true } label: { Text("Pair with my computer").font(.headline).frame(maxWidth: .infinity, minHeight: 52).contentShape(.rect) }
            }
        }
        .padding(24)
        .sheet(isPresented: $pairing) {
            NavigationStack {
                ScrollView { PairSteps().padding(24) }
                    .navigationTitle("Pair with a computer").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { pairing = false } } }
            }
            .presentationDetents([.medium, .large])
        }
    }
}

/// How to pair, and the button that does it. On the welcome screen and in Settings.
struct PairSteps: View {
    @Environment(Store.self) private var store
    @State private var scanning = false
    @State private var pairing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) {
                Label("Open Glassine on your computer and go to Settings.", systemImage: "1.circle")
                Label("Turn on sync and choose Pair an iPhone or iPad.", systemImage: "2.circle")
                Label("Scan the code it shows. Both need to be on the same Wi-Fi.", systemImage: "3.circle")
            }
            .font(.callout)
            Button { scanning = true } label: { if pairing { ProgressView() } else { Text("Scan the code") } }
                .buttonStyle(InkButton()).disabled(pairing)
        }
        .sheet(isPresented: $scanning) {
            ScannerSheet(title: "Scan the pairing code", types: [.qr]) { text in
                scanning = false
                pairing = true
                Task { await store.pair(text); pairing = false }
                return true
            }
        }
    }
}
