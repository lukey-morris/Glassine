import GlassineCore
import MapKit
import SwiftUI

struct FrameEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isWide) private var wide
    let frame: Frame, roll: Roll
    /// Set when it's shown beside the frames, not in a sheet of its own.
    var close: (() -> Void)?
    @State private var settled = false // saved, or cancelled
    @State private var draft: Frame
    @State private var focus: String
    @State private var exposure: ExtraExposure?
    @State private var adding = false
    @State private var takingPhoto = false

    init(frame: Frame, roll: Roll, close: (() -> Void)? = nil) { self.frame = frame; self.roll = roll; self.close = close; _draft = State(initialValue: frame); _focus = State(initialValue: Focus.shown(frame.focus)) }

    var body: some View {
        let lib = store.library
        NavigationStack {
            Form {
                if frame.assumed != nil {
                    Section {
                        Text("Settings marked with a question mark were carried over from the frame before.").font(.app(.footnote)).foregroundStyle(.secondary)
                        Button("Yes, they're right") { store.edit(frame, in: roll, changes.merging(["assumed": .null]) { $1 }); done() }
                    }
                }
                Section {
                    Picker(label("Lens", "lens_id"), selection: $draft.lensId) {
                        Text("None").tag(Int?.none)
                        ForEach(lib.lensesInUse(including: frame.lensId)) { Text(lib.title($0)).tag(Int?.some($0.id)) }
                    }
                    Picker(label("Aperture", "aperture"), selection: $draft.aperture) {
                        Text("Not recorded").tag(Double?.none)
                        ForEach(Scales.apertures(for: lib.lens(draft.lensId), including: frame.aperture, halfStops: true), id: \.self) { Text(apertureText($0)!).tag(Double?.some($0)) }
                    }
                    Picker(label("Shutter", "shutter"), selection: $draft.shutter) {
                        Text("Not recorded").tag(String?.none)
                        ForEach(shutters, id: \.self) { Text(Scales.shown($0)).tag(String?.some($0)) }
                    }
                    Picker("Exposure compensation", selection: $draft.exposureComp) {
                        Text("None").tag(Double?.none)
                        ForEach(compensations, id: \.self) { Text($0.formatted(.number.sign(strategy: .always()).precision(.fractionLength(0...2)))).tag(Double?.some($0)) }
                    }
                    if lib.canLogDetails { FocusAndMode(focus: $focus, mode: $draft.exposureMode) }
                    TextField("Filter", text: $draft.filter.orEmpty)
                }
                if let lat = frame.lat, let lng = frame.lng { FrameMap(frame: frame, at: CLLocationCoordinate2D(latitude: lat, longitude: lng)) }
                Section("Notes") { TextField("Notes", text: $draft.notes.orEmpty, axis: .vertical).lineLimit(3...).accessibilityIdentifier("notes") }
                if lib.canLogDetails {
                    Section("Double exposure") {
                        ForEach(Array(extras.enumerated()), id: \.element.id) { i, e in
                            Button { adding = false; exposure = e } label: { LabeledContent("Exposure \(i + 2)", value: [apertureText(e.aperture), e.shutter.map(Scales.shown)].compactMap { $0 }.joined(separator: " · ")) }.foregroundStyle(.primary)
                        }
                        Button("Add another exposure", systemImage: "plus") { adding = true; exposure = ExtraExposure(lensId: draft.lensId, aperture: draft.aperture, shutter: draft.shutter) }
                    }
                }
                Section("Reference photo") {
                    if let p = store.photo(frame) { Image(uiImage: p).resizable().scaledToFit().frame(maxHeight: 260).frame(maxWidth: .infinity) }
                    else if frame.hasPhoto { Text("It's on your computer.").foregroundStyle(.secondary) }
                    if CameraPicker.available { Button(store.photo(frame) == nil && !frame.hasPhoto ? "Take a photo" : "Replace the photo", systemImage: "camera") { takingPhoto = true } }
                    else if store.photo(frame) == nil && !frame.hasPhoto { Text("This device has no camera.").foregroundStyle(.secondary) }
                }
            }
            .paperForm()
            .navigationTitle("Frame \(frame.number)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { done() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { store.edit(frame, in: roll, changes); done() }.disabled(!Focus.isValid(focus)) }
            }
            .sheet(item: $exposure) { ExposureEditor($0, frame: frame, roll: roll, isNew: adding) }
            .fullScreenCover(isPresented: $takingPhoto) { CameraPicker { store.setPhoto($0, for: frame) }.ignoresSafeArea() }
        }
        .onDisappear(perform: keep)
    }

    private func done() { settled = true; if let close { close() } else { dismiss() } }
    /// On an iPad, choosing another frame or turning the iPad closes this one. That saves it, so nothing typed is lost.
    private func keep() {
        guard wide, !settled, Focus.isValid(focus), !changes.isEmpty, store.roll(roll.id)?.shots.contains(where: { $0.id == frame.id }) == true else { return }
        settled = true
        store.edit(frame, in: roll, changes)
    }

    /// Read afresh, as they're saved on their own.
    private var extras: [ExtraExposure] { store.roll(roll.id)?.shots.first { $0.id == frame.id }?.exposures ?? [] }
    private func label(_ name: String, _ field: String) -> String { frame.isAssumed(field) ? "\(name)?" : name }
    private var shutters: [String] { Scales.shutters + [frame.shutter].compactMap { $0 }.filter { !Scales.shutters.contains($0) } }
    private var compensations: [Double] {
        let steps: [Double] = [-3, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 3]
        return (steps + [frame.exposureComp].compactMap { $0 }.filter { !steps.contains($0) }).sorted()
    }

    /// Only what was changed here, so an edit made on the computer meanwhile isn't undone.
    private var changes: [String: Value] {
        var c: [String: Value] = [:]
        if draft.lensId != frame.lensId { c["lens_id"] = Value(draft.lensId) }
        if draft.aperture != frame.aperture { c["aperture"] = Value(draft.aperture) }
        if draft.shutter != frame.shutter { c["shutter"] = Value(draft.shutter) }
        if draft.exposureComp != frame.exposureComp { c["exposure_comp"] = Value(draft.exposureComp) }
        if draft.filter != frame.filter { c["filter"] = Value(draft.filter) }
        if draft.notes != frame.notes { c["notes"] = Value(draft.notes) }
        if focus != Focus.shown(frame.focus) { c["focus"] = Value(Focus.stored(focus)) }
        if draft.exposureMode != frame.exposureMode { c["exposure_mode"] = Value(draft.exposureMode) }
        return c
    }
}

/// Where the frame was taken. The small map doesn't move, so it never gets in the way of scrolling.
private struct FrameMap: View {
    let frame: Frame, at: CLLocationCoordinate2D
    private var near: Bool { frame.placePoint == 1 }
    private var place: String? { frame.location.flatMap { $0.isEmpty ? nil : $0 } }

    var body: some View {
        Section {
            Map(initialPosition: .region(MKCoordinateRegion(center: at, latitudinalMeters: near ? 12000 : 1200, longitudinalMeters: near ? 12000 : 1200)), interactionModes: []) {
                Marker("Frame \(frame.number)", systemImage: "camera.fill", coordinate: at).tint(Color.amber)
            }
            .frame(height: 180).listRowInsets(EdgeInsets())
            .accessibilityElement(children: .ignore).accessibilityLabel("Map of where this frame was taken").accessibilityIdentifier("frameMap")
            Button("Open in Maps", systemImage: "map") {
                let item = MKMapItem(placemark: MKPlacemark(coordinate: at))
                item.name = "\(frame.number)"
                item.openInMaps()
            }
        } header: { Text("Location") } footer: {
            if let place { Text(near ? "Somewhere in \(place)" : place) }
        }
    }
}
