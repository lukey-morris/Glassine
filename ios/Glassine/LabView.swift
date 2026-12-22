import GlassineCore
import SwiftUI

/// Finished rolls on their way to being scanned.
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
                section("Ready to scan", rolls.filter { $0.status == "developed" }) { _ in EmptyView() }
            }
            .overlay { if rolls.isEmpty && store.library.canManageStock { ContentUnavailableView("Nothing to develop", systemImage: "testtube.2", description: Text("Rolls appear here when you finish them, and leave once they're scanned.")) } }
            .navigationTitle("Lab")
            .syncing()
            .sheet(item: $step) { StepView(step: $0) }
        }
    }

    @ViewBuilder
    private func section<Actions: View>(_ title: String, _ rolls: [Roll], @ViewBuilder actions: @escaping (Roll) -> Actions) -> some View {
        if !rolls.isEmpty {
            Section(title) {
                ForEach(rolls) { r in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(r.film).font(.headline)
                        Text(details(r)).font(.subheadline).foregroundStyle(.secondary)
                        actions(r).buttonBorderShape(.capsule).padding(.top, 8)
                    }
                    .padding(.vertical, 4)
                }
            }
        }
    }

    private func details(_ r: Roll) -> String {
        let day = { (s: String?) in s.map { dayText($0, .dateTime.day().month(.abbreviated)) } }
        let last: String? = switch r.status {
        case "exposed": day(r.finishedOn).map { "finished \($0)" }
        case "at_lab": day(r.sentOn).map { "sent \($0)" }
        default: day(r.returnedOn).map { "developed \($0)" }
        }
        return [r.code, store.library.camera(r.cameraId)?.name, r.status == "exposed" ? nil : r.lab.map { $0 == "home" ? "Home" : $0 }, last].compactMap { $0 }.joined(separator: " · ")
    }
}

private struct StepView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let step: LabView.Step
    @State private var lab = ""
    @State private var cost = ""
    @State private var date = Date.now

    private var sending: Bool { step.to == "at_lab" }
    private var atHome: Bool { !sending && step.roll.status == "exposed" }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Film", value: step.roll.film)
                    if !atHome {
                        LabeledContent("Lab") { TextField("Name", text: $lab).multilineTextAlignment(.trailing).accessibilityIdentifier("lab") }
                        ForEach((store.library.labs ?? []).filter { $0 != lab }.prefix(3), id: \.self) { l in Button(l) { lab = l } }
                    }
                    DatePicker(sending ? "Sent" : "Developed", selection: $date, displayedComponents: .date)
                }
                if !sending { Section { LabeledContent("Development cost") { TextField("None", text: $cost).keyboardType(.decimalPad).multilineTextAlignment(.trailing) } } }
            }
            .navigationTitle(sending ? "Send to lab" : atHome ? "Developed at home" : "Mark developed").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let name = lab.trimmingCharacters(in: .whitespaces)
                        if sending { store.sendToLab(step.roll, lab: name, on: date) } else { store.developed(step.roll, lab: atHome ? "home" : name, cents: Cents.parse(cost), on: date) }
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
