import GlassineCore
import SwiftUI

/// Film waiting to be shot: what there is, where it's kept and what expires first.
struct StockView: View {
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @State private var chosen: String?
    @State private var find = ""
    @State private var place: String?
    @State private var adding: NewFilm?
    @State private var loading: Roll?

    var body: some View {
        Group {
            if wide {
                NavigationSplitView { films.navigationSplitViewColumnWidth(360) } detail: {
                    // The first film until one is chosen, or when the chosen one has run out.
                    let groups = StockGroup.all(store.library.inStock)
                    if let g = groups.first(where: { $0.id == chosen }) ?? groups.first { GroupView(id: g.id).id(g.id) }
                    else { ContentUnavailableView("No film in stock", systemImage: "film.stack") }
                }
            } else {
                NavigationStack { films.navigationDestination(for: String.self) { GroupView(id: $0) } }
            }
        }
        .sheet(item: $adding) { AddFilmView(start: $0) }
        .sheet(item: $loading) { ChooseCameraView(roll: $0) }
    }

    @ViewBuilder
    private var films: some View {
        let lib = store.library
        let places = Array(Set(lib.inStock.compactMap(\.storage))).sorted()
        let words = find.split(separator: " ")
        let shown = lib.inStock.filter { r in (place == nil || r.storage == place) && words.allSatisfy { r.film.localizedStandardContains($0) } }
        let arriving = store.notebook.arriving
        let low = (lib.low ?? []).filter { l in !arriving.contains { $0.film == l.stock && $0.format == l.format } }
        List {
            if !lib.canManageStock && store.notebook.syncedAt != nil { Section { UpdateNote(what: "move and correct stock") } }
            if places.count > 1 {
                Picker("Kept in", selection: $place) {
                    Text("All").tag(String?.none)
                    ForEach(places, id: \.self) { Text($0.capitalized).tag(String?.some($0)) }
                }
                .pickerStyle(.segmented).listRowInsets(.init()).listRowBackground(Color.clear)
            }
            if find.isEmpty && place == nil && !low.isEmpty {
                Section("Running low") {
                    ForEach(low) { l in
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                        Text(l.stock).font(.headline)
                        Text("\(l.left == 0 ? "None" : counted(l.left, "roll")) left · \(formatNames[l.format] ?? l.format)").font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Add") { adding = NewFilm(stockId: l.stockId, format: l.format) }.buttonStyle(.bordered).buttonBorderShape(.capsule).accessibilityLabel("Add \(l.stock)")
                        }
                        .frame(minHeight: 52)
                    }
                }
            }
            if find.isEmpty && place == nil, let parked = lib.parked, !parked.isEmpty {
                Section("Part-shot, not in a camera") {
                    ForEach(parked) { r in
                        HStack {
                            PartShotText(roll: r)
                            Spacer()
                            Button("Load") { loading = r }.buttonStyle(.bordered).buttonBorderShape(.capsule).accessibilityLabel("Load \(r.film) again")
                        }
                        .frame(minHeight: 52)
                    }
                }
            }
            if !arriving.isEmpty {
                Section {
                    ForEach(arriving) { a in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(a.film).font(.headline)
                            Text([counted(a.rolls, "roll"), formatNames[a.format] ?? a.format, a.storage?.capitalized].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(minHeight: 52)
                    }
                } header: { Text("Just added") } footer: { Text("You can move and load these once they've synced with your computer.") }
            }
            if !shown.isEmpty {
                Section(counted(shown.count, "roll") + " in stock") {
                    ForEach(StockGroup.all(shown)) { g in
                        if wide {
                            Button { chosen = g.id } label: { GroupRow(group: g).contentShape(.rect) }.buttonStyle(.plain).accessibilityIdentifier("stock-\(g.id)")
                                .listRowBackground(chosen == g.id ? Color(.tertiarySystemFill) : nil)
                        } else { NavigationLink(value: g.id) { GroupRow(group: g) }.accessibilityIdentifier("stock-\(g.id)") }
                    }
                }
            }
        }
        .overlay {
            if lib.inStock.isEmpty && arriving.isEmpty && (lib.parked ?? []).isEmpty && low.isEmpty && lib.canManageStock { ContentUnavailableView("No film in stock", systemImage: "film.stack", description: Text("Tap the plus to add film you've bought.")) }
            else if shown.isEmpty && !find.isEmpty { ContentUnavailableView.search(text: find) }
        }
        .searchable(text: $find, prompt: "Find a film")
        .navigationTitle("Stock").navigationBarTitleDisplayMode(.large)
        .syncing()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Add film", systemImage: "plus") { adding = NewFilm() } } }
        .onChange(of: places) { _, p in if let at = place, !p.contains(at) { place = nil } } // the last roll left this place
    }
}

private struct GroupRow: View {
    let group: StockGroup
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(group.first.film).font(.headline)
                Text(([formatNames[group.first.format] ?? group.first.format] + group.places.map(\.capitalized)).joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                ExpiryText(expires: group.first.expiresOn)
            }
            Spacer()
            Text("\(group.rolls.count)").font(.title3.monospacedDigit()).foregroundStyle(.secondary).accessibilityLabel(counted(group.rolls.count, "roll"))
        }
        .frame(minHeight: 52)
    }
}

/// Says so in words and with an icon when film is out of date or nearly, not by colour alone.
private struct ExpiryText: View {
    let expires: String?
    var body: some View {
        if let expires {
            let when = dayText(expires, .dateTime.month(.abbreviated).year())
            switch Expiry(expires, today: today()) {
            case .expired: line("Expired \(when)", icon: "exclamationmark.circle").foregroundStyle(.red)
            case .soon: line("Expires \(when)", icon: "clock")
            case .fine: Text("Expires \(when)").font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
    /// Lined up with the text above it. A Label in a list indents its icon.
    private func line(_ text: String, icon: String) -> some View {
        HStack(spacing: 4) { Image(systemName: icon).accessibilityHidden(true); Text(text) }.font(.subheadline)
    }
}

/// One film: its rolls, in lots that share an expiry and a place.
private struct GroupView: View {
    @Environment(Store.self) private var store
    let id: String
    @State private var editing: StockGroup.Lot?
    @State private var loading: Roll?
    @State private var adding: NewFilm?

    var body: some View {
        if let g = StockGroup.all(store.library.inStock).first(where: { $0.id == id }) {
            List {
                Section {
                    ForEach(g.lots) { lot in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(counted(lot.rolls.count, "roll")).font(.headline)
                            Text([lot.first.storage?.capitalized ?? "No place set", lot.first.exposures.map { "\($0) exposures" }].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                            ExpiryText(expires: lot.first.expiresOn)
                            HStack(spacing: 8) {
                                Button("Load in camera") { loading = lot.first }
                                if store.library.canManageStock { Button("Move or edit") { editing = lot } }
                            }
                            .buttonStyle(.bordered).buttonBorderShape(.capsule).padding(.top, 8)
                        }
                        .padding(.vertical, 4)
                    }
                } footer: { if !store.library.canManageStock { UpdateNote(what: "move and correct stock") } }
                Section { Button("Add more", systemImage: "plus") { adding = NewFilm(stockId: g.first.stockId, format: g.first.format) }.frame(minHeight: 44) }
            }
            .navigationTitle(g.first.film).navigationBarTitleDisplayMode(.inline)
            .sheet(item: $loading) { ChooseCameraView(roll: $0) }
            .sheet(item: $editing) { LotEditor(lot: $0) }
            .sheet(item: $adding) { AddFilmView(start: $0) }
        } else { ContentUnavailableView("None left in stock", systemImage: "film.stack") }
    }
}

/// Puts one roll in an empty camera that takes its format.
private struct ChooseCameraView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let roll: Roll
    @State private var cameraId: Int?
    @State private var iso: String
    private let partShot: Bool

    init(roll: Roll) {
        self.roll = roll
        partShot = roll.status == "loaded"
        _iso = State(initialValue: String(roll.shotIso ?? roll.boxIso))
    }

    var body: some View {
        let cameras = store.library.emptyCameras(for: roll)
        NavigationStack {
            List {
                if !cameras.isEmpty {
                    Section("Empty cameras") {
                        ForEach(cameras) { c in
                            Button { cameraId = c.id } label: {
                                HStack { Text(store.library.title(c)); Spacer(); if cameraId == c.id { Image(systemName: "checkmark").foregroundStyle(.tint) } }.frame(minHeight: 44).contentShape(.rect)
                            }
                            .buttonStyle(.plain).accessibilityAddTraits(cameraId == c.id ? .isSelected : [])
                        }
                    }
                    if !partShot { Section("Shoot at ISO") { TextField("ISO", text: $iso).keyboardType(.numberPad) } }
                }
            }
            .overlay { if cameras.isEmpty { ContentUnavailableView("No empty \(formatNames[roll.format] ?? roll.format) camera", systemImage: "camera", description: Text("Finish the roll in a camera or take it out first.")) } }
            .navigationTitle("Load \(roll.film)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Load") {
                        guard let c = store.library.camera(cameraId) else { return }
                        if partShot { store.reload(roll, into: c) } else { store.load(roll, into: c, iso: Int(iso) ?? roll.boxIso) }
                        dismiss()
                    }
                    .disabled(cameraId == nil || (Int(iso) ?? 0) <= 0)
                }
            }
            .onAppear { if cameras.count == 1 { cameraId = cameras[0].id } }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct LotEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let lot: StockGroup.Lot
    @State private var count: Int
    @State private var storage: String?
    @State private var hasExpiry: Bool
    @State private var expires: Date
    @State private var removing = false

    init(lot: StockGroup.Lot) {
        self.lot = lot
        _count = State(initialValue: lot.rolls.count)
        _storage = State(initialValue: lot.first.storage)
        _hasExpiry = State(initialValue: lot.first.expiresOn != nil)
        _expires = State(initialValue: dayDate(lot.first.expiresOn) ?? .now)
    }

    var body: some View {
        let chosen = Array(lot.rolls.prefix(count))
        let day = hasExpiry ? dayString(expires) : nil
        NavigationStack {
            Form {
                if lot.rolls.count > 1 {
                    Section { Stepper("\(count) of \(counted(lot.rolls.count, "roll"))", value: $count, in: 1...lot.rolls.count) } footer: { Text("How many of these rolls to change.") }
                }
                Section {
                    PlacePicker(place: $storage)
                    Toggle("Has an expiry date", isOn: $hasExpiry).tint(Color.amber)
                    if hasExpiry { DatePicker("Expires", selection: $expires, displayedComponents: .date) }
                }
                Section { Button("Remove \(counted(count, "roll"))", role: .destructive) { removing = true }.frame(minHeight: 44) }
            }
            .navigationTitle(lot.first.film).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { store.restock(chosen, storage: storage, expires: day); dismiss() }.disabled(storage == lot.first.storage && day == lot.first.expiresOn)
                }
            }
            .confirmationDialog("Remove \(counted(count, "roll")) from stock?", isPresented: $removing, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { store.remove(chosen); dismiss() }
            } message: { Text((store.computer == nil ? "" : "They're deleted from Glassine on your computer too. ") + "Use this for film you've sold, given away or added by mistake.") }
        }
        .presentationDetents([.medium, .large])
    }
}

struct PlacePicker: View {
    @Environment(Store.self) private var store
    @Binding var place: String?
    var body: some View {
        let usual = ["fridge", "freezer", "shelf"]
        let others = Set(store.library.inStock.compactMap(\.storage) + [place].compactMap { $0 }).subtracting(usual).sorted()
        Picker("Kept in", selection: $place) {
            Text("Not set").tag(String?.none)
            ForEach(usual + others, id: \.self) { Text($0.capitalized).tag(String?.some($0)) }
        }
        .accessibilityIdentifier("place")
    }
}
