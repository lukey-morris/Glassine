import GlassineCore
import SwiftUI

/// What to add. With a film already chosen, there's nothing to scan.
struct NewFilm: Identifiable {
    let id = UUID()
    var stockId: Int?
    var format: String?
    /// Close after adding, instead of scanning the next box.
    var once = false
}

private let usualExposures = ["35mm": "36", "120": "10", "sheet": "1", "half_frame": "72"]

/// Add film to stock by scanning its box. A new barcode is learned the first time.
struct AddFilmView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let start: NewFilm
    @State private var scanning: Bool
    @State private var code: String?
    @State private var known = false
    @State private var stockId: Int?
    @State private var format: String
    @State private var exposures: String
    @State private var pack = 1
    @State private var boxes = 1
    @State private var hasExpiry = false
    @State private var expires = Date.now
    @State private var added: String?
    @State private var price = ""
    @AppStorage("storage") private var storage = "fridge" // where the last film went; empty for not set

    init(start: NewFilm) {
        self.start = start
        let f = start.format ?? "35mm"
        _scanning = State(initialValue: start.stockId == nil)
        _stockId = State(initialValue: start.stockId)
        _format = State(initialValue: f)
        _exposures = State(initialValue: usualExposures[f] ?? "")
    }

    var body: some View {
        NavigationStack {
            Group { if scanning { scanner } else { form } }
                .paperForm()
                .navigationTitle("Add film").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(added == nil ? "Cancel" : "Done") { dismiss() } } }
        }
    }

    private var scanner: some View {
        VStack(spacing: 16) {
            if let added { Text(added).padding(.top) }
            CodeScanner(types: [.ean13, .ean8]) { found($0) }.clipShape(.rect(cornerRadius: 20)).padding(.horizontal, 16)
            Text("Point the camera at the barcode on the film box.").foregroundStyle(.secondary)
            Button("Add without a barcode") { code = nil; known = false; scanning = false }.frame(minHeight: 44)
        }
        .padding(.vertical, 16)
    }

    private var form: some View {
        Form {
            if code != nil { Section { Text(known ? "Glassine knows this box. Check the details and add it." : "This box is new to Glassine. Choose its film once, and the next scan fills it in.") } }
            Section {
                NavigationLink { StockPicker(stockId: $stockId) } label: { LabeledContent("Film", value: stockId.flatMap { id in store.library.stocks.first { $0.id == store.notebook.current(id) } }?.name ?? "Choose") }
                Picker("Format", selection: $format) { ForEach(["35mm", "120", "sheet", "half_frame"] + own.map(\.name), id: \.self) { Text(formatNames[$0] ?? $0).tag($0) } }
                LabeledContent("Exposures") { TextField("None", text: $exposures).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                Stepper("Rolls in each box: \(pack)", value: $pack, in: 1...100)
                Stepper("Boxes: \(boxes)", value: $boxes, in: 1...50)
            }
            Section {
                PlacePicker(place: Binding(get: { storage.isEmpty ? nil : storage }, set: { storage = $0 ?? "" }))
                // An older computer would drop the price without saying so.
                if store.library.canManageStock { LabeledContent("Price per roll") { TextField("None", text: $price).keyboardType(.decimalPad).multilineTextAlignment(.trailing) } }
                Toggle("Has an expiry date", isOn: $hasExpiry).tint(Color.amber)
                if hasExpiry { DatePicker("Expires", selection: $expires, displayedComponents: .date) }
            }
            Section {
                Button("Add \(counted(boxes * pack, "roll"))") { add() }.buttonStyle(BigButton()).disabled(stockId == nil || boxes * pack > 500 || (!price.isEmpty && Cents.parse(price) == nil)).listRowInsets(.init()).listRowBackground(Color.clear)
            }
        }
        .onChange(of: format) { _, f in if !known { exposures = usualExposures[f] ?? own.first { $0.name == f }?.exposures.map(String.init) ?? "" } }
    }
    private var own: [FilmFormat] { store.library.formats ?? [] }

    private func found(_ text: String) -> Bool {
        guard let c = BarcodeText.normalise(text) else { return false }
        code = c
        boxes = 1
        hasExpiry = false
        price = "" // the next box can have its own price and expiry
        if let b = store.library.barcodes.first(where: { $0.code == c }) {
            known = true
            (stockId, format, pack, exposures) = (b.stockId, b.format, b.pack, b.exposures.map(String.init) ?? "")
        } else { (known, stockId, pack) = (false, nil, 1) }
        scanning = false
        return true
    }

    private func add() {
        guard let stockId else { return }
        let n = Int(exposures)
        store.purchase(code.map { Barcode(code: $0, stockId: stockId, format: format, exposures: n, pack: pack) },
                       stockId: stockId, format: format, exposures: n, boxes: boxes, pack: pack, expires: hasExpiry ? expires : nil,
                       storage: storage.isEmpty ? nil : storage, cents: Cents.parse(price))
        if start.stockId != nil || start.once { dismiss(); return }
        added = "Added \(counted(boxes * pack, "roll")). Scan the next box, or tap Done."
        scanning = true
    }
}

private struct StockPicker: View {
    private struct Choice: Identifiable { let name: String, iso: Int, stockId: Int?, film: Film?; var id: String { name } }
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Binding var stockId: Int?
    @State private var find = ""
    @State private var typing = false

    var body: some View {
        let words = find.split(separator: " ")
        List {
            if store.canAdd { Button("Type in another film", systemImage: "plus") { typing = true }.frame(minHeight: 44) }
            ForEach(choices.filter { c in words.allSatisfy { c.name.localizedStandardContains($0) } }) { c in
                Button { stockId = c.stockId ?? c.film.map(store.film); dismiss() } label: {
                    HStack(spacing: 14) { CanisterView(c.name, height: 42); LabeledContent(c.name, value: "ISO \(c.iso)") }.frame(minHeight: 44)
                }.foregroundStyle(.primary)
            }
        }
        .searchable(text: $find, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a film")
        .paperForm()
        .navigationTitle("Film")
        .sheet(isPresented: $typing, onDismiss: { if typed { dismiss() } }) { TypeFilm(name: find) { stockId = store.film($0); typed = true } }
    }
    @State private var typed = false

    /// The library's films, and without a computer the built-in list too.
    private var choices: [Choice] {
        let mine = store.library.stocks.map { Choice(name: $0.name, iso: $0.boxIso, stockId: $0.id, film: nil) }
        guard store.computer == nil else { return mine }
        let have = Set(mine.map { $0.name.lowercased() })
        return (mine + Film.all.filter { !have.contains($0.title.lowercased()) }.map { Choice(name: $0.title, iso: $0.boxIso, stockId: nil, film: $0) })
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
}

/// A film that isn't in the list.
private struct TypeFilm: View {
    @Environment(\.dismiss) private var dismiss
    let add: (Film) -> Void
    @State private var maker = ""
    @State private var name: String
    @State private var iso = ""
    @State private var type = "colour_neg"

    init(name: String, add: @escaping (Film) -> Void) { self.add = add; _name = State(initialValue: name) }

    var body: some View {
        let maker = maker.trimmingCharacters(in: .whitespaces), name = name.trimmingCharacters(in: .whitespaces)
        NavigationStack {
            Form {
                LabeledContent("Brand") { TextField("Like Kodak", text: $maker).multilineTextAlignment(.trailing).autocorrectionDisabled().accessibilityIdentifier("filmBrand") }
                LabeledContent("Name") { TextField("Like Gold 200", text: $name).multilineTextAlignment(.trailing).autocorrectionDisabled().accessibilityIdentifier("filmName") }
                LabeledContent("ISO on the box") { TextField("Like 200", text: $iso).keyboardType(.numberPad).multilineTextAlignment(.trailing).accessibilityIdentifier("filmIso") }
                Picker("Type", selection: $type) { Text("Colour negative").tag("colour_neg"); Text("Black and white").tag("bw"); Text("Slide").tag("slide") }
            }
            .paperForm()
            .navigationTitle("Another film").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") { add(Film(manufacturer: maker, name: name, boxIso: Int(iso) ?? 0, type: type)); dismiss() }.disabled(maker.isEmpty || name.isEmpty || !(1...50000).contains(Int(iso) ?? 0))
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
