import GlassineCore
import SwiftUI

/// Home: what's in each camera.
struct CamerasView: View {
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @State private var loading: Camera?
    @State private var showGear = false
    @State private var adding = false
    @State private var metering = false

    var body: some View {
        @Bindable var store = store
        let lib = store.library
        Group {
            if wide {
                NavigationSplitView {
                    cameras(lib).navigationSplitViewColumnWidth(360) // room for the title between the buttons
                } detail: {
                    if let id = store.path.last { RollView(rollId: id) { store.path = [] }.id(id) }
                    else { ContentUnavailableView("No roll open", systemImage: "camera", description: Text("Choose a camera with film in it to log your shots.")) }
                }
            } else {
                NavigationStack(path: $store.path) { cameras(lib).navigationDestination(for: Int.self) { RollView(rollId: $0) } }
            }
        }
        .sheet(isPresented: $showGear) { GearView() }
        .sheet(isPresented: $adding) { NewGear(kind: .cameras) }
        .sheet(item: $loading) { cam in LoadView(camera: cam) { store.path = [$0] } }
    }

    private func cameras(_ lib: Library) -> some View {
        ScrollView {
            LazyVStack(spacing: 18) {
                if let e = store.saveError { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading) }
                ForEach(lib.camerasInUse) { cam in
                    if cam.takesBacks, !lib.rolls(in: cam).isEmpty {
                        BacksCard(camera: cam, open: wide ? store.path.last.flatMap { store.roll($0)?.id } : nil) { store.path = [$0] } load: { loading = cam }
                    } else if let roll = lib.roll(in: cam) {
                        let open = wide && store.path.last.flatMap { store.roll($0)?.id } == roll.id
                        Button { store.path = [roll.id] } label: { CameraCard(name: lib.title(cam), roll: roll, open: open).contentShape(.rect) }.buttonStyle(.plain)
                            .accessibilityAddTraits(open ? .isSelected : [])
                    } else {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) { Text("Empty").font(.app(.title3, .medium)); Text(lib.title(cam)).foregroundStyle(.secondary) }
                            Spacer()
                            Button("Load film") { loading = cam }.buttonStyle(WordButton(main: true))
                        }
                        .padding(.horizontal, 18).padding(.vertical, 14)
                        .overlay { Corners().stroke(Color.tick, lineWidth: 1.5).allowsHitTesting(false) }
                    }
                }
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
        }
        .background(Color.paper)
        .overlay {
            if lib.camerasInUse.isEmpty {
                ContentUnavailableView {
                    Label("No cameras yet", systemImage: "camera")
                } description: {
                    Text(store.canAdd ? "Add the camera you're shooting with to start logging." : store.notebook.syncedAt == nil ? "They appear after the first sync." : "Add your cameras in Glassine on your computer, then pull down to sync.")
                } actions: {
                    if store.canAdd { Button("Add a camera") { adding = true }.buttonStyle(WordButton(main: true)) }
                }
            }
        }
        .navigationTitle("Cameras").navigationBarTitleDisplayMode(.large)
        .syncing()
        .fullScreenCover(isPresented: $metering) { LightMeterView(library: lib) }
        .toolbar {
            if device == "iPhone", !lib.camerasInUse.isEmpty { ToolbarItem(placement: .topBarTrailing) { Button("Light meter", systemImage: "gauge.with.needle") { metering = true } } }
            if lib.canManageStock { ToolbarItem(placement: .topBarTrailing) { Button("Gear", systemImage: "camera.badge.ellipsis") { showGear = true } } }
        }
    }
}

/// What's in a camera, framed as if you were looking through it.
private struct CameraCard: View {
    let name: String, roll: Roll, open: Bool
    @Environment(\.dynamicTypeSize) private var type
    var body: some View {
        let shot = roll.nextNumber - 1, counts = roll.logMode != "roll_only", large = type.isAccessibilitySize
        VStack(spacing: 12) {
            HStack(spacing: 16) {
                CanisterView(roll.film, format: roll.format, height: 92)
                if large { Spacer(minLength: 0) } else { words }
                if counts { Text("\(shot)").font(.number(76)).lineLimit(1).fixedSize().accessibilityLabel(roll.exposures.map { "\(shot) of \($0) frames shot" } ?? "\(shot) frames shot") }
            }
            if large { words } // they need the whole width
            if counts, let of = roll.exposures, of > 0 { FrameScale(shot: shot, of: of) }
        }
        .padding(.horizontal, 18).padding(.top, 16).padding(.bottom, 12)
        .overlay { Corners().stroke(open ? AnyShapeStyle(Color.amberLine) : AnyShapeStyle(.primary), lineWidth: open ? 3 : 1.5) }
    }
    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(roll.film).font(.app(.title3, .medium))
            Text(name).foregroundStyle(.secondary)
            Text("ISO \(String(roll.shotIso ?? roll.boxIso))").foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A camera with film backs: a row for each, and room for another.
private struct BacksCard: View {
    @Environment(Store.self) private var store
    let camera: Camera
    /// The roll shown beside the cameras on an iPad.
    let open: Int?
    let show: (Int) -> Void, load: () -> Void

    var body: some View {
        let lib = store.library, rolls = lib.rolls(in: camera), last = lib.roll(in: camera)?.id
        let beside = rolls.contains { $0.id == open } // the open one is on the camera, whichever was used last
        VStack(alignment: .leading, spacing: 0) {
            Text(lib.title(camera)).font(.app(.title3, .medium)).padding(.bottom, 10)
            ForEach(rolls) { r in
                Button { show(r.id) } label: { row(r, last: rolls.count > 1 && r.id == last && !beside) }.buttonStyle(.plain)
                    .accessibilityAddTraits(open == r.id ? .isSelected : []).accessibilityIdentifier("open-back-\(r.back ?? "")")
            }
            Rectangle().fill(Color.hairline).frame(height: 1)
            Button("Load a back", action: load).buttonStyle(WordButton()).padding(.top, 6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 18).padding(.top, 16).padding(.bottom, 10)
        .overlay { Corners().stroke(.primary, lineWidth: 1.5).allowsHitTesting(false) }
    }

    private func row(_ r: Roll, last: Bool) -> some View {
        HStack(spacing: 14) {
            CanisterView(r.film, format: r.format, height: 56)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.film).font(.app(.body, .medium))
                Text("Back \(r.back ?? ""), ISO \(String(r.shotIso ?? r.boxIso))").font(.app(.subheadline)).foregroundStyle(.secondary)
                if last { Text("Used last").font(.app(.footnote, .medium)) }
            }
            .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
            if r.logMode != "roll_only" { Text("\(r.nextNumber - 1)").font(.number(48)).lineLimit(1).fixedSize().accessibilityLabel(r.exposures.map { "\(r.nextNumber - 1) of \($0) frames shot" } ?? "\(r.nextNumber - 1) frames shot") }
        }
        .padding(.vertical, 10).frame(minHeight: 72)
        .background { if open == r.id { Color.softAmber.padding(.horizontal, -10) } }
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
        .contentShape(.rect)
    }
}

/// When the roll went in, for one that's loaded in Glassine later than in the camera.
struct LoadedOn: View {
    @Binding var date: Date
    var body: some View { DatePicker("Loaded", selection: $date, in: ...Date.now, displayedComponents: [.date, .hourAndMinute]).accessibilityIdentifier("loadedOn") }
}

/// Shows at a glance whether anything is still waiting to be sent.
struct SyncButton: View {
    @Environment(Store.self) private var store
    let action: () -> Void
    var body: some View {
        let n = store.unsent
        Button(action: action) {
            if store.sync == .syncing || store.groupStatus == .syncing { ProgressView() }
            else if trouble { Label("Sync problem", systemImage: "exclamationmark.icloud").foregroundStyle(.red) }
            else if n > 0, !store.isSharing { HStack(spacing: 6) { Image(systemName: "arrow.triangle.2.circlepath").accessibilityHidden(true); Text("\(n) to sync") } } // a toolbar shows only a Label's icon
            else { Label("Synced", systemImage: "checkmark.icloud") }
        }
        .accessibilityIdentifier("sync")
    }
    private var trouble: Bool {
        if case .failed = store.isSharing ? .idle : store.sync { return true }
        if case .failed = store.groupStatus { return true }
        return !store.notebook.refused.isEmpty || !store.notebook.refusedPhotos.isEmpty || !store.sheets.book.refused.isEmpty || store.sheets.problem != nil
    }
}

struct LoadView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let camera: Camera
    let loaded: (Int) -> Void
    @State private var chosen: Roll?
    @State private var iso = ""
    @State private var loadedOn = Date.now
    @State private var adding: NewFilm?

    var body: some View {
        let rolls = store.library.inStock.filter { $0.format == camera.format }
        // One line per film and expiry, not one per roll.
        let kinds = rolls.reduce(into: [Roll]()) { out, r in if !out.contains(where: { same($0, r) }) { out.append(r) } }
        let parked = (store.library.parked ?? []).filter { $0.format == camera.format }
        NavigationStack {
            List {
                if !parked.isEmpty {
                    Section("Part-shot") {
                        ForEach(parked) { r in
                            Button { store.reload(r, into: camera); dismiss(); loaded(r.id) } label: { PartShotText(roll: r).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain)
                        }
                    }
                }
                Section(rolls.isEmpty ? "" : "Film in stock") {
                    ForEach(kinds) { r in
                        Button { chosen = r; iso = String(r.boxIso) } label: {
                            HStack(spacing: 14) {
                                CanisterView(r.film, format: r.format, height: 46)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(r.film).foregroundStyle(.primary)
                                    Text([counted(rolls.filter { same($0, r) }.count, "roll"), r.exposures.map { "\($0) exposures" }, r.expiresOn.map { "expires \(dayText($0, .dateTime.month(.abbreviated).year()))" }].compactMap { $0 }.joined(separator: " · "))
                                        .font(.app(.subheadline)).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if chosen?.id == r.id { Image(systemName: "checkmark").foregroundStyle(.tint) }
                            }
                            .frame(minHeight: 44).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(chosen?.id == r.id ? .isSelected : [])
                    }
                }
                if chosen != nil {
                    Section("Shoot at ISO") { TextField("ISO", text: $iso).keyboardType(.numberPad) }
                    Section { LoadedOn(date: $loadedOn) }
                }
            }
            .paperForm()
            .overlay {
                if rolls.isEmpty && parked.isEmpty {
                    ContentUnavailableView {
                        Label("No \(formatNames[camera.format] ?? camera.format) film in stock", systemImage: "film")
                    } description: { Text(store.canAdd ? "Add the film you have, then load it." : "Add it on the Stock tab, then sync.") } actions: {
                        if store.canAdd { Button("Add film") { adding = NewFilm(format: camera.format, once: true) }.buttonStyle(WordButton(main: true)) }
                    }
                }
            }
            .sheet(item: $adding) { AddFilmView(start: $0) }
            .navigationTitle(store.library.freeBack(in: camera).map { "Load back \($0)" } ?? "Load \(camera.name)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Load") {
                        guard let r = chosen, let n = Int(iso), n > 0 else { return }
                        store.load(r, into: camera, iso: n, at: loadedOn)
                        dismiss()
                        loaded(r.id)
                    }
                    .disabled(chosen == nil || (Int(iso) ?? 0) <= 0)
                }
            }
        }
    }
    private func same(_ a: Roll, _ b: Roll) -> Bool { a.stockId == b.stockId && a.expiresOn == b.expiresOn && a.exposures == b.exposures }
}

struct PartShotText: View {
    let roll: Roll
    var body: some View {
        HStack(spacing: 14) {
            CanisterView(roll.film, format: roll.format, height: 46)
            VStack(alignment: .leading, spacing: 4) {
                Text(roll.film).font(.app(.body, .medium))
                Text([roll.code, roll.shots.isEmpty ? "no frames logged" : "\(roll.nextNumber - 1)\(roll.exposures.map { " of \($0)" } ?? "") shot", roll.storage?.capitalized].compactMap { $0 }.joined(separator: " · ")).font(.app(.subheadline)).foregroundStyle(.secondary)
            }
        }
    }
}
