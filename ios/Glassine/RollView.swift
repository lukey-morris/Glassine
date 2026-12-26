import GlassineCore
import SwiftUI

/// The loaded roll: one big button to log a frame, and the frames so far.
struct RollView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isWide) private var wide
    let rollId: Int
    /// Closes the roll where it's shown beside the cameras.
    var close: (() -> Void)?
    @State private var width: CGFloat = 0
    @State private var next: [String: Value] = [:] // chosen for the next shot, not carried over
    @State private var undo: Frame?
    @State private var editing: Frame?
    @State private var photoFor: Frame?
    @State private var doubling: Frame?
    @State private var finishing = false
    @State private var takingOut = false
    @State private var timing = false
    @State private var metering = false
    @State private var taps = 0
    @AppStorage(Setting.saveLocation) private var saveLocation = true
    @AppStorage(Setting.vibrate) private var vibrate = true
    @AppStorage(Setting.keepAwake) private var keepAwake = false

    var body: some View {
        if let roll = store.roll(rollId), roll.status == "loaded", roll.cameraId != nil { content(roll) } else {
            ContentUnavailableView("This roll is no longer loaded", systemImage: "film")
        }
    }

    /// Room for a frame's details beside the frames.
    private var beside: Bool { wide && width >= 700 }
    private func leave() { if let close { close() } else { dismiss() } }

    private func content(_ roll: Roll) -> some View {
        HStack(spacing: 0) {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(roll.film).font(.title2.bold())
                        Text([store.library.camera(roll.cameraId)?.name, "ISO \(roll.shotIso ?? roll.boxIso)", roll.code].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                        if saveLocation && store.location.denied { Label("Location is off, so shots won't be on your map.", systemImage: "location.slash").font(.footnote).foregroundStyle(.secondary).padding(.top, 4) }
                    }
                }
                Section(roll.shots.isEmpty ? "" : "Frames") {
                    ForEach(roll.shots.reversed()) { f in
                        Button { editing = f } label: { FrameRow(frame: f, lens: store.library.lens(f.lensId)?.name, photo: store.photo(f)) }.buttonStyle(.plain)
                            .listRowBackground(beside && editing?.id == f.id ? Color(.tertiarySystemFill) : nil)
                            .accessibilityIdentifier("frame-\(f.number)")
                            .swipeActions { Button("Delete", role: .destructive) { store.delete(f, in: roll); if undo?.id == f.id { undo = nil }; if editing?.id == f.id { editing = nil } } }
                    }
                }
            }
            .overlay { if roll.shots.isEmpty { ContentUnavailableView("No frames yet", systemImage: "camera.aperture", description: Text("Tap Log shot each time you press the shutter.")) } }
            .safeAreaInset(edge: .bottom) { controls(roll) }
            if beside, let f = editing {
                Divider()
                FrameEditor(frame: f, roll: roll) { if editing?.id == f.id { editing = nil } }.id(f.id).frame(width: min(400, width * 0.45))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: beside) { editing = nil } // the editor saves itself
        .navigationTitle(store.library.camera(roll.cameraId)?.name ?? "Roll").navigationBarTitleDisplayMode(.inline)
        .toolbar(wide ? .automatic : .hidden, for: .tabBar) // on a phone, room for the big button
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Finish roll") { finishing = true } }
            ToolbarItem(placement: .topBarTrailing) {
                Menu("More", systemImage: "ellipsis.circle") {
                    Button("Long exposure", systemImage: "timer") { timing = true }
                    ShotLogLink(title: "Export shot log (CSV)", roll: roll)
                    if store.library.canManageStock { Button("Take out of the camera", systemImage: "eject") { takingOut = true } }
                }
            }
        }
        .sheet(isPresented: $takingOut) { TakeOutView(roll: roll) { leave() } }
        .sheet(isPresented: $timing) {
            LongExposureView(roll: roll, metered: Reciprocity.seconds(next["shutter"]?.string)) { shutter in
                next["shutter"] = .string(shutter)
                shoot()
            }
        }
        .confirmationDialog("Finish this roll?", isPresented: $finishing, titleVisibility: .visible) {
            Button("Finish roll") { store.finish(roll); leave() }
        } message: { Text("\(counted(roll.shots.count, "frame")) logged. The roll moves to the Lab tab, ready to develop.") }
        .sheet(item: Binding(get: { beside ? nil : editing }, set: { if !beside { editing = $0 } })) { FrameEditor(frame: $0, roll: roll) }
        .sheet(item: $doubling) { f in ExposureEditor(ExtraExposure(lensId: f.lensId, aperture: f.aperture, shutter: f.shutter), frame: f, roll: roll, isNew: true) }
        .fullScreenCover(item: $photoFor) { f in CameraPicker { store.setPhoto($0, for: f) }.ignoresSafeArea() }
        .fullScreenCover(isPresented: $metering) { LightMeterView(library: store.library, roll: roll, next: $next, undo: $undo) }
        .sensoryFeedback(.impact, trigger: taps) { _, _ in vibrate }
        .onAppear {
            if saveLocation { store.location.start() }
            UIApplication.shared.isIdleTimerDisabled = keepAwake
        }
        .onDisappear {
            store.location.stop()
            UIApplication.shared.isIdleTimerDisabled = false
        }
    }

    private func shoot() {
        undo = store.quickShot(rollId, set: next)
        next = [:]
        taps += 1
    }

    /// Only for a time chosen for this shot. One carried over may be corrected already.
    @ViewBuilder
    private func longExposure(_ roll: Roll) -> some View {
        if let t = Reciprocity.seconds(next["shutter"]?.string), t >= 1 {
            Button { timing = true } label: {
                HStack(spacing: 12) {
                    Text(longOffer(roll.film, metered: t)).font(.callout).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Label("Timer", systemImage: "timer").font(.callout.weight(.semibold))
                }
                .padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 48).background(.fill.tertiary, in: .rect(cornerRadius: 16)).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityIdentifier("longExposure")
        }
    }

    private func controls(_ roll: Roll) -> some View {
        let lib = store.library
        let c = Notebook.carried(roll, in: lib)
        let lens = lib.lens(next["lens_id"].map(\.int) ?? c.lensId)
        let aperture = next["aperture"].map(\.double) ?? c.aperture
        let shutter = next["shutter"].map(\.string) ?? c.shutter
        return VStack(spacing: 12) {
            longExposure(roll)
            HStack(spacing: 8) {
                Chip(title: lens?.name ?? "Lens", chosen: next["lens_id"] != nil) {
                    ForEach(lib.lensesInUse()) { l in Button(lib.title(l)) { next["lens_id"] = .int(l.id) } }
                }
                Chip(title: apertureText(aperture) ?? "Aperture", chosen: next["aperture"] != nil) {
                    ForEach(Scales.apertures(for: lens, including: aperture), id: \.self) { a in Button(apertureText(a)!) { next["aperture"] = .double(a) } }
                }
                Chip(title: shutter.map(shutterText) ?? "Shutter", chosen: next["shutter"] != nil) {
                    ForEach(Scales.shutters, id: \.self) { s in Button(Scales.shown(s)) { next["shutter"] = .string(s) } }
                }
                if device == "iPhone" { // the iPad's layout comes later
                    Button { metering = true } label: { Image(systemName: "gauge.with.needle").font(.body.weight(.semibold)).frame(width: 44, height: 44).foregroundStyle(Color(.systemBackground)).background(Color(.label), in: .circle) }
                        .buttonStyle(.plain).accessibilityLabel("Light meter").accessibilityIdentifier("lightMeter")
                }
            }
            Button {
                shoot()
            } label: { Text("Log shot \(roll.nextNumber)").font(.title2.bold()).frame(maxWidth: .infinity, minHeight: 76) }
                .buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 20)).tint(Color.softAmber).foregroundStyle(Color.primary)
                .accessibilityIdentifier("logShot")
            HStack {
                Button("Undo", systemImage: "arrow.uturn.backward") {
                    if let u = undo { if editing?.id == u.id { editing = nil }; store.delete(u, in: roll) }
                    undo = nil
                }
                .disabled(undo == nil)
                Spacer()
                if lib.canLogDetails, let last = roll.shots.last {
                    Button("Double \(last.number)", systemImage: "square.on.square") { doubling = last }.accessibilityLabel("Another exposure on frame \(last.number)")
                    Spacer()
                }
                if CameraPicker.available, let last = roll.shots.last {
                    Button("Photo for \(last.number)", systemImage: "camera") { photoFor = last }
                }
            }
            .frame(minHeight: 44)
        }
        .padding(.horizontal, 16).padding(.top, 12).background(.bar)
    }
}

/// Back into storage: unused film returns to stock, a part-shot roll waits with its frames.
private struct TakeOutView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let roll: Roll
    let done: () -> Void
    @State private var unused: Bool
    @State private var place: String?

    init(roll: Roll, done: @escaping () -> Void) {
        self.roll = roll
        self.done = done
        _unused = State(initialValue: roll.shots.isEmpty)
        _place = State(initialValue: roll.storage)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Film", value: roll.film)
                    if roll.shots.isEmpty { Picker("This roll is", selection: $unused) { Text("Unused").tag(true); Text("Part-shot").tag(false) } }
                    PlacePicker(place: $place)
                } footer: {
                    Text(unused ? "It goes back into stock." : "It keeps its \(counted(roll.shots.count, "frame")) and waits on the Stock tab until you load it again.")
                }
            }
            .navigationTitle("Take out film").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Take out") { dismiss(); store.unload(roll, unused: unused, storage: place); done() } }
            }
        }
        .presentationDetents([.medium])
    }
}

private struct Chip<Items: View>: View {
    let title: String, chosen: Bool
    @ViewBuilder let items: Items
    var body: some View {
        Menu { items } label: {
            Text(title).lineLimit(1).minimumScaleFactor(0.7).font(.callout.weight(chosen ? .semibold : .regular)).frame(maxWidth: .infinity, minHeight: 44).padding(.horizontal, 8)
                .background(chosen ? AnyShapeStyle(Color.amber.opacity(0.25)) : AnyShapeStyle(.fill.tertiary), in: .capsule)
        }
        .foregroundStyle(.primary)
        .menuOrder(.fixed)
    }
}

struct FrameRow: View {
    let frame: Frame, lens: String?, photo: UIImage?
    var body: some View {
        HStack(spacing: 12) {
            Text("\(frame.number)").font(.headline.monospacedDigit()).frame(minWidth: 28, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                settings.font(.callout)
                HStack(spacing: 8) {
                    if let t = LocalTime.date(frame.takenAt) { Text(t, format: .dateTime.day().month().hour().minute()).lineLimit(1).fixedSize() }
                    if frame.lat != nil { Image(systemName: "location.fill").accessibilityLabel("Has a location") }
                    if let e = frame.exposures { Text("\(e.count + 1) exposures").lineLimit(1).fixedSize() }
                    if let n = frame.notes { Text(n).lineLimit(1) }
                }
                .font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
            if let photo { Image(uiImage: photo).resizable().scaledToFill().frame(width: 44, height: 44).clipShape(.rect(cornerRadius: 8)).accessibilityLabel("Reference photo") }
            else if frame.hasPhoto { Image(systemName: "photo").foregroundStyle(.secondary).accessibilityLabel("Reference photo on your computer") }
        }
        .frame(minHeight: 48).contentShape(.rect)
    }
    /// Assumed values are grey and in italics, so a guess never looks like a record.
    private var settings: Text {
        let parts = [("aperture", apertureText(frame.aperture)), ("shutter", frame.shutter.map(shutterText)), ("lens_id", lens)].compactMap { k, v in v.map { (k, $0) } }
        guard !parts.isEmpty else { return Text("No settings").foregroundStyle(.secondary) }
        return parts.enumerated().reduce(Text("")) { out, p in
            let t = Text(p.element.1)
            return out + (p.offset > 0 ? Text(" · ") : Text("")) + (frame.isAssumed(p.element.0) ? t.italic().foregroundStyle(.secondary) : t)
        }
    }
}
