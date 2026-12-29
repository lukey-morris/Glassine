import GlassineCore
import SwiftUI

/// Cameras and lenses: adding and correcting them, and putting away what's no longer used.
struct GearView: View {
    struct Item: Identifiable, Hashable {
        let kind: Notebook.Gear, gearId: Int, name: String, serial: String?, archived: Bool, inUse: Bool
        var id: String { "\(kind.rawValue)-\(gearId)" }
    }
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var adding: Notebook.Gear?

    var body: some View {
        let lib = store.library
        let cameras = lib.cameras.map { Item(kind: .cameras, gearId: $0.id, name: $0.name, serial: $0.serial, archived: $0.isArchived, inUse: lib.roll(in: $0) != nil) }
        let lenses = lib.lenses.map { Item(kind: .lenses, gearId: $0.id, name: $0.name, serial: $0.serial, archived: $0.isArchived, inUse: false) }
        NavigationStack {
            List {
                section("Cameras", cameras.filter { !$0.archived })
                section("Lenses", lenses.filter { !$0.archived })
                section("Archived", (cameras + lenses).filter(\.archived))
            }
            .overlay { if cameras.isEmpty && lenses.isEmpty { ContentUnavailableView("No gear yet", systemImage: "camera", description: Text(store.canAdd ? "Tap the plus to add your cameras and lenses." : "Add your cameras and lenses in Glassine on your computer.")) } }
            .paperForm()
            .navigationTitle("Gear").navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Item.self) { GearEditor(item: $0) }
            .toolbar {
                ToolbarItem(placement: store.canAdd ? .cancellationAction : .confirmationAction) { Button("Done") { dismiss() } }
                if store.canAdd {
                    ToolbarItem(placement: .primaryAction) {
                        Menu("Add gear", systemImage: "plus") {
                            Button("Add a camera", systemImage: "camera") { adding = .cameras }
                            Button("Add a lens", systemImage: "camera.aperture") { adding = .lenses }
                        }
                    }
                }
            }
            .sheet(item: $adding) { NewGear(kind: $0) }
        }
    }

    @ViewBuilder
    private func section(_ title: String, _ items: [Item]) -> some View {
        if !items.isEmpty {
            Section(title) {
                ForEach(items) { i in
                    NavigationLink(value: i) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(i.name)
                            if let s = i.serial { Text(s).font(.app(.subheadline).monospacedDigit()).foregroundStyle(.secondary) }
                        }
                        .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("gear-\(i.name)")
                }
            }
        }
    }
}

/// What can be typed about a camera or lens.
private struct GearDraft: Equatable {
    var name = "", serial = "", format = "35mm", lensId: Int?, widest = "", backs = false

    var trimmedName: String { name.trimmingCharacters(in: .whitespaces) }
    var trimmedSerial: String { serial.trimmingCharacters(in: .whitespaces) }
    var maxAperture: Double? { Double(widest.replacingOccurrences(of: ",", with: ".")).flatMap { $0 >= 0.5 && $0 <= 64 ? $0 : nil } }
    var isValid: Bool { !trimmedName.isEmpty && (widest.isEmpty || maxAperture != nil) }

    @MainActor func isTaken(_ kind: Notebook.Gear, _ lib: Library, except id: Int? = nil) -> Bool {
        lib.isTaken(kind, name: trimmedName, format: format, serial: trimmedSerial, except: id)
    }
}

private struct GearFields: View {
    @Environment(Store.self) private var store
    let kind: Notebook.Gear
    @Binding var draft: GearDraft
    var inUse = false, taken = false, rolls = 0

    var body: some View {
        let lib = store.library
        Section {
            LabeledContent("Name") { TextField(kind == .cameras ? "Like Nikon FM2" : "Like Nikkor 50mm f/1.8", text: $draft.name).multilineTextAlignment(.trailing).autocorrectionDisabled().accessibilityIdentifier("gearName") }
            if kind == .cameras {
                Picker("Film format", selection: $draft.format) { ForEach(["35mm", "120", "sheet", "half_frame"] + (lib.formats ?? []).map(\.name), id: \.self) { Text(formatNames[$0] ?? $0).tag($0) } }.disabled(inUse)
                Picker("Usual lens", selection: $draft.lensId) {
                    Text("None").tag(Int?.none)
                    ForEach(lib.lensesInUse(including: draft.lensId)) { Text(lib.title($0)).tag(Int?.some($0.id)) }
                }
            } else {
                LabeledContent("Widest aperture") { TextField("Like 1.8", text: $draft.widest).keyboardType(.decimalPad).multilineTextAlignment(.trailing).accessibilityIdentifier("widest") }
            }
            SerialField(serial: $draft.serial)
        } footer: {
            if taken { Text("You already have a \(draft.trimmedName). Add a serial number to tell them apart.").foregroundStyle(.red) }
            else if kind == .cameras { Text("New rolls in this camera start with its usual lens.") }
        }
        if kind == .cameras { BacksField(on: $draft.backs, rolls: rolls) }
    }
}

/// Lets a camera hold a roll in each of its film backs.
private struct BacksField: View {
    @Environment(Store.self) private var store
    @Binding var on: Bool
    /// How many are in it now.
    let rolls: Int
    @State private var refused = false
    var body: some View {
        if store.library.canUseBacks {
            Section {
                Toggle("Takes film backs", isOn: Binding(get: { on }, set: { v in
                    refused = !v && rolls > 1
                    if !refused { on = v }
                })).tint(Color.amber).accessibilityIdentifier("backs")
            } footer: {
                if refused { Text("Finish or take out the other rolls first.").foregroundStyle(.red) } else { Text("Lets you load more than one roll at a time.") }
            }
        }
    }
}

private struct SerialField: View {
    @Binding var serial: String
    var body: some View {
        LabeledContent("Serial number") { TextField("None", text: $serial).multilineTextAlignment(.trailing).textInputAutocapitalization(.characters).autocorrectionDisabled().accessibilityIdentifier("serial") }
    }
}

struct NewGear: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let kind: Notebook.Gear
    @State private var draft = GearDraft()

    var body: some View {
        let taken = draft.isTaken(kind, store.library)
        NavigationStack {
            Form { GearFields(kind: kind, draft: $draft, taken: taken) }
                .paperForm()
                .navigationTitle(kind == .cameras ? "Add a camera" : "Add a lens").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Add") {
                            if kind == .cameras { store.addCamera(draft.trimmedName, format: draft.format, lensId: draft.lensId, serial: draft.trimmedSerial, backs: draft.backs) }
                            else { store.addLens(draft.trimmedName, maxAperture: draft.maxAperture, serial: draft.trimmedSerial) }
                            dismiss()
                        }
                        .disabled(!draft.isValid || taken)
                    }
                }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct GearEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let item: GearView.Item
    @State private var draft = GearDraft()
    @State private var before = GearDraft()

    private var gearId: Int { store.notebook.current(item.gearId) }

    var body: some View {
        // Paired, only the serial number and film backs can be changed here.
        let rolls = item.kind == .cameras ? store.library.camera(gearId).map { store.library.rolls(in: $0).count } ?? 0 : 0
        let full = store.canAdd, taken = full && draft != before && draft.isTaken(item.kind, store.library, except: gearId)
        Form {
            if full { GearFields(kind: item.kind, draft: $draft, inUse: item.inUse, taken: taken, rolls: rolls) } else {
                Section { SerialField(serial: $draft.serial) }
                if item.kind == .cameras { BacksField(on: $draft.backs, rolls: rolls) }
            }
            Section {
                Button(item.archived ? "Unarchive" : "Archive") { store.setArchived(!item.archived, item.kind, gearId); dismiss() }.frame(minHeight: 44).disabled(item.inUse)
            } footer: {
                Text(item.inUse ? "There\u{2019}s film in this camera. Finish the roll or take it out before you archive it."
                    : item.archived ? "It goes back in your lists." : "It leaves your lists but stays on the rolls you shot with it. You can bring it back at any time.")
            }
        }
        .paperForm()
        .navigationTitle(item.name).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Save") { save(); dismiss() }.disabled(draft == before || !draft.isValid || taken) } }
        .onAppear {
            guard before.name.isEmpty else { return }
            before.name = item.name
            before.serial = item.serial ?? ""
            if let c = store.library.camera(gearId), item.kind == .cameras { before.format = c.format; before.lensId = c.defaultLensId; before.backs = c.takesBacks }
            if let l = store.library.lens(gearId), item.kind == .lenses { before.widest = l.maxAperture.map { $0.formatted(.number.grouping(.never).locale(Locale(identifier: "en_US_POSIX"))) } ?? "" }
            draft = before
        }
    }

    private func save() {
        if draft.trimmedSerial != before.serial { store.setSerial(draft.trimmedSerial, item.kind, gearId) }
        var f: [String: Value] = [:]
        if draft.trimmedName != before.name { f["name"] = .string(draft.trimmedName) }
        if draft.format != before.format { f["format"] = .string(draft.format) }
        if draft.lensId != before.lensId { f["default_lens_id"] = Value(draft.lensId) }
        if draft.widest != before.widest { f["max_aperture"] = Value(draft.maxAperture) }
        if draft.backs != before.backs { f["backs"] = .int(draft.backs ? 1 : 0) }
        store.change(item.kind, gearId, f)
    }
}
