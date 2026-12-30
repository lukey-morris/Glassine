import CoreImage.CIFilterBuiltins
import GlassineCore
import SwiftUI

/// Sync between all of the user's devices: turning it on, joining, and who's there.
struct DevicesView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// From a code opened with the Camera app.
    var link: JoinLink?
    private struct Joining: Identifiable { let id = UUID(), icloud: Bool, look: GroupSync.Look }
    @State private var joining: Joining?
    @State private var busy = false
    @State private var problem: String?
    @State private var scanning = false
    @State private var code: JoinLink?
    @State private var leaving: Bool? // iCloud, or else the website
    @State private var removing: GroupSync.Peer?

    var body: some View {
        let s = store.groupState
        List {
            if let p = problem ?? failure { Section { Label(p, systemImage: "exclamationmark.triangle").foregroundStyle(.red).accessibilityIdentifier("syncProblem") } }
            if store.isSharing {
                ForEach(store.library.renumbered) { r in Section { RenumberedNote(frames: r.check ?? "", roll: r.code ?? r.film) { store.checked(r) } } }
                Section {
                    ForEach(store.groupPeers) { p in
                        LabeledContent(p.name ?? "A device") { if p.isThis { Text("This \(device)") } else if let d = p.seen { Text(d, format: .relative(presentation: .named)) } else { Text("Not heard from yet") } }
                            .swipeActions { if !p.isThis { Button("Remove", role: .destructive) { removing = p }.tint(Color.deleteRed) } }
                            .contextMenu { if !p.isThis { Button("Remove", systemImage: "minus.circle", role: .destructive) { removing = p } } }
                    }
                    Button("Sync now") { Task { await store.groupNow() } }.buttonStyle(WordButton()).disabled(store.groupStatus == .syncing)
                } header: { Text("Your devices") } footer: { if let c = store.groupChecked { Text("Synced \(c, format: .relative(presentation: .named)). The times show each device's last change.") } }
            }
            Section {
                Toggle("iCloud", isOn: Binding(get: { s.icloud }, set: { on in if on { begin(icloud: true) } else { leaving = true } })).tint(Color.amber).disabled(busy)
            } footer: { Text(s.icloud ? "Turn on iCloud here on your other iPhone or iPad too. On a Mac it's in Glassine's Settings, under Sync." : "For iPhone, iPad and Mac, with the same Apple Account. It uses a little of your iCloud storage.") }
            Section {
                if let w = s.web {
                    LabeledContent("Your website", value: w.host)
                    Button("Add a device") { run { code = try await store.invite() } }.buttonStyle(WordButton()).disabled(busy)
                    Button("Turn off", role: .destructive) { leaving = false }
                } else { Button("Scan a code to join") { scanning = true }.buttonStyle(WordButton()).disabled(busy) }
            } header: { Text("Your own website") } footer: { Text(s.web == nil ? "For every device, with Android, Windows and Linux. Set it up in Glassine on your computer, in Settings under Sync, and scan the code it shows." : "Everything is encrypted before it leaves this \(device), so your website can't read it.") }
            if !store.isSharing {
                Section {} footer: { Text("Every device keeps the whole log and works on its own, and none has to be on for the others to sync. Scans stay on your computer.") }
            }
        }
        .paperForm()
        .overlay { if busy { ProgressView().controlSize(.large) } }
        .navigationTitle("Sync").navigationBarTitleDisplayMode(.inline)
        .toolbar { if link != nil { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } } }
        .task { if let link { begin(link: link) } }
        .sheet(isPresented: $scanning) {
            ScannerSheet(title: "Scan the code", types: [.qr]) { text in
                guard let l = JoinLink(text) else { problem = "That isn't a Glassine sync code. On a device that already syncs, open Settings, then Sync, and choose Add a device."; scanning = false; return true }
                scanning = false
                begin(link: l)
                return true
            }
        }
        .sheet(item: $code) { CodeView(link: $0, known: Set(store.groupPeers.map(\.id))) }
        .sheet(item: $joining) { j in
            NavigationStack {
                List {
                    Section {
                        LabeledContent("This \(device)", value: amount(here.rolls, here.shots))
                        LabeledContent(j.look.devices.count > 2 ? "Your \(j.look.devices.count) other devices" : j.look.devices.formatted(.list(type: .and)), value: amount(j.look.rolls, j.look.shots))
                    } footer: { Text(store.isCompanion ? "This \(device) takes over the log from your computer, and no longer needs it to sync." : "Cameras, lenses and films with the same name are joined into one. Rolls are never joined or dropped. Glassine keeps a copy from just before.") }
                }
                .paperForm()
                .navigationTitle("Join these logs?").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { joining = nil } }
                    // Up here it's in sight at every text size.
                    ToolbarItem(placement: .confirmationAction) { Button("Join") { joining = nil; join(icloud: j.icloud, link: j.look.link) }.accessibilityIdentifier("join") }
                }
            }
            .presentationDetents([.medium, .large])
        }
        .confirmationDialog(leaving == true ? "Turn off iCloud?" : "Turn off your website?", isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }), titleVisibility: .visible, presenting: leaving) { icloud in
            Button("Turn off", role: .destructive) { run { await store.leaveGroup(icloud: icloud, web: !icloud) } }
        } message: { icloud in Text((icloud ? s.web == nil : !s.icloud) ? "Everything stays on this \(device) and on your other devices. New shots won't go between them." : "This \(device) keeps syncing the other way.") }
        .confirmationDialog("Remove \(removing?.name ?? "this device")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { p in
            Button("Remove", role: .destructive) { store.removePeer(p.id) }
        } message: { _ in Text("It stops syncing the next time it's open. Everything logged so far stays on it, and here.") }
    }

    private var failure: String? { if case .failed(let why) = store.groupStatus { why } else { nil } }
    private var here: (rolls: Int, shots: Int) {
        let l = store.library, rolls = l.loaded + (l.parked ?? []) + (l.developing ?? []) + l.inStock
        return (rolls.count, rolls.reduce(0) { $0 + $1.shots.count })
    }
    private func amount(_ rolls: Int, _ shots: Int) -> String { "\(counted(rolls, "roll")), \(counted(shots, "shot"))" }

    /// Shows what's there first. With nothing there, there's nothing to ask.
    private func begin(icloud: Bool = false, link: JoinLink? = nil) {
        run {
            let look = try await store.look(icloud: icloud, link: link)
            if look.devices.isEmpty { try await store.join(icloud: icloud, link: link) } else { joining = Joining(icloud: icloud, look: look) }
        }
    }
    private func join(icloud: Bool, link: JoinLink?) { run { try await store.join(icloud: icloud, link: link) } }
    private func run(_ what: @escaping () async throws -> Void) {
        (busy, problem) = (true, nil)
        Task {
            do { try await what() } catch { problem = Store.explainGroup(error) }
            busy = false
        }
    }
}

/// The code for another device.
private struct CodeView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let link: JoinLink
    let known: Set<String>
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    Text("On the other device, open Glassine, then Settings and Sync, and scan this code. It works once, for a day.").multilineTextAlignment(.center)
                    if let qr { Image(uiImage: qr).interpolation(.none).resizable().scaledToFit().frame(maxWidth: 320).padding(16).background(.white).accessibilityLabel("Code to join") }
                    ShareButton(text: link.text)
                    Text("Whoever has this code can read your log, so only use it on your own devices.").font(.app(.footnote)).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                .padding(24).frame(maxWidth: .infinity)
            }
            .background(Color.paper)
            .navigationTitle("Add a device").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task { // the other device may be waiting for this one to notice it
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                if !Task.isCancelled { await store.groupNow() }
            }
        }
        .onChange(of: store.groupPeers) { _, now in if now.contains(where: { !known.contains($0.id) }) { dismiss() } }
    }
    private var qr: UIImage? {
        let f = CIFilter.qrCodeGenerator()
        f.message = Data(link.text.utf8)
        guard let out = f.outputImage, let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
    /// Only copying: a code sent in a message could be opened by someone else.
    private struct ShareButton: View {
        let text: String
        @State private var copied = false
        var body: some View {
            Button(copied ? "Copied" : "Copy the code") {
                UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [.expirationDate: Date.now + 600])
                copied = true
            }
            .buttonStyle(WordButton()).frame(minHeight: 44)
        }
    }
}

/// Two devices logged the same frame number, so the later ones were renumbered.
struct RenumberedNote: View {
    let frames: String
    var roll: String?
    let done: () -> Void
    var body: some View {
        let n = frames.split(separator: ",")
        VStack(alignment: .leading, spacing: 8) {
            Text("Two devices logged the same frame number\(roll.map { " on \($0)" } ?? ""). Both shots are kept, in the order they were taken. Check frames \(n.first ?? "") to \(n.last ?? "").").font(.app(.callout))
            Button("They're right", action: done).buttonStyle(WordButton()).frame(minHeight: 44)
        }
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .contain).accessibilityIdentifier("renumbered")
    }
}

extension Library {
    var renumbered: [Roll] { (loaded + (parked ?? []) + (developing ?? [])).filter { $0.check != nil } }
}
