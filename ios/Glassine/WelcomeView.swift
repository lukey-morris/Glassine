import SwiftUI

/// First launch: start on this iPhone alone, or pair with the computer.
struct WelcomeView: View {
    @Environment(Store.self) private var store
    @State private var pairing = false
    @State private var joining = false

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image("Logo").resizable().scaledToFit().frame(width: 112, height: 112).clipShape(.rect(cornerRadius: 26)).accessibilityHidden(true)
            Text("Glassine").font(.app(.largeTitle))
            Text("Keep track of your film, and log every frame as you shoot it.").multilineTextAlignment(.center)
            Spacer()
            Text("Use it on its own, or as a companion to Glassine on your computer. You can start on your \(device) and pair later.").font(.app(.callout)).foregroundStyle(.secondary).multilineTextAlignment(.center)
            VStack(spacing: 8) {
                Button("Use on this \(device)") { store.startAlone() }.buttonStyle(BigButton())
                Button("Pair with my computer") { pairing = true }.buttonStyle(WordButton()).frame(minHeight: 52)
                Button("Sync with my other devices") { joining = true }.buttonStyle(WordButton()).frame(minHeight: 52)
            }
        }
        .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.paper)
        .sheet(isPresented: $joining) { NavigationStack { DevicesView().toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { joining = false } } } } }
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

/// How to pair, and the button that does it. On the welcome screen, in Settings and where contact sheets go on an iPad.
struct PairSteps: View {
    /// Each step on a line of its own, where it has the page to itself.
    var lined = false
    @Environment(Store.self) private var store
    @State private var scanning = false
    @State private var pairing = false
    private let steps = ["Open Glassine on your computer and go to Settings.", "Under iPhone and iPad, turn on sync and choose Pair an iPhone or iPad.", "Scan the code it shows. Both need to be on the same Wi\u{2011}Fi."]

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            if lined {
                VStack(spacing: 0) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                        Rectangle().fill(Color.hairline).frame(height: 1)
                        HStack(alignment: .firstTextBaseline, spacing: 18) {
                            Text("\(i + 1)").font(.app(.title3))
                            Text(step).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.vertical, 12).accessibilityElement(children: .combine)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 12) { ForEach(Array(steps.enumerated()), id: \.offset) { i, step in Label(step, systemImage: "\(i + 1).circle") } }
                    .font(.app(.callout))
            }
            Button { scanning = true } label: { if pairing { ProgressView() } else { Text("Scan the code") } }
                .buttonStyle(BigButton()).disabled(pairing)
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
