import GlassineCore
import SwiftUI

/// Film waiting to be shot: what there is, where it's kept and what expires first.
struct StockView: View {
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @Environment(\.tabTapped) private var again
    @State private var path = NavigationPath()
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
                NavigationStack(path: $path) { films.navigationDestination(for: String.self) { GroupView(id: $0) } }.onChange(of: again) { _, n in if n > 0 { path = NavigationPath() } }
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
            if !lib.canManageStock && store.notebook.syncedAt != nil { UpdateNote(what: "move and correct stock").paperRow() }
            if find.isEmpty && place == nil { ExpiryLine(groups: StockGroup.all(lib.inStock)).paperRow().listRowSeparator(.hidden) }
            if places.count > 1 {
                Picker("Kept in", selection: $place) {
                    Text("All").tag(String?.none)
                    ForEach(places, id: \.self) { Text($0.capitalized).tag(String?.some($0)) }
                }
                .pickerStyle(.segmented).paperRow().listRowSeparator(.hidden)
            }
            if find.isEmpty && place == nil && !low.isEmpty {
                Section {
                    ForEach(low) { l in
                        FilmRow(film: l.stock, format: l.format, detail: "\(l.left == 0 ? "None" : counted(l.left, "roll")) left · \(formatNames[l.format] ?? l.format)") {
                            Button("Add") { adding = NewFilm(stockId: l.stockId, format: l.format) }.buttonStyle(WordButton()).accessibilityLabel("Add \(l.stock)")
                        }
                    }
                } header: { Heading("Running low") }
            }
            if find.isEmpty && place == nil, let parked = lib.parked, !parked.isEmpty {
                Section {
                    ForEach(parked) { r in
                        HStack {
                            PartShotText(roll: r)
                            Spacer()
                            Button("Load") { loading = r }.buttonStyle(WordButton()).accessibilityLabel("Load \(r.film) again")
                        }
                        .paperRow()
                    }
                } header: { Heading("Part-shot, not in a camera") }
            }
            if !arriving.isEmpty {
                Section {
                    ForEach(arriving) { a in FilmRow(film: a.film, format: a.format, detail: [counted(a.rolls, "roll"), formatNames[a.format] ?? a.format, a.storage?.capitalized].compactMap { $0 }.joined(separator: " · ")) { EmptyView() } }
                    Text("You can move and load these once they've synced with your computer.").font(.app(.footnote)).foregroundStyle(.secondary).paperRow().listRowSeparator(.hidden)
                } header: { Heading("Just added") }
            }
            if !shown.isEmpty {
                Section {
                    ForEach(StockGroup.all(shown)) { g in
                        Group {
                            if wide { Button { chosen = g.id } label: { GroupRow(group: g).contentShape(.rect) }.buttonStyle(.plain) } else { NavigationLink(value: g.id) { GroupRow(group: g) } }
                        }
                        .accessibilityIdentifier("stock-\(g.id)").paperRow(wide && chosen == g.id ? .softAmber : .clear)
                    }
                } header: { Heading(counted(shown.count, "roll") + " in stock") }
            }
        }
        .paperList()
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
        HStack(spacing: 14) {
            CanisterView(group.first.film, format: group.first.format, height: 50)
            VStack(alignment: .leading, spacing: 2) {
                Text(group.first.film).font(.app(.body, .medium))
                Text(([formatNames[group.first.format] ?? group.first.format] + group.places.map(\.capitalized)).joined(separator: " · ")).font(.app(.subheadline)).foregroundStyle(.secondary)
                ExpiryText(expires: group.first.expiresOn)
            }
            Spacer(minLength: 0)
            Text("\(group.rolls.count)").font(.app(.title2, .medium)).monospacedDigit().accessibilityLabel(counted(group.rolls.count, "roll"))
        }
        .frame(minHeight: 52)
    }
}

private struct FilmRow<Action: View>: View {
    let film: String, format: String, detail: String
    @ViewBuilder let action: Action
    var body: some View {
        HStack(spacing: 14) {
            CanisterView(film, format: format, height: 50)
            VStack(alignment: .leading, spacing: 2) { Text(film).font(.app(.body, .medium)); Text(detail).font(.app(.subheadline)).foregroundStyle(.secondary) }
            Spacer(minLength: 0)
            action
        }
        .frame(minHeight: 52).paperRow()
    }
}

/// Your film in the order it expires, on a light table: each one stands over its date.
private struct ExpiryLine: View {
    let films: [(roll: Roll, months: Double)], until: Int
    @State private var width: CGFloat = 0

    init(groups: [StockGroup]) {
        let dated = groups.compactMap { g in dayDate(g.first.expiresOn).map { (roll: g.first, months: max(0, $0.timeIntervalSinceNow / 86400 / 30.44)) } }.sorted { $0.months < $1.months }.prefix(6)
        films = Array(dated)
        until = max(12, Int(((dated.last?.months ?? 0) / 12).rounded(.up)) * 12)
    }

    var body: some View {
        if films.count > 1 {
            VStack(alignment: .leading, spacing: 10) {
                Text("Shoot \(films[0].roll.film) first").font(.app(.title3))
                Canvas { c, size in
                    let x = { (m: Double) in 1 + (size.width - 2) * CGFloat(m / Double(until)) }, places = places(size.width)
                    for (i, f) in films.enumerated() { // from the canister to its date
                        var p = Path()
                        p.move(to: CGPoint(x: places[i], y: 0)); p.addLine(to: CGPoint(x: x(f.months), y: 13)); p.addLine(to: CGPoint(x: x(f.months), y: 24))
                        c.stroke(p, with: .color(i == 0 ? .amberLine : .tick), lineWidth: i == 0 ? 3 : 1)
                    }
                    let each = max(1, until / 24)
                    for m in stride(from: 0, through: until, by: each) {
                        let year = m % (until / 4) == 0
                        c.fill(Path(CGRect(x: x(Double(m)) - 0.5, y: 38 - (year ? 13 : 7), width: 1, height: year ? 13 : 7)), with: .color(year ? .primary : .tick))
                        guard year, let d = Calendar.current.date(byAdding: .month, value: m, to: .now) else { continue }
                        let name = m == 0 ? "Now" : d.formatted(.dateTime.month(.abbreviated).year(.twoDigits))
                        c.draw(Text(name).font(.custom("Barlow-Regular", fixedSize: 13)).foregroundStyle(.secondary), at: CGPoint(x: x(Double(m)), y: 48), anchor: m == 0 ? .leading : m == until ? .trailing : .center)
                    }
                }
                .frame(height: 56).padding(.top, 62)
                .overlay(alignment: .topLeading) {
                    let at = places(width)
                    ForEach(Array(films.enumerated()), id: \.element.roll.id) { i, f in CanisterView(f.roll.film, format: f.roll.format, height: 58).offset(x: at[i] - 58 * 46 / 138) }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            }
            .padding(14).lightTable()
            .accessibilityElement(children: .ignore).accessibilityLabel("Shoot \(films[0].roll.film) first. It expires in \(dayText(films[0].roll.expiresOn ?? "", .dateTime.month(.wide).year())).")
        }
    }

    /// Over their dates, but never over each other.
    private func places(_ width: CGFloat) -> [CGFloat] {
        let half: CGFloat = 20, gap = min(44, max(0, width - 2 * half) / CGFloat(max(1, films.count - 1)))
        var out = films.map { min(max(half, width * CGFloat($0.months / Double(until))), max(half, width - half)) }
        for i in out.indices.dropFirst() { out[i] = max(out[i], out[i - 1] + gap) }
        for i in out.indices.reversed() { out[i] = min(out[i], max(half, width - half) - gap * CGFloat(out.count - 1 - i)) }
        return out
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
            case .fine: Text("Expires \(when)").font(.app(.subheadline)).foregroundStyle(.secondary)
            }
        }
    }
    /// Lined up with the text above it. A Label in a list indents its icon.
    private func line(_ text: String, icon: String) -> some View {
        HStack(spacing: 4) { Image(systemName: icon).accessibilityHidden(true); Text(text) }.font(.app(.subheadline))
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
                    // Every roll there is, up to what fits.
                    HStack(spacing: 6) { ForEach(0..<min(g.rolls.count, 6), id: \.self) { _ in CanisterView(g.first.film, format: g.first.format, height: 72) } }
                        .padding(16).lightTable().paperRow().listRowSeparator(.hidden)
                    ForEach(g.lots) { lot in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(counted(lot.rolls.count, "roll")).font(.app(.body, .medium))
                            Text([lot.first.storage?.capitalized ?? "No place set", lot.first.exposures.map { "\($0) exposures" }].compactMap { $0 }.joined(separator: " · ")).font(.app(.subheadline)).foregroundStyle(.secondary)
                            ExpiryText(expires: lot.first.expiresOn)
                            Actions {
                                Button("Load in camera") { loading = lot.first }
                                if store.library.canManageStock { Button("Move or edit") { editing = lot } }
                            }
                            .buttonStyle(WordButton())
                        }
                        .paperRow()
                    }
                    if !store.library.canManageStock { UpdateNote(what: "move and correct stock").paperRow() }
                    Button("Add more") { adding = NewFilm(stockId: g.first.stockId, format: g.first.format) }.buttonStyle(WordButton()).paperRow().listRowSeparator(.hidden)
                }
            }
            .paperList()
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
    @State private var loadedOn = Date.now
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
                    Section(cameras.contains(where: \.takesBacks) ? "Cameras" : "Empty cameras") {
                        ForEach(cameras) { c in
                            Button { cameraId = c.id } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(store.library.title(c))
                                        if let back = store.library.freeBack(in: c) { Text("Goes in back \(back)").font(.app(.subheadline)).foregroundStyle(.secondary) }
                                    }
                                    Spacer()
                                    if cameraId == c.id { Image(systemName: "checkmark").foregroundStyle(.tint) }
                                }
                                .frame(minHeight: 44).contentShape(.rect)
                            }
                            .buttonStyle(.plain).accessibilityAddTraits(cameraId == c.id ? .isSelected : [])
                        }
                    }
                    if !partShot {
                        Section("Shoot at ISO") { TextField("ISO", text: $iso).keyboardType(.numberPad) }
                        Section { LoadedOn(date: $loadedOn) }
                    }
                }
            }
            .paperForm()
            .overlay { if cameras.isEmpty { ContentUnavailableView("No empty \(formatNames[roll.format] ?? roll.format) camera", systemImage: "camera", description: Text("Finish the roll in a camera or take it out first.")) } }
            .navigationTitle("Load \(roll.film)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Load") {
                        guard let c = store.library.camera(cameraId) else { return }
                        if partShot { store.reload(roll, into: c) } else { store.load(roll, into: c, iso: Int(iso) ?? roll.boxIso, at: loadedOn) }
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
            .paperForm()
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
