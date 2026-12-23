import GlassineCore
import SwiftUI

/// Finished rolls on their way to being scanned, and without a computer the scanned ones too.
struct LabView: View {
    struct Step: Identifiable { let roll: Roll, to: String; var id: String { "\(roll.id)-\(to)" } }
    @Environment(Store.self) private var store
    @State private var step: Step?

    var body: some View {
        let rolls = store.library.developing ?? []
        NavigationStack {
            List {
                if !store.library.canManageStock && store.notebook.syncedAt != nil { Section { UpdateNote(what: "follow rolls to the lab and back") } }
                section("Ready to develop", rolls.filter { $0.status == "exposed" }) { r in
                    HStack(spacing: 8) {
                        Button("Send to lab") { step = Step(roll: r, to: "at_lab") }.buttonStyle(.bordered)
                        Button("Developed at home") { step = Step(roll: r, to: "developed") }.buttonStyle(.bordered)
                    }
                }
                section("At the lab", rolls.filter { $0.status == "at_lab" }) { r in Button("Mark developed") { step = Step(roll: r, to: "developed") }.buttonStyle(.bordered) }
                section("Ready to scan", rolls.filter { $0.status == "developed" }) { r in
                    // An older computer doesn't take this from the phone.
                    if store.canAdd { Button("Mark scanned") { step = Step(roll: r, to: "scanned") }.buttonStyle(.bordered) }
                }
                section("Scanned", rolls.filter { $0.status == "scanned" }.sorted { ($0.scannedOn ?? "") > ($1.scannedOn ?? "") }) { _ in EmptyView() }
            }
            .overlay { if rolls.isEmpty && store.library.canManageStock { ContentUnavailableView("Nothing to develop", systemImage: "testtube.2", description: Text(store.computer == nil ? "Rolls appear here when you finish them, with every frame you logged." : "Rolls appear here when you finish them, and leave once they're scanned.")) } }
            .navigationTitle("Lab")
            .navigationDestination(for: Int.self) { FinishedRollView(rollId: $0) }
            .syncing()
            .sheet(item: $step) { StepView(step: $0) }
        }
    }

    @ViewBuilder
    private func section<Actions: View>(_ title: String, _ rolls: [Roll], @ViewBuilder actions: @escaping (Roll) -> Actions) -> some View {
        if !rolls.isEmpty {
            Section(title) {
                ForEach(rolls) { r in
                    let row = VStack(alignment: .leading, spacing: 4) {
                        Text(r.film).font(.headline)
                        Text(details(r)).font(.subheadline).foregroundStyle(.secondary)
                        actions(r).buttonBorderShape(.capsule).padding(.top, 8)
                    }
                    .padding(.vertical, 4)
                    // A roll finished on the computer has no frames here.
                    if r.frames == nil { row } else { NavigationLink(value: r.id) { row }.accessibilityIdentifier("finished-\(r.film)") }
                }
            }
        }
    }

    private func details(_ r: Roll) -> String {
        let day = { (s: String?) in s.map { dayText($0, .dateTime.day().month(.abbreviated)) } }
        let last: String? = switch r.status {
        case "exposed": day(r.finishedOn).map { "finished \($0)" }
        case "at_lab": day(r.sentOn).map { "sent \($0)" }
        case "scanned": day(r.scannedOn).map { "scanned \($0)" }
        default: day(r.returnedOn).map { "developed \($0)" }
        }
        return [r.code, store.library.camera(r.cameraId)?.name, r.status == "exposed" ? nil : r.lab.map { $0 == "home" ? "Home" : $0 }, last].compactMap { $0 }.joined(separator: " · ")
    }
}

/// A roll finished on this phone, with its frames.
private struct FinishedRollView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let rollId: Int
    @State private var editing: Frame?
    @State private var deleting = false

    var body: some View {
        if let roll = store.roll(rollId) {
            let lib = store.library
            List {
                Section {
                    row("Camera", lib.camera(roll.cameraId)?.name)
                    row("Shot at", "ISO \(roll.shotIso ?? roll.boxIso)")
                    row("Loaded", day(roll.loadedOn))
                    row("Finished", day(roll.finishedOn))
                    row("Lab", roll.lab.map { $0 == "home" ? "Developed at home" : $0 })
                    row("Developed", day(roll.returnedOn))
                    row("Scanned", day(roll.scannedOn))
                    row("Film and development", (roll.priceCents ?? 0) + (roll.devCostCents ?? 0) > 0 ? money((roll.priceCents ?? 0) + (roll.devCostCents ?? 0)) : nil)
                }
                Section(roll.shots.isEmpty ? "No frames logged" : counted(roll.shots.count, "frame")) {
                    ForEach(roll.shots) { f in
                        Button { editing = f } label: { FrameRow(frame: f, lens: lib.lens(f.lensId)?.name, photo: store.photo(f)) }.buttonStyle(.plain).accessibilityIdentifier("frame-\(f.number)")
                    }
                }
                if store.computer == nil && roll.id < 0 { Section { Button("Delete this roll", role: .destructive) { deleting = true }.frame(minHeight: 44) } }
            }
            .navigationTitle(roll.film).navigationBarTitleDisplayMode(.inline)
            .sheet(item: $editing) { FrameEditor(frame: $0, roll: roll) }
            .confirmationDialog("Delete this roll?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete roll", role: .destructive) { dismiss(); store.delete(roll) }
            } message: { Text("Its \(counted(roll.shots.count, "frame"))\(roll.shots.contains { store.photo($0) != nil } ? " and reference photos" : "") will be deleted for good.") }
        } else { ContentUnavailableView("This roll is no longer here", systemImage: "film") }
    }
    @ViewBuilder
    private func row(_ name: String, _ value: String?) -> some View { if let value { LabeledContent(name, value: value) } }
    private func day(_ s: String?) -> String? { s.map { dayText($0, .dateTime.day().month(.abbreviated).year()) } }
}

private struct StepView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let step: LabView.Step
    @State private var lab = ""
    @State private var cost = ""
    @State private var date = Date.now

    private var sending: Bool { step.to == "at_lab" }
    private var scanning: Bool { step.to == "scanned" }
    private var atHome: Bool { !sending && step.roll.status == "exposed" }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Film", value: step.roll.film)
                    if !atHome && !scanning {
                        LabeledContent("Lab") { TextField("Name", text: $lab).multilineTextAlignment(.trailing).accessibilityIdentifier("lab") }
                        ForEach((store.library.labs ?? []).filter { $0 != lab }.prefix(3), id: \.self) { l in Button(l) { lab = l } }
                    }
                    DatePicker(sending ? "Sent" : scanning ? "Scanned" : "Developed", selection: $date, displayedComponents: .date)
                } footer: { if scanning && store.computer != nil { Text("After it syncs, find this roll in Glassine on your computer, where you can add its scans.") } }
                if !sending && !scanning { Section { LabeledContent("Development cost") { TextField("None", text: $cost).keyboardType(.decimalPad).multilineTextAlignment(.trailing) } } }
            }
            .navigationTitle(sending ? "Send to lab" : scanning ? "Mark scanned" : atHome ? "Developed at home" : "Mark developed").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let name = lab.trimmingCharacters(in: .whitespaces)
                        if sending { store.sendToLab(step.roll, lab: name, on: date) } else if scanning { store.scanned(step.roll, on: date) } else { store.developed(step.roll, lab: atHome ? "home" : name, cents: Cents.parse(cost), on: date) }
                        dismiss()
                    }
                    .disabled(!cost.isEmpty && Cents.parse(cost) == nil)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear { lab = step.roll.lab ?? (sending ? store.library.labs?.first : nil) ?? "" }
    }
}
