import GlassineCore
import SwiftUI

/// What to add. With a film already chosen, there's nothing to scan.
struct NewFilm: Identifiable {
    let id = UUID()
    var stockId: Int?
    var format: String?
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
                NavigationLink { StockPicker(stockId: $stockId) } label: { LabeledContent("Film", value: store.library.stocks.first { $0.id == stockId }?.name ?? "Choose") }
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
                Button("Add \(counted(boxes * pack, "roll"))") { add() }.buttonStyle(InkButton()).disabled(stockId == nil || boxes * pack > 500 || (!price.isEmpty && Cents.parse(price) == nil)).listRowInsets(.init()).listRowBackground(Color.clear)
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
        if start.stockId != nil { dismiss(); return }
        added = "Added \(counted(boxes * pack, "roll")). Scan the next box, or tap Done."
        scanning = true
    }
}

private struct StockPicker: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Binding var stockId: Int?
    @State private var find = ""
    var body: some View {
        let words = find.split(separator: " ")
        List(store.library.stocks.filter { s in words.allSatisfy { s.name.localizedStandardContains($0) } }) { s in
            Button { stockId = s.id; dismiss() } label: { LabeledContent(s.name, value: "ISO \(s.boxIso)").frame(minHeight: 44) }.foregroundStyle(.primary)
        }
        .searchable(text: $find, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a film")
        .navigationTitle("Film")
    }
}
