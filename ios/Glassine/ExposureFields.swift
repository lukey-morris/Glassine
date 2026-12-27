import GlassineCore
import SwiftUI

let modeNames = [("manual", "Manual"), ("program", "Program"), ("aperture", "Aperture priority"), ("shutter", "Shutter priority")]

/// Focus distance and exposure mode, for a frame or one of its extra exposures.
struct FocusAndMode: View {
    @Binding var focus: String
    @Binding var mode: String?
    var body: some View {
        LabeledContent("Focus distance") {
            HStack(spacing: 8) {
                TextField("Metres", text: $focus).keyboardType(.decimalPad).multilineTextAlignment(.trailing).accessibilityIdentifier("focus")
                Button("∞") { focus = "∞" }.buttonStyle(.bordered).accessibilityLabel("Infinity")
            }
        }
        if !Focus.isValid(focus) { Text("Enter metres, like 1.5").font(.app(.footnote)).foregroundStyle(.red) }
        Picker("Exposure mode", selection: $mode) {
            Text("Not recorded").tag(String?.none)
            ForEach(modeNames, id: \.0) { Text($0.1).tag(String?.some($0.0)) }
        }
    }
}

/// A second or later exposure on the same frame.
struct ExposureEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let frame: Frame, roll: Roll, isNew: Bool
    private let before: ExtraExposure
    @State private var draft: ExtraExposure
    @State private var focus: String

    init(_ exposure: ExtraExposure, frame: Frame, roll: Roll, isNew: Bool) {
        self.frame = frame; self.roll = roll; self.isNew = isNew
        before = exposure
        _draft = State(initialValue: exposure)
        _focus = State(initialValue: Focus.shown(exposure.focus))
    }

    var body: some View {
        let lib = store.library
        NavigationStack {
            Form {
                Section {
                    Picker("Lens", selection: $draft.lensId) {
                        Text("None").tag(Int?.none)
                        ForEach(lib.lensesInUse(including: before.lensId)) { Text(lib.title($0)).tag(Int?.some($0.id)) }
                    }
                    Picker("Aperture", selection: $draft.aperture) {
                        Text("Not recorded").tag(Double?.none)
                        ForEach(Scales.apertures(for: lib.lens(draft.lensId), including: draft.aperture, halfStops: true), id: \.self) { Text(apertureText($0)!).tag(Double?.some($0)) }
                    }
                    Picker("Shutter", selection: $draft.shutter) {
                        Text("Not recorded").tag(String?.none)
                        ForEach(Scales.shutters + [before.shutter].compactMap { $0 }.filter { !Scales.shutters.contains($0) }, id: \.self) { Text(Scales.shown($0)).tag(String?.some($0)) }
                    }
                    FocusAndMode(focus: $focus, mode: $draft.exposureMode)
                    TextField("Filter", text: $draft.filter.orEmpty)
                }
                Section("Notes") { TextField("Notes", text: $draft.notes.orEmpty, axis: .vertical).lineLimit(3...) }
                if !isNew { Section { Button("Delete this exposure", role: .destructive) { store.delete(before, of: frame, in: roll); dismiss() } } }
            }
            .paperForm()
            .navigationTitle(isNew ? "Another exposure" : "Edit exposure").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Add" : "Save") {
                        var e = draft
                        if focus != Focus.shown(before.focus) { e.focus = Focus.stored(focus) }
                        store.save(e, of: frame, in: roll)
                        dismiss()
                    }.disabled(!Focus.isValid(focus))
                }
            }
        }
    }
}

extension Binding where Value == String? {
    var orEmpty: Binding<String> { Binding<String>(get: { wrappedValue ?? "" }, set: { wrappedValue = $0.isEmpty ? nil : $0 }) }
}
