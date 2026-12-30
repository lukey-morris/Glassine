import GlassineCore
import SwiftUI

/// The loaded roll: one big button to log a frame, and the frames so far.
struct RollView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isWide) private var wide
    @Environment(\.tabIsOpen) private var shown
    /// The roll it was opened on.
    let opened: Int
    /// Closes the roll where it's shown beside the cameras.
    var close: (() -> Void)?
    @State private var width: CGFloat = 0
    @ScaledMetric(relativeTo: .subheadline) private var backWidth: CGFloat = 104 // so the letter still shows in large text
    @State private var swapped: Int? // to another film back of the same camera
    @State private var asking: OtherSetting?
    @State private var typed: (apertures: [Double], shutters: [String]) = ([], []) // from Other…, so they stay on the dials
    @State private var next: [String: Value] = [:] // chosen for the next shot, not carried over
    @State private var undo: Frame?
    @State private var editing: Frame?
    @State private var photoFor: Frame?
    @State private var doubling: Frame?
    @State private var finishing = false
    @State private var takingOut = false
    @State private var timing = false
    @State private var metering = false
    @State private var choosing = false
    @State private var off: [String] = [] // came off after the last shot
    @State private var taps = 0
    @AppStorage(Setting.saveLocation) private var saveLocation = true
    @AppStorage(Setting.vibrate) private var vibrate = true
    @AppStorage(Setting.keepAwake) private var keepAwake = false

    init(rollId: Int, close: (() -> Void)? = nil) { opened = rollId; self.close = close }
    private var rollId: Int { swapped ?? opened }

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
                VStack(spacing: 10) {
                    if let cam = store.library.camera(roll.cameraId), cam.takesBacks { backs(cam, on: roll) }
                    HStack(spacing: 16) {
                        CanisterView(roll.film, format: roll.format, height: 92)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(roll.film).font(.app(.title2))
                            Text(["ISO \(roll.shotIso ?? roll.boxIso)", roll.code].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true) // or a long name is cut short in larger text
                        Text("\(roll.nextNumber - 1)").font(.number(76)).lineLimit(1).fixedSize().accessibilityLabel("\(roll.nextNumber - 1) frames shot")
                    }
                    if let of = roll.exposures, of > 0 { FrameScale(shot: roll.nextNumber - 1, of: of) }
                    if let c = roll.check { RenumberedNote(frames: c) { store.checked(roll) } }
                    if !off.isEmpty { Text("\(off.formatted(.list(type: .and))) \(off.count == 1 ? "is" : "are") off again.").font(.app(.footnote)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("offAgain") }
                    if saveLocation && store.location.denied { Label("Location is off, so shots won't be on your map.", systemImage: "location.slash").font(.app(.footnote)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }
                }
                .paperRow().listRowSeparator(.hidden)
                Group {
                    if roll.shots.isEmpty { Text("No frames yet. Tap Log shot each time you press the shutter.").foregroundStyle(.secondary).paperRow().listRowSeparator(.hidden) }
                    ForEach(roll.shots.reversed()) { f in
                        Button { editing = f } label: { FrameRow(frame: f, lens: store.library.lens(f.lensId)?.name, photo: store.photo(f)) }.buttonStyle(.plain)
                            .paperRow(beside && editing?.id == f.id ? .softAmber : .clear)
                            .accessibilityIdentifier("frame-\(f.number)")
                            .swipeActions { Button("Delete", role: .destructive) { store.delete(f, in: roll); if undo?.id == f.id { undo = nil }; if editing?.id == f.id { editing = nil } }.tint(Color.deleteRed) }
                    }
                }
            }
            .paperList()
            .background { TabFinder() } // the app can open here, before the list of cameras has been on screen
            .safeAreaInset(edge: .bottom) { controls(roll) }
            if beside, let f = editing {
                Divider()
                FrameEditor(frame: f, roll: roll) { if editing?.id == f.id { editing = nil } }.id(f.id).frame(width: min(400, width * 0.45))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: store.opened) { swapped = nil } // a widget asked for its own roll
        .onChange(of: beside) { editing = nil } // the editor saves itself
        .navigationTitle(store.library.camera(roll.cameraId)?.name ?? "Roll").navigationBarTitleDisplayMode(.inline)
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
        .sheet(item: $asking) { s in
            OtherValue(setting: s) { v in
                if let a = v.double, s == .aperture { typed.apertures.append(a) }
                if let t = v.string, s == .shutter { typed.shutters.append(t) }
                next[s.rawValue] = v
            }
        }
        .sheet(isPresented: $choosing) { ExtrasSheet(text: Binding(get: { store.extrasOn(roll, next: next) }, set: { next["filter"] = Value($0); off = [] })) }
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
        .sheet(item: $doubling) { f in ExposureEditor(store.another(on: f), frame: f, roll: roll, isNew: true) }
        .fullScreenCover(item: $photoFor) { f in CameraPicker { store.setPhoto($0, for: f) }.ignoresSafeArea() }
        .fullScreenCover(isPresented: $metering) { LightMeterView(library: store.library, roll: roll, next: $next, undo: $undo) }
        .sensoryFeedback(.impact, trigger: taps) { _, _ in vibrate }
        .onChange(of: shown, initial: true) { _, now in
            if now { watch() } else { rest(); editing = nil } // on an iPad, another tab was chosen. The editor saves itself.
        }
        .onAppear { if shown { watch() } }
        .onDisappear(perform: rest)
    }

    /// The camera's film backs, to swap between.
    @ViewBuilder
    private func backs(_ camera: Camera, on roll: Roll) -> some View {
        let all = store.library.rolls(in: camera)
        if all.count > 1 {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: backWidth), spacing: 12)], spacing: 8) {
                ForEach(all) { r in
                    let on = r.id == roll.id
                    Button { swap(to: r) } label: {
                        HStack(spacing: 8) {
                            CanisterView(r.film, format: r.format, height: 36)
                            VStack(alignment: .leading, spacing: 0) {
                                Text("Back \(r.back ?? "")").font(.app(.subheadline, on ? .semibold : .medium))
                                Text("\(r.nextNumber - 1)\(r.exposures.map { "/\($0)" } ?? "")").font(.app(.footnote).monospacedDigit()).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                        }
                        .lineLimit(1).frame(minHeight: 48).contentShape(.rect)
                        .overlay(alignment: .bottom) { Rectangle().fill(on ? Color.amberLine : .hairline).frame(height: on ? 2 : 1) }
                    }
                    .buttonStyle(PressButton()).accessibilityElement(children: .ignore).accessibilityLabel("Back \(r.back ?? ""), \(r.film), \(r.nextNumber - 1) shot")
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton).accessibilityIdentifier("back-\(r.back ?? "")")
                }
            }
            Text("Back \(roll.back ?? "") is on the camera.").font(.app(.footnote)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    private func swap(to r: Roll) {
        guard r.id != store.roll(rollId)?.id else { return }
        (next, undo, editing, typed, off) = ([:], nil, nil, ([], []), [])
        if close != nil { store.path = [r.id] } else { swapped = r.id } // beside the cameras, the list shows which one is open
    }

    private func watch() {
        if saveLocation { store.location.start() }
        UIApplication.shared.isIdleTimerDisabled = keepAwake
    }
    private func rest() {
        store.location.stop()
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func shoot() {
        undo = store.quickShot(rollId, set: next)
        off = Extras.once(undo?.filter, list: store.notebook.extras)
        next = [:]
        taps += 1
    }

    /// Only for a time chosen for this shot. One carried over may be corrected already.
    @ViewBuilder
    private func longExposure(_ roll: Roll) -> some View {
        if let t = Reciprocity.seconds(next["shutter"]?.string), t >= 1 {
            Button { timing = true } label: {
                HStack(spacing: 12) {
                    Text(longOffer(roll.film, metered: t)).font(.app(.callout)).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Label("Timer", systemImage: "timer").font(.app(.callout, .semibold))
                }
                .padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 48).background(.fill.quaternary, in: .rect(cornerRadius: 14)).contentShape(.rect)
            }
            .buttonStyle(PressButton()).accessibilityIdentifier("longExposure")
        }
    }

    /// What's on for the next shot. What comes off after it says so.
    private func extrasText(_ roll: Roll) -> Text {
        let on = store.extrasOn(roll, next: next), once = Extras.once(on, list: store.notebook.extras)
        guard on != nil else { return Text("Filters and accessories").fontWeight(.medium) }
        return Extras.entries(on).enumerated().reduce(Text("On: ").fontWeight(.medium)) { out, e in
            out + Text((e.offset > 0 ? ", " : "") + e.element).fontWeight(.medium) + (once.contains(e.element) ? Text(" (one\u{00A0}shot)").foregroundStyle(.secondary) : Text(""))
        }
    }

    private func controls(_ roll: Roll) -> some View {
        let lib = store.library
        let c = Notebook.carried(roll, in: lib)
        let lens = lib.lens(next["lens_id"].map(\.int) ?? c.lensId)
        let aperture = next["aperture"].map(\.double) ?? c.aperture
        let shutter = next["shutter"].map(\.string) ?? c.shutter
        let odd = Scales.odd(on: roll)
        let apertures = Set(Scales.apertures(for: lens, including: c.aperture) + odd.apertures + typed.apertures + [aperture].compactMap { $0 }).sorted(), shutters = shutterStops(including: odd.shutters + typed.shutters + [c.shutter, shutter])
        return VStack(spacing: 4) {
            longExposure(roll)
            HStack(spacing: 20) {
                Menu { ForEach(lib.lensesInUse()) { l in Button(lib.title(l)) { next["lens_id"] = .int(l.id) } } } label: { Word { Text(lens?.name ?? "Lens") } }.menuOrder(.fixed)
                Spacer(minLength: 0)
                if device == "iPhone" { // the iPad's layout comes later
                    Button("Light meter") { metering = true }.buttonStyle(WordButton()).fixedSize().accessibilityIdentifier("lightMeter")
                }
            }
            Button { choosing = true } label: {
                HStack(spacing: 12) {
                    extrasText(roll).lineLimit(3).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.secondary)
                }
                .font(.app(.callout)).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(PressButton()).accessibilityElement(children: .ignore).accessibilityLabel("Filters and accessories").accessibilityValue(store.extrasOn(roll, next: next) ?? "None").accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("extras")
            SettingDial(name: "Aperture", values: apertures.map { apertureText($0)! }, value: apertureText(aperture), chosen: next["aperture"] != nil, blank: c.aperture == nil) { t in
                next["aperture"] = apertures.first { apertureText($0) == t }.map { .double($0) }
            } other: { asking = .aperture }
            SettingDial(name: "Shutter", values: shutters.map(shutterText), value: shutter.map(shutterText), chosen: next["shutter"] != nil, blank: c.shutter == nil) { t in
                next["shutter"] = shutters.first { shutterText($0) == t }.map { .string($0) }
            } other: { asking = .shutter }
            Button { shoot() } label: { Text("Log shot \(roll.nextNumber)\(roll.back.map { " on back \($0)" } ?? "")").font(.app(.title2, .semibold)) }
                .buttonStyle(BigButton(height: 66)).accessibilityIdentifier("logShot")
            HStack {
                Button("Undo") {
                    if let u = undo { if editing?.id == u.id { editing = nil }; store.undo(u, in: roll, next: &next); off = [] }
                    undo = nil
                }
                .disabled(undo == nil)
                Spacer()
                if lib.canLogDetails, let last = roll.shots.last {
                    Button("Double \(last.number)") { doubling = last }.accessibilityLabel("Another exposure on frame \(last.number)")
                    Spacer()
                }
                if CameraPicker.available, let last = roll.shots.last {
                    Button("Photo for \(last.number)") { photoFor = last }
                }
            }
            .buttonStyle(WordButton()).padding(.top, 4)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // larger, and there would be no room left for the frames
        .padding(.horizontal, 20).padding(.top, 4).background(Color.paper).overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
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
            .paperForm()
            .navigationTitle("Take out film").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Take out") { dismiss(); store.unload(roll, unused: unused, storage: place); done() } }
            }
        }
        .presentationDetents([.medium])
    }
}

struct FrameRow: View {
    let frame: Frame, lens: String?, photo: UIImage?
    @Environment(\.dynamicTypeSize) private var type
    var body: some View {
        HStack(spacing: 12) {
            Text("\(frame.number)").font(.app(.title3, .medium).monospacedDigit()).frame(minWidth: 28, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                settings.font(.app(.callout))
                HStack(spacing: 8) {
                    if let t = LocalTime.date(frame.takenAt) { Text(t, format: .dateTime.day().month().hour().minute()).lineLimit(1).fixedSize() }
                    if frame.lat != nil { Image(systemName: "location.fill").accessibilityLabel("Has a location") }
                    if let e = frame.exposures { Text("\(e.count + 1) exposures").lineLimit(1).fixedSize() }
                    if let on = frame.filter, type < .xxLarge { Text(on).lineLimit(1) }
                    if let n = frame.notes { Text(n).lineLimit(1) }
                }
                .font(.app(.footnote)).foregroundStyle(.secondary)
                if let on = frame.filter, type >= .xxLarge { Text(on).lineLimit(3).font(.app(.footnote)).foregroundStyle(.secondary) }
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
