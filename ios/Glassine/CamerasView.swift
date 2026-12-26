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
        List {
            if let e = store.saveError { Section { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
            Section {
                ForEach(lib.camerasInUse) { cam in
                    if let roll = lib.roll(in: cam) {
                        if wide {
                            Button { store.path = [roll.id] } label: { CameraRow(name: lib.title(cam), roll: roll).contentShape(.rect) }.buttonStyle(.plain)
                                .listRowBackground(store.path.last.flatMap { store.roll($0)?.id } == roll.id ? Color(.tertiarySystemFill) : nil)
                        } else { NavigationLink(value: roll.id) { CameraRow(name: lib.title(cam), roll: roll) } }
                    } else {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) { Text(lib.title(cam)).font(.headline); Text("Empty").foregroundStyle(.secondary) }
                            Spacer()
                            Button("Load film") { loading = cam }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                        }
                        .frame(minHeight: 52)
                    }
                }
            }
        }
        .overlay {
            if lib.camerasInUse.isEmpty {
                ContentUnavailableView {
                    Label("No cameras yet", systemImage: "camera")
                } description: {
                    Text(store.canAdd ? "Add the camera you're shooting with to start logging." : store.notebook.syncedAt == nil ? "They appear after the first sync." : "Add your cameras in Glassine on your computer, then pull down to sync.")
                } actions: {
                    if store.canAdd { Button("Add a camera") { adding = true }.buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.large) }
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

private struct CameraRow: View {
    let name: String, roll: Roll
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(name).font(.headline)
                Text("\(roll.film) at \(String(roll.shotIso ?? roll.boxIso))").foregroundStyle(.secondary)
            }
            Spacer()
            if roll.logMode != "roll_only" {
                Text("\(roll.nextNumber - 1)\(roll.exposures.map { "/\($0)" } ?? "")").font(.title3.monospacedDigit()).foregroundStyle(.secondary)
                    .accessibilityLabel("\(roll.nextNumber - 1) frames shot")
            }
        }
        .frame(minHeight: 52)
    }
}

/// Shows at a glance whether anything is still waiting to be sent.
struct SyncButton: View {
    @Environment(Store.self) private var store
    let action: () -> Void
    var body: some View {
        let n = store.unsent
        Button(action: action) {
            if store.sync == .syncing { ProgressView() }
            else if trouble { Label("Sync problem", systemImage: "exclamationmark.icloud").foregroundStyle(.red) }
            else if n > 0 { HStack(spacing: 6) { Image(systemName: "arrow.triangle.2.circlepath").accessibilityHidden(true); Text("\(n) to sync") } } // a toolbar shows only a Label's icon
            else { Label("Synced", systemImage: "checkmark.icloud") }
        }
        .accessibilityIdentifier("sync")
    }
    private var trouble: Bool {
        if case .failed = store.sync { return true }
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
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(r.film).foregroundStyle(.primary)
                                    Text([counted(rolls.filter { same($0, r) }.count, "roll"), r.exposures.map { "\($0) exposures" }, r.expiresOn.map { "expires \(dayText($0, .dateTime.month(.abbreviated).year()))" }].compactMap { $0 }.joined(separator: " · "))
                                        .font(.subheadline).foregroundStyle(.secondary)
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
                if chosen != nil { Section("Shoot at ISO") { TextField("ISO", text: $iso).keyboardType(.numberPad) } }
            }
            .overlay {
                if rolls.isEmpty && parked.isEmpty {
                    ContentUnavailableView {
                        Label("No \(formatNames[camera.format] ?? camera.format) film in stock", systemImage: "film")
                    } description: { Text(store.canAdd ? "Add the film you have, then load it." : "Add it on the Stock tab, then sync.") } actions: {
                        if store.canAdd { Button("Add film") { adding = NewFilm(format: camera.format, once: true) }.buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.large) }
                    }
                }
            }
            .sheet(item: $adding) { AddFilmView(start: $0) }
            .navigationTitle("Load \(camera.name)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Load") {
                        guard let r = chosen, let n = Int(iso), n > 0 else { return }
                        store.load(r, into: camera, iso: n)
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
        VStack(alignment: .leading, spacing: 4) {
            Text(roll.film).font(.headline)
            Text([roll.code, roll.shots.isEmpty ? "no frames logged" : "\(roll.nextNumber - 1)\(roll.exposures.map { " of \($0)" } ?? "") shot", roll.storage?.capitalized].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
        }
    }
}
