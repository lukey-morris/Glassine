import GlassineCore
import SwiftUI

struct SyncView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack { Group { if store.isSharing { DevicesView() } else { SyncDetails() } }.toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } } }
    }
}

/// On its own from the sync button, and inside Settings.
struct SyncDetails: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDiscard = false
    @State private var confirmUnpair = false

    var body: some View {
        let n = store.notebook
        List {
            if store.computer == nil && store.isSharing {
                Section { PairSteps().padding(.vertical, 8) } footer: { Text("Contact sheets come from the computer that has your scans, on the same Wi-Fi. Your log syncs without it.") }
            } else if store.computer == nil {
                Section { PairSteps().padding(.vertical, 8) } footer: { Text("Everything on this \(device) goes across to your computer. From then on this app is its companion: you log shots here, and add cameras and lenses on the computer. Glassine for Mac, Windows and Linux is free.") }
            } else if store.isSharing { forSheets } else { paired(n) }
        }
        .paperForm()
        .navigationTitle(store.computer == nil ? "Pair with a computer" : "Sync").navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Discard them for good?", isPresented: $confirmDiscard, titleVisibility: .visible) { Button("Discard", role: .destructive) { store.discardRefused() } }
        .confirmationDialog("Forget this computer?", isPresented: $confirmUnpair, titleVisibility: .visible) { Button("Forget", role: .destructive) { dismiss(); store.unpair() } }
            message: { Text(store.unsent > 0 ? "What hasn't synced stays on this \(device), and is sent when you pair with the same computer again." : "You can pair again at any time.") }
    }

    @ViewBuilder
    private func paired(_ n: Notebook) -> some View {
        let sheets = Set(store.sheets.book.waiting.map(\.frameId)), refused = store.sheets.book.refused
        if let p = store.sheets.problem { Section { Label(p, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
        Section {
            LabeledContent("Computer", value: store.computer?.name ?? "Not paired")
            LabeledContent("Last synced") { if let d = n.syncedAt { Text(d, format: .relative(presentation: .named)) } else { Text("Not yet") } }
            LabeledContent("Waiting to sync", value: store.unsent == 0 ? "Nothing" : [n.waiting.isEmpty ? nil : counted(n.waiting.count, "change"), n.waitingPhotos.isEmpty ? nil : counted(n.waitingPhotos.count, "photo"), sheets.isEmpty ? nil : counted(sheets.count, "marked frame")].compactMap { $0 }.joined(separator: ", "))
            Button("Sync now") { store.syncSoon() }.disabled(store.sync == .syncing)
        } footer: { Text(status) }
        Section {
            LabeledContent("Cloud sync", value: n.synced.relay.map(\.host) ?? "Off")
        } footer: { Text(n.synced.relay == nil ? "Optional. This \(device) and your computer sync on the same Wi-Fi. To sync from anywhere, turn on Cloud sync in Glassine on your computer." : "Away from your Wi-Fi, encrypted messages go through your own website. You can turn this off in Glassine on your computer.") }
        if !n.refused.isEmpty || !n.refusedPhotos.isEmpty {
            Section {
                ForEach(n.refused) { c in VStack(alignment: .leading, spacing: 4) { Text(name(c)); Text(c.error ?? "").font(.app(.footnote)).foregroundStyle(.secondary) } }
                ForEach(n.refusedPhotos, id: \.self) { id in VStack(alignment: .leading, spacing: 4) { Text("A reference photo"); Text(n.photos[id]?.error ?? "").font(.app(.footnote)).foregroundStyle(.secondary) } }
                Button("Try again") { store.retryRefused() }
                Button("Discard these", role: .destructive) { confirmDiscard = true }
            } header: { Text("Your computer couldn't save these") } footer: { Text("They stay on this \(device) until you try again or discard them.") }
        }
        if !refused.isEmpty {
            Section {
                ForEach(refused) { c in VStack(alignment: .leading, spacing: 4) { Text(c.type == "marks" ? "Marks on roll \(c.rollCode ?? "")" : "Stars or a pick on roll \(c.rollCode ?? "")"); Text(c.error ?? "").font(.app(.footnote)).foregroundStyle(.secondary) } }
                Button("Try again") { store.sheets.retry() }
                Button("Discard these", role: .destructive) { store.sheets.discardRefused() }
            } header: { Text("Your computer couldn't save these from your contact sheets") }
        }
        Section { Button("Forget this computer", role: .destructive) { confirmUnpair = true } }
    }

    @ViewBuilder
    private var forSheets: some View {
        if let p = store.sheets.problem { Section { Label(p, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
        Section {
            LabeledContent("Computer", value: store.computer?.name ?? "")
            Button("Sync now") { store.syncSoon() }.disabled(store.sync == .syncing)
        } header: { Text("Contact sheets") } footer: { Text(store.sync == .offline ? "Your computer isn't reachable. Open Glassine there, on the same Wi-Fi." : status) }
        Section { Button("Forget this computer", role: .destructive) { confirmUnpair = true } }
    }

    private var status: String {
        switch store.sync {
        case .syncing: "Syncing…"
        case .offline: "Your computer isn't reachable. Shots are saved here and sync when Glassine is open there and both are on the same Wi-Fi."
        case .left: "Your changes are on your website. Your computer collects them when Glassine is open there."
        case .busy: "Your website only takes so many requests at a time. Your changes are saved here, and Glassine will try again in a few minutes."
        case .failed(let why): why
        case .idle: ""
        }
    }
    private func name(_ c: Change) -> String {
        switch c.kind {
        case .load: "Loading a roll"
        case .finish: "Finishing a roll"
        case .frame: "Frame \(c.fields["number"]?.int ?? 0)"
        case .deleteFrame: "Deleting a frame"
        case .exposure: "Another exposure on frame \(c.fields["number"]?.int ?? 0)"
        case .deleteExposure: "Deleting an exposure from frame \(c.fields["number"]?.int ?? 0)"
        case .unload: "Taking a roll out of a camera"
        case .reload: "Loading a part-shot roll"
        case .gear: "Changing a camera or lens"
        case .stock: "Moving or correcting a roll in stock"
        case .remove: "Removing a roll from stock"
        case .status: c.fields["to"]?.string == "at_lab" ? "Sending a roll to the lab" : "Marking a roll \(c.fields["to"]?.string ?? "developed")"
        case .add: "Adding \(c.fields["name"]?.string ?? "gear")"
        case .roll: "Adding a roll of film"
        case .barcode: "Remembering a film box"
        case .purchase: "Adding \(counted(c.fields["qty"]?.int ?? 0, "roll")) of film"
        }
    }
}
