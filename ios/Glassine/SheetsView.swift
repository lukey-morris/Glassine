import GlassineCore
import SwiftUI

/// Scanned rolls from the computer on the left, and the chosen one's contact sheet to draw on. iPad only.
struct SheetsView: View {
    @Environment(Store.self) private var store
    @State private var columns = NavigationSplitViewVisibility.automatic
    @State private var find = ""

    var body: some View {
        @Bindable var store = store
        let rolls = store.sheets.book.rolls ?? []
        let words = find.split(separator: " ")
        let shown = rolls.filter { r in words.allSatisfy { w in [r.film, r.code, r.camera].contains { $0?.localizedStandardContains(w) == true } } }
        NavigationSplitView(columnVisibility: $columns) {
            List(shown, selection: $store.sheet) { r in SheetRow(roll: r).tag(r.id) }
                .overlay { if rolls.isEmpty { empty } else if shown.isEmpty { ContentUnavailableView.search(text: find) } }
                .searchable(text: $find, prompt: "Find a roll")
                .navigationTitle("Contact sheets")
                .syncing()
        } detail: {
            if let id = store.sheet, rolls.contains(where: { $0.id == id }) { SheetView(rollId: id).id(id) }
            else { ContentUnavailableView("No roll chosen", systemImage: "rectangle.split.3x3", description: Text(rolls.isEmpty ? "Your scanned rolls appear in the list." : "Choose a roll to see its contact sheet.")) }
        }
    }

    @ViewBuilder
    private var empty: some View {
        if store.computer == nil {
            ContentUnavailableView("Contact sheets come from your computer", systemImage: "rectangle.split.3x3", description: Text("Pair with Glassine on your computer in Settings to see your scanned rolls here and draw on them."))
        } else if store.sheets.book.rolls == nil && store.notebook.syncedAt != nil && store.sync == .idle && store.library.sheets == nil {
            ContentUnavailableView("Update Glassine on your computer", systemImage: "arrow.down.circle", description: Text("The version there can't send contact sheets yet. Update it, then pull down to sync."))
        } else if store.sheets.book.rolls == nil {
            ContentUnavailableView("Not synced yet", systemImage: "rectangle.split.3x3", description: Text("Open Glassine on your computer on the same Wi-Fi, then pull down to sync."))
        } else {
            ContentUnavailableView("No scanned rolls", systemImage: "rectangle.split.3x3", description: Text("Add scans to a roll on your computer and it appears here."))
        }
    }
}

private struct SheetRow: View {
    let roll: SheetRoll
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(roll.film).font(.headline)
            Text([roll.code, roll.camera, roll.scannedOn.map { dayText($0, .dateTime.day().month(.abbreviated).year()) }].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            Text([counted(roll.frames, "frame"), roll.marked > 0 ? "\(roll.marked) marked" : nil].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine).accessibilityIdentifier("sheet-\(roll.id)")
    }
}

/// What was changed by each step, so it can be undone and done again.
struct MarkHistory {
    typealias Step = [Int: [Mark]] // frame → its marks
    private(set) var past: [Step] = [], future: [Step] = []

    /// `before` holds the frames a step is about to change, as they are now.
    mutating func add(_ before: Step) { past.append(before); future = [] }
    /// The marks to go back to. `now` reads a frame's marks.
    mutating func undo(_ now: (Int) -> [Mark]) -> Step? { Self.move(&past, &future, now) }
    mutating func redo(_ now: (Int) -> [Mark]) -> Step? { Self.move(&future, &past, now) }
    private static func move(_ from: inout [Step], _ to: inout [Step], _ now: (Int) -> [Mark]) -> Step? {
        guard let step = from.popLast() else { return nil }
        to.append(Dictionary(uniqueKeysWithValues: step.keys.map { ($0, now($0)) }))
        return step
    }
}

private struct SheetView: View {
    @Environment(Store.self) private var store
    let rollId: Int
    @State private var tool = MarkTool.pen(.red)
    @AppStorage("drawWithFinger") private var finger = false
    @State private var showing = true
    @State private var history = MarkHistory()
    @State private var opened: Int?
    @State private var clearing = false
    @State private var sharing = false

    var body: some View {
        let sheets = store.sheets
        Group {
            if let sheet = sheets.book.sheets[rollId] {
                let _ = sheets.arriving[rollId]?.done // pictures appear as they arrive
                MarkCanvas(sheet: sheet, picture: { sheets.picture($0, roll: rollId) }, tool: $tool, finger: finger, showMarks: showing, changed: change, open: { opened = $0.id })
                    .ignoresSafeArea(edges: .bottom)
                    .overlay(alignment: .top) { note(sheet) }
                    .overlay(alignment: .bottom) { MarkTools(tool: $tool, finger: $finger, showing: $showing, history: history, hasMarks: sheet.frames.contains { !$0.marks.isEmpty }, undo: undo, redo: redo, clear: { clearing = true }).padding(16) }
                    .navigationTitle(sheet.roll.film)
                    .sheet(isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } })) {
                        FrameSheet(rollId: rollId, frameId: $opened, tool: $tool, finger: $finger, showing: $showing, history: history, changed: change, undo: undo, redo: redo)
                    }
                    .sheet(isPresented: $sharing) { ShareSheetView(sheet: sheet) }
                    .confirmationDialog("Clear every mark on this contact sheet?", isPresented: $clearing, titleVisibility: .visible) { Button("Clear marks", role: .destructive) { clear(sheet) } } message: { Text("You can undo this while the sheet is open.") }
            } else if sheets.loading.contains(rollId) { ProgressView("Getting the contact sheet…") }
            else { ContentUnavailableView("This sheet isn't on your iPad yet", systemImage: "wifi.slash", description: Text(sheets.problem ?? "Open it once on the same Wi-Fi as your computer. After that it's here wherever you are.")) }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Share", systemImage: "square.and.arrow.up") { sharing = true }.disabled(sheets.book.sheets[rollId] == nil) }
        }
        .task(id: store.notebook.syncedAt) { await sheets.open(rollId) }
    }

    @ViewBuilder
    private func note(_ sheet: Sheet) -> some View {
        if let a = store.sheets.arriving[rollId] {
            ProgressView(value: Double(a.done), total: Double(a.of)) { Text("Getting pictures, \(a.done) of \(a.of)").font(.footnote) }.padding(12).frame(maxWidth: 320).background(.regularMaterial, in: .rect(cornerRadius: 16)).padding(8)
        } else if let p = store.sheets.problem { Text(p).font(.footnote).padding(12).background(.regularMaterial, in: .rect(cornerRadius: 16)).padding(8) }
    }

    private func marks(_ frame: Int) -> [Mark] { store.sheets.book.sheets[rollId]?.frames.first { $0.id == frame }?.marks ?? [] }
    private func change(_ frame: Int, _ now: [Mark]) {
        let before = marks(frame)
        guard before != now else { return }
        history.add([frame: before])
        store.sheets.mark(rollId, frame, now)
    }
    private func undo() { apply(history.undo(marks)) }
    private func redo() { apply(history.redo(marks)) }
    private func apply(_ step: MarkHistory.Step?) { for (f, m) in step ?? [:] { store.sheets.mark(rollId, f, m) } }
    private func clear(_ sheet: Sheet) {
        let marked = sheet.frames.filter { !$0.marks.isEmpty }
        history.add(Dictionary(uniqueKeysWithValues: marked.map { ($0.id, $0.marks) }))
        for f in marked { store.sheets.mark(rollId, f.id, []) }
    }
}

/// The floating row of pencils and buttons.
struct MarkTools: View {
    @Binding var tool: MarkTool
    @Binding var finger: Bool
    @Binding var showing: Bool
    let history: MarkHistory, hasMarks: Bool
    let undo: () -> Void, redo: () -> Void
    var clear: (() -> Void)?

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 2) {
                ForEach(Mark.Colour.allCases, id: \.self) { c in
                    choice(.pen(c), "\(c.rawValue.capitalized) pencil") { Circle().fill(Color(c.ink)).overlay { Circle().strokeBorder(.secondary, lineWidth: 1) }.frame(width: 22, height: 22) }
                }
                choice(.crop(colour), "Crop") { Image(systemName: "crop") }
                choice(.eraser, "Eraser") { Image(systemName: "eraser") }
                Divider().frame(height: 28).padding(.horizontal, 6)
                button("Undo", "arrow.uturn.backward", undo).disabled(history.past.isEmpty)
                button("Redo", "arrow.uturn.forward", redo).disabled(history.future.isEmpty)
                if let clear { button("Clear marks", "trash", clear).disabled(!hasMarks) }
                Divider().frame(height: 28).padding(.horizontal, 6)
                button(showing ? "Hide marks" : "Show marks", showing ? "eye" : "eye.slash") { showing.toggle() }
                Button { finger.toggle() } label: { HStack(spacing: 6) { Image(systemName: "hand.draw"); Text("Finger") }.padding(.horizontal, 12).frame(height: 44).background(finger ? AnyShapeStyle(.fill) : AnyShapeStyle(.clear), in: .capsule) }
                    .accessibilityLabel("Draw with a finger").accessibilityAddTraits(finger ? .isSelected : [])
            }
            .padding(6)
        }
        .scrollIndicators(.hidden).scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .fixedSize(horizontal: false, vertical: true)
        .modifier(HugWidth())
        .background(.regularMaterial, in: .capsule).clipShape(.capsule).shadow(color: .black.opacity(0.2), radius: 12, y: 2)
        .buttonStyle(.plain)
    }
    /// A crop is drawn in the last pencil's colour.
    private var colour: Mark.Colour { switch tool { case .pen(let c), .crop(let c): c; case .eraser: .red } }
    private func choice(_ t: MarkTool, _ name: String, @ViewBuilder _ icon: () -> some View) -> some View {
        let on = switch (t, tool) { case (.crop, .crop): true; default: t == tool }
        return Button { tool = t; showing = true } label: { icon().frame(width: 44, height: 44).background(on ? AnyShapeStyle(.fill) : AnyShapeStyle(.clear), in: .circle).overlay { if on { Circle().strokeBorder(.primary, lineWidth: 2) } }.contentShape(.circle) }
            .accessibilityLabel(name).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func button(_ name: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: icon).frame(width: 44, height: 44).contentShape(.circle) }.accessibilityLabel(name)
    }
}

/// As wide as what's inside, until there isn't room.
private struct HugWidth: ViewModifier {
    @State private var width: CGFloat = 700
    func body(content: Content) -> some View { content.onScrollWidth { width = $0 }.frame(maxWidth: width) }
}
private extension View {
    @ViewBuilder
    func onScrollWidth(_ change: @escaping (CGFloat) -> Void) -> some View {
        if #available(iOS 18, *) { onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.width } action: { _, w in change(w) } } else { self }
    }
}

/// One frame, large, with the same marks. Picks, rejects and stars are saved to the library on the computer.
private struct FrameSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let rollId: Int
    @Binding var frameId: Int?
    @Binding var tool: MarkTool
    @Binding var finger: Bool
    @Binding var showing: Bool
    let history: MarkHistory
    let changed: (Int, [Mark]) -> Void
    let undo: () -> Void, redo: () -> Void
    @State private var larger = 0 // goes up when a larger picture arrives

    var body: some View {
        let frames = store.sheets.book.sheets[rollId]?.frames ?? []
        NavigationStack {
            if let i = frames.firstIndex(where: { $0.id == frameId }) {
                let f = frames[i]
                VStack(spacing: 12) {
                    let _ = larger
                    FrameCanvas(frame: f, picture: store.sheets.picture(f, roll: rollId, large: true), tool: $tool, finger: finger, showMarks: showing, changed: changed).id(f.id)
                    details(f)
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) { rating(f); Spacer(minLength: 12); steps(i, frames) }
                        VStack(spacing: 8) { rating(f); steps(i, frames) }
                    }
                    MarkTools(tool: $tool, finger: $finger, showing: $showing, history: history, hasMarks: !f.marks.isEmpty, undo: undo, redo: redo)
                }
                .padding(16)
                .navigationTitle("Frame \(f.number)")
                .task(id: f.id) { if await store.sheets.enlarge(f, roll: rollId) { larger += 1 } }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .interactiveDismissDisabled() // or a stroke down the picture would close it
        .pageSized()
    }

    @ViewBuilder
    private func details(_ f: SheetFrame) -> some View {
        let settings = [apertureText(f.aperture), f.shutter, f.lens].compactMap { $0 }.joined(separator: " · ")
        if !settings.isEmpty || f.notes != nil {
            VStack(spacing: 4) {
                if !settings.isEmpty { Text(settings).font(.callout) }
                if let n = f.notes { Text(n).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
            }
        }
    }
    private func rating(_ f: SheetFrame) -> some View {
        HStack(spacing: 8) {
            toggle("Pick", "flag.fill", on: f.flag == 1) { store.sheets.flag(rollId, f.id, f.flag == 1 ? 0 : 1) }
            toggle("Reject", "xmark", on: f.flag == -1) { store.sheets.flag(rollId, f.id, f.flag == -1 ? 0 : -1) }
            HStack(spacing: 0) {
                ForEach(1...5, id: \.self) { n in
                    let on = n <= (f.rating ?? 0)
                    Button { store.sheets.rate(rollId, f.id, stars: f.rating == n ? 0 : n) } label: { Image(systemName: on ? "star.fill" : "star").frame(width: 40, height: 44).contentShape(.rect) }
                        .buttonStyle(.plain).accessibilityLabel(counted(n, "star")).accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }
    private func toggle(_ name: String, _ icon: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(name, systemImage: icon).padding(.horizontal, 16).frame(minHeight: 44).foregroundStyle(on ? Color.black : .primary).background(on ? AnyShapeStyle(Color.amber) : AnyShapeStyle(.fill.tertiary), in: .capsule) }
            .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func steps(_ i: Int, _ frames: [SheetFrame]) -> some View {
        HStack(spacing: 8) {
            Button("Previous", systemImage: "chevron.left") { frameId = frames[i - 1].id }.disabled(i == 0)
            Button("Next", systemImage: "chevron.right") { frameId = frames[i + 1].id }.disabled(i == frames.count - 1)
        }
        .labelStyle(.iconOnly).buttonStyle(.bordered).buttonBorderShape(.circle).controlSize(.large)
    }
}
private extension View {
    /// As large as the iPad allows, instead of the small card in the middle.
    @ViewBuilder
    func pageSized() -> some View { if #available(iOS 18, *) { presentationSizing(.page) } else { self } }
}

/// Send the contact sheet to someone as a PDF or a picture.
private struct ShareSheetView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sheet: Sheet
    @AppStorage("shareMarks") private var marks = true

    var body: some View {
        let paper = SheetPaper(sheet: sheet, pictures: store.sheets.files(sheet), marks: marks)
        NavigationStack {
            Form {
                Section { Toggle("Include marks", isOn: $marks).tint(Color.amber) }
                Section {
                    ShareLink(item: SheetPDF(paper: paper), preview: SharePreview(paper.name)) { Label("Share as PDF", systemImage: "doc.richtext") }
                    ShareLink(item: SheetPicture(paper: paper), preview: SharePreview(paper.name)) { Label("Share as a picture", systemImage: "photo") }
                } footer: { Text("Your scans aren't changed. This makes a copy at screen size. For a sharper one with a QR code, export it on your computer.") }
            }
            .navigationTitle("Share contact sheet").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium])
    }
}
