import SwiftUI

/// First launch: pair with the computer.
struct WelcomeView: View {
    @Environment(Store.self) private var store
    @State private var scanning = false
    @State private var pairing = false

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image("Logo").resizable().scaledToFit().frame(width: 112, height: 112).clipShape(.rect(cornerRadius: 26)).accessibilityHidden(true)
            Text("Glassine").font(.largeTitle.bold())
            Text("Log your shots here, and they sync to Glassine on your computer.").multilineTextAlignment(.center)
            VStack(alignment: .leading, spacing: 12) {
                Label("Open Glassine on your computer and go to Settings.", systemImage: "1.circle")
                Label("Turn on iPhone sync and choose Pair an iPhone.", systemImage: "2.circle")
                Label("Scan the code it shows. Both need to be on the same Wi-Fi.", systemImage: "3.circle")
            }
            .font(.callout).foregroundStyle(.secondary)
            Spacer()
            Button { scanning = true } label: { if pairing { ProgressView() } else { Text("Scan the code") } }
                .buttonStyle(InkButton()).disabled(pairing)
        }
        .padding(24)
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
