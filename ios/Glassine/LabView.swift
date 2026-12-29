import GlassineCore
import SwiftUI

/// Finished rolls on their way to being scanned, and without a computer the scanned ones too.
struct LabView: View {
    struct Step: Identifiable { let roll: Roll, to: String; var id: String { "\(roll.id)-\(to)" } }
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @Environment(\.tabTapped) private var again
    @State private var path = NavigationPath()
    @State private var step: Step?
    @State private var width: CGFloat = 1000

    var body: some View {
        let rolls = store.library.developing ?? []
        NavigationStack(path: $path) {
            Group { if wide { columns(rolls) } else { list(rolls) } }
                .overlay { if rolls.isEmpty && store.library.canManageStock && (!wide || scanned.isEmpty) { ContentUnavailableView("Nothing to develop", systemImage: "testtube.2", description: Text(store.computer == nil ? "Rolls appear here when you finish them, with every frame you logged." : "Rolls appear here when you finish them, and leave once they're scanned.")) } }
                .navigationTitle("Lab")
                .navigationDestination(for: Int.self) { FinishedRollView(rollId: $0) }
                .syncing()
                .sheet(item: $step) { StepView(step: $0) }
        }
        .onChange(of: again) { _, n in if n > 0 { path = NavigationPath() } }
    }

    private static let stages = [("Ready to develop", "exposed"), ("At the lab", "at_lab"), ("Ready to scan", "developed"), ("Scanned", "scanned")]
    private func at(_ status: String, _ rolls: [Roll]) -> [Roll] {
        let here = rolls.filter { $0.status == status }
        return status == "scanned" ? here.sorted { ($0.scannedOn ?? "") > ($1.scannedOn ?? "") } : here
    }
    /// Scanned on the computer, which only sends them as contact sheets.
    private var scanned: [SheetRoll] { store.canAdd ? [] : Array((store.sheets.book.rolls ?? []).prefix(30)) }
    private var note: some View { UpdateNote(what: "follow rolls to the lab and back") }
    private var shotsNote: some View { UpdateNote(what: "see and edit the shots on every finished roll", version: "1.3.1 or later") }
    private var needsUpdate: Bool { !store.library.canManageStock && store.notebook.syncedAt != nil }
    /// Desktop 1.3.0 and earlier leave out the shots of finished rolls. Ones logged on this phone are here anyway.
    private func shotsMissing(_ rolls: [Roll]) -> Bool { !store.canAdd && rolls.contains { $0.frames == nil } }

    private func list(_ rolls: [Roll]) -> some View {
        ScrollView {
            VStack(spacing: 14) {
                if needsUpdate { note } else if shotsMissing(rolls) { shotsNote }
                ForEach(Self.stages, id: \.1) { title, status in
                    let here = at(status, rolls)
                    if !here.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(title).foregroundStyle(.secondary).accessibilityAddTraits(.isHeader)
                            LazyVStack(alignment: .leading, spacing: 10) { ForEach(here) { row($0) } }
                        }
                        .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 8).lightTable()
                    }
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 8)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.paper)
    }

    /// Side by side, so a roll moves to the right as it goes.
    private func columns(_ rolls: [Roll]) -> some View {
        ScrollView {
            if needsUpdate { note.padding() } else if shotsMissing(rolls) { shotsNote.padding() }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16, alignment: .topLeading), count: width < 900 ? 2 : 4), alignment: .leading, spacing: 24) {
                ForEach(Self.stages, id: \.1) { title, status in
                    let here = at(status, rolls), sheets = status == "scanned" ? scanned : []
                    VStack(alignment: .leading, spacing: 12) {
                        HStack { Text(title).font(.app(.title3)); Text("\(here.count + sheets.count)").foregroundStyle(.secondary) }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                        ForEach(here) { r in card { row(r) } }
                        ForEach(sheets) { r in
                            card {
                                onTable(r.film, r.format, [r.code, r.camera, r.scannedOn.map { "scanned \(dayText($0, .dateTime.day().month(.abbreviated)))" }].compactMap { $0 }.joined(separator: " · ")) {
                                    Button("Open contact sheet") { store.show(sheet: r.id) }
                                }
                            }
                        }
                        if here.isEmpty && sheets.isEmpty { Text("None").foregroundStyle(.secondary) }
                    }
                }
            }
            .padding(20)
        }
        .background(Color.paper)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
    private func card(@ViewBuilder _ content: () -> some View) -> some View { content().padding(14).lightTable() }

    private func row(_ r: Roll) -> some View { onTable(r.film, r.format, details(r), opens: r.frames != nil ? r.id : nil) { actions(r) } }

    /// The canister and the words open the roll. The buttons are beside that, not in it, so a tap near one can't be taken for the other.
    private func onTable(_ film: String, _ format: String, _ details: String, opens id: Int? = nil, @ViewBuilder _ actions: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 16) {
            link(id) { CanisterView(film, format: format, height: 78) }.accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                link(id) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(film).font(.app(.title3, .medium))
                        Text(details).font(.app(.subheadline)).foregroundStyle(.secondary)
                    }
                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true) // or a long name is cut short
                }
                .accessibilityIdentifier("finished-\(film)")
                actions().buttonStyle(WordButton(main: true))
            }
        }
    }
    @ViewBuilder
    private func link(_ id: Int?, @ViewBuilder _ label: () -> some View) -> some View {
        if let id { NavigationLink(value: id) { label().contentShape(.rect) }.buttonStyle(.plain) } else { label() }
    }

    @ViewBuilder
    private func actions(_ r: Roll) -> some View {
        switch r.status {
        case "exposed":
            Actions {
                Button("Send to lab") { step = Step(roll: r, to: "at_lab") }
                Button("Developed at home") { step = Step(roll: r, to: "developed") }.buttonStyle(WordButton())
            }
        case "at_lab": Button("Mark developed") { step = Step(roll: r, to: "developed") }
        case "developed": if store.canAdd { Button("Mark scanned") { step = Step(roll: r, to: "scanned") } }
        default: EmptyView()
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

/// A finished roll with its frames.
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
                    HStack(spacing: 16) {
                        CanisterView(roll.film, format: roll.format, height: 92)
                        VStack(alignment: .leading, spacing: 2) { Text(roll.film).font(.app(.title2)); if let c = roll.code { Text(c).foregroundStyle(.secondary) } }
                    }
                    .paperRow().listRowSeparator(.hidden)
                    row("Camera", lib.camera(roll.cameraId)?.name)
                    row("Shot at", "ISO \(roll.shotIso ?? roll.boxIso)")
                    row("Loaded", day(roll.loadedOn))
                    row("Finished", day(roll.finishedOn))
                    row("Lab", roll.lab.map { $0 == "home" ? "Developed at home" : $0 })
                    row("Developed", day(roll.returnedOn))
                    row("Scanned", day(roll.scannedOn))
                    row("Film and development", (roll.priceCents ?? 0) + (roll.devCostCents ?? 0) > 0 ? money((roll.priceCents ?? 0) + (roll.devCostCents ?? 0)) : nil)
                }
                Section {
                    ForEach(roll.shots) { f in
                        Button { editing = f } label: { FrameRow(frame: f, lens: lib.lens(f.lensId)?.name, photo: store.photo(f)) }.buttonStyle(.plain).paperRow().accessibilityIdentifier("frame-\(f.number)")
                    }
                } header: { Heading(roll.shots.isEmpty ? "No frames logged" : counted(roll.shots.count, "frame")) }
                if store.computer == nil && roll.id < 0 { Button("Delete this roll", role: .destructive) { deleting = true }.frame(minHeight: 44).paperRow() }
            }
            .paperList()
            .navigationTitle(roll.film).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { ShotLogLink(title: "Export shot log (CSV)", roll: roll) } }
            .sheet(item: $editing) { FrameEditor(frame: $0, roll: roll) }
            .confirmationDialog("Delete this roll?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete roll", role: .destructive) { dismiss(); store.delete(roll) }
            } message: { Text("Its \(counted(roll.shots.count, "frame"))\(roll.shots.contains { store.photo($0) != nil } ? " and reference photos" : "") will be deleted for good.") }
        } else { ContentUnavailableView("This roll is no longer here", systemImage: "film") }
    }
    @ViewBuilder
    private func row(_ name: String, _ value: String?) -> some View { if let value { LabeledContent(name, value: value).paperRow() } }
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
                }
                if !sending && !scanning { Section { LabeledContent("Development cost") { TextField("None", text: $cost).keyboardType(.decimalPad).multilineTextAlignment(.trailing) } } }
            }
            .paperForm()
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
