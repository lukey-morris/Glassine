import GlassineCore
import MapKit
import PhotosUI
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
    @State private var chosenPhoto: PhotosPickerItem?
    @State private var photoError = false
    @State private var moving = false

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
                    ApertureAndShutter(apertureName: label("Aperture", "aperture"), shutterName: label("Shutter", "shutter"), lens: lib.lens(draft.lensId), aperture: $draft.aperture, shutter: $draft.shutter, before: (frame.aperture, frame.shutter))
                    Picker("Exposure compensation", selection: $draft.exposureComp) {
                        Text("None").tag(Double?.none)
                        ForEach(compensations, id: \.self) { Text($0.formatted(.number.sign(strategy: .always()).precision(.fractionLength(0...2)))).tag(Double?.some($0)) }
                    }
                    if lib.canLogDetails { FocusAndMode(focus: $focus, mode: $draft.exposureMode) }
                    ExtrasLink(text: $draft.filter)
                }
                taken
                FrameLocation(frame: draft, saved: frame.spot) { moving = true }
                Section("Notes") { TextField("Notes", text: $draft.notes.orEmpty, axis: .vertical).lineLimit(3...).accessibilityIdentifier("notes") }
                if lib.canLogDetails {
                    Section("Double exposure") {
                        ForEach(Array(extras.enumerated()), id: \.element.id) { i, e in
                            Button { adding = false; exposure = e } label: { LabeledContent("Exposure \(i + 2)", value: [apertureText(e.aperture), e.shutter.map(Scales.shown)].compactMap { $0 }.joined(separator: " · ")) }.foregroundStyle(.primary)
                        }
                        Button("Add another exposure", systemImage: "plus") { adding = true; exposure = store.another(on: draft) }
                    }
                }
                Section("Reference photo") {
                    if let p = store.photo(frame) { Image(uiImage: p).resizable().scaledToFit().frame(maxHeight: 260).frame(maxWidth: .infinity) }
                    else if frame.hasPhoto { Text("It's on your computer.").foregroundStyle(.secondary) }
                    if CameraPicker.available { Button("Take a photo", systemImage: "camera") { takingPhoto = true } }
                    // Apple's own picker, so Glassine only ever sees the photo that's chosen and needs no permission.
                    PhotosPicker(selection: $chosenPhoto, matching: .images) { Label("Choose from your photos", systemImage: "photo.on.rectangle") }.accessibilityIdentifier("choosePhoto")
                    if photoError { Text("That photo couldn\u{2019}t be opened. Choose another one.").font(.app(.footnote)).foregroundStyle(.red) }
                }
            }
            .paperForm()
            .navigationTitle("Frame \(frame.number)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { done() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { store.edit(frame, in: roll, changes); done() }.disabled(!Focus.isValid(focus)) }
            }
            .sheet(item: $exposure) { ExposureEditor($0, frame: frame, roll: roll, isNew: adding) }
            .onChange(of: chosenPhoto) { _, item in
                guard let item else { return }
                photoError = false
                Task {
                    if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) { store.setPhoto(image, for: frame) } else { photoError = true }
                    chosenPhoto = nil // so the same one can be chosen again
                }
            }
            .fullScreenCover(isPresented: $moving) { SpotPicker(frame: frame, roll: store.roll(roll.id) ?? roll, start: draft.spot) { if $0 != draft.spot { draft.spot = $0 } } }
            .fullScreenCover(isPresented: $takingPhoto) { CameraPicker { store.setPhoto($0, for: frame) }.ignoresSafeArea() }
        }
        .onDisappear(perform: keep)
    }

    /// When it was taken, to the minute.
    private var taken: some View {
        Section {
            if let at = LocalTime.date(draft.takenAt) {
                DatePicker("Taken", selection: Binding(get: { at }, set: { draft.takenAt = LocalTime.string($0) }), displayedComponents: [.date, .hourAndMinute]).accessibilityIdentifier("taken")
            } else {
                Button("Add a date and time", systemImage: "calendar.badge.plus") { draft.takenAt = LocalTime.string(roll.likelyTime(of: frame, now: .now)) }.accessibilityIdentifier("addTaken")
            }
        } footer: {
            if timeChanged {
                if let was = LocalTime.date(frame.takenAt) { Text("Was \(was.formatted(.dateTime.day().month().year().hour().minute())). Save to keep the change.") }
                else { Text("Save to keep it.") }
            }
        }
    }
    private var timeChanged: Bool { draft.takenAt != frame.takenAt && (LocalTime.date(frame.takenAt) == nil || draft.takenAt?.prefix(16) != frame.takenAt?.replacingOccurrences(of: " ", with: "T").prefix(16)) }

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
        if draft.spot != frame.spot { c["lat"] = Value(draft.lat); c["lng"] = Value(draft.lng) }
        if timeChanged { c["taken_at"] = Value(draft.takenAt) }
        if draft.notes != frame.notes { c["notes"] = Value(draft.notes) }
        if focus != Focus.shown(frame.focus) { c["focus"] = Value(Focus.stored(focus)) }
        if draft.exposureMode != frame.exposureMode { c["exposure_mode"] = Value(draft.exposureMode) }
        return c
    }
}

/// Where the frame was taken. The small map doesn't move, so it never gets in the way of scrolling.
private struct FrameLocation: View {
    let frame: Frame, saved: Spot?
    let change: () -> Void
    private var near: Bool { frame.placePoint == 1 }

    var body: some View {
        Section {
            if let spot = frame.spot {
                Map(initialPosition: .region(MKCoordinateRegion(center: spot.coordinate, latitudinalMeters: near ? 12000 : 1200, longitudinalMeters: near ? 12000 : 1200)), interactionModes: []) {
                    Marker("Frame \(frame.number)", systemImage: "camera.fill", coordinate: spot.coordinate).tint(Color.amber)
                }
                .allowsHitTesting(false) // it still took some drags meant for the page
                .id("\(spot)") // or it stays where it was first drawn
                .frame(height: 180).listRowInsets(EdgeInsets())
                .accessibilityElement(children: .ignore).accessibilityLabel("Map of where this frame was taken").accessibilityIdentifier("frameMap")
            } else { Text("No location saved").foregroundStyle(.secondary) }
            Button(frame.spot == nil ? "Add a location" : "Change location", systemImage: "mappin.and.ellipse", action: change).accessibilityIdentifier("changeLocation")
            if let spot = frame.spot {
                Button("Open in Maps", systemImage: "map") {
                    let item = MKMapItem(placemark: MKPlacemark(coordinate: spot.coordinate))
                    item.name = "\(frame.number)"
                    item.openInMaps()
                }
            }
        } header: { Text("Location") } footer: { if let note { Text(note) } }
    }

    private var note: String? {
        if frame.spot != saved {
            guard let now = frame.spot else { return "Location removed. Save to keep it that way." }
            guard let saved else { return "Location added. Save to keep it." }
            return "Moved \(distance(saved.metres(to: now))). Save to keep it."
        }
        guard let place = frame.location, !place.isEmpty, frame.spot != nil else { return nil }
        return near ? "Somewhere in \(place)" : place
    }
}
