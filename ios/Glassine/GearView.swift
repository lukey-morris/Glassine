import GlassineCore
import SwiftUI

/// Cameras and lenses: serial numbers, and putting away what's no longer used. New gear is added on the computer.
struct GearView: View {
    struct Item: Identifiable, Hashable {
        let kind: Notebook.Gear, gearId: Int, name: String, serial: String?, archived: Bool, inUse: Bool
        var id: String { "\(kind.rawValue)-\(gearId)" }
    }
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss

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
            .overlay { if cameras.isEmpty && lenses.isEmpty { ContentUnavailableView("No gear yet", systemImage: "camera", description: Text("Add your cameras and lenses in Glassine on your computer.")) } }
            .navigationTitle("Gear").navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Item.self) { GearEditor(item: $0) }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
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
                            if let s = i.serial { Text(s).font(.subheadline.monospaced()).foregroundStyle(.secondary) }
                        }
                        .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("gear-\(i.name)")
                }
            }
        }
    }
}

private struct GearEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let item: GearView.Item
    @State private var serial: String

    init(item: GearView.Item) { self.item = item; _serial = State(initialValue: item.serial ?? "") }

    var body: some View {
        let typed = serial.trimmingCharacters(in: .whitespaces)
        Form {
            Section { LabeledContent("Serial number") { TextField("None", text: $serial).multilineTextAlignment(.trailing).textInputAutocapitalization(.characters).autocorrectionDisabled().accessibilityIdentifier("serial") } }
            Section {
                Button(item.archived ? "Unarchive" : "Archive") { store.setArchived(!item.archived, item.kind, item.gearId); dismiss() }.frame(minHeight: 44).disabled(item.inUse)
            } footer: {
                Text(item.inUse ? "There\u{2019}s film in this camera. Finish the roll or take it out before you archive it."
                    : item.archived ? "It goes back in your lists." : "It leaves your lists but stays on the rolls you shot with it. You can bring it back at any time.")
            }
        }
        .navigationTitle(item.name).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Save") { store.setSerial(typed, item.kind, item.gearId); dismiss() }.disabled(typed == (item.serial ?? "")) } }
    }
}
