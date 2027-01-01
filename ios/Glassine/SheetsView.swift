import GlassineCore
import SwiftUI

/// Scanned rolls from the computer on the left, and the chosen one's contact sheet to draw on. iPad only.
struct SheetsView: View {
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @State private var pairing = false // in a narrow window
    @State private var columns = NavigationSplitViewVisibility.automatic
    @State private var find = ""

    var body: some View {
        @Bindable var store = store
        let rolls = store.sheets.book.rolls ?? []
        let words = find.split(separator: " ")
        let shown = rolls.filter { r in words.allSatisfy { w in [r.film, r.code, r.camera].contains { $0?.localizedStandardContains(w) == true } } }
        NavigationSplitView(columnVisibility: $columns) {
            List(shown, selection: $store.sheet) { r in SheetRow(roll: r).tag(r.id).listRowBackground(store.sheet == r.id ? RoundedRectangle(cornerRadius: 20).fill(Color(.tertiarySystemFill)) : nil) }
                .overlay { if rolls.isEmpty { empty } else if shown.isEmpty { ContentUnavailableView.search(text: find) } }
                .searchable(text: $find, prompt: "Find a roll")
                .paperForm()
                .navigationTitle("Contact sheets").navigationBarTitleDisplayMode(.large)
                .syncing()
        } detail: {
            if store.computer == nil { pair }
            else if let id = store.sheet, rolls.contains(where: { $0.id == id }) { SheetView(rollId: id).id(id) }
            else { ContentUnavailableView("No roll chosen", systemImage: "rectangle.split.3x3", description: Text(rolls.isEmpty ? "Your scanned rolls appear in the list." : "Choose a roll to see its contact sheet.")) }
        }
    }

    /// Why there's nothing here. Without Sync, pairing does more than bring contact sheets, so it says that too.
    private var why: String {
        store.isSharing ? "Sync carries your log, but your photos stay on your computer. Pair this iPad with it once to see your scanned rolls here and draw on them."
            : "Your photos stay on your computer. Pair this iPad with it to see your scanned rolls here and draw on them. Everything on this iPad goes across to your computer, and you add cameras and lenses there from then on."
    }
    /// The steps themselves, in place of a sheet.
    private var pair: some View {
        GeometryReader { g in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Bring in your contact sheets").font(.app(.title, .medium)).accessibilityAddTraits(.isHeader)
                    Text(why).foregroundStyle(.secondary).padding(.top, 8).padding(.bottom, 22)
                    PairSteps(lined: true)
                }
                .font(.app(.body)).frame(maxWidth: 460).padding(24).frame(maxWidth: .infinity, minHeight: g.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Color.paper)
    }

    @ViewBuilder
    private var empty: some View {
        if store.computer == nil {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if wide { Text("Your scanned rolls will be listed here.").foregroundStyle(.secondary) }
                    else {
                        Text(why).foregroundStyle(.secondary)
                        Button("Pair with your computer") { pairing = true }.buttonStyle(BigButton())
                    }
                }
                .font(.app(.body)).frame(maxWidth: .infinity, alignment: .leading).padding(20)
            }
            .scrollBounceBehavior(.basedOnSize)
            .sheet(isPresented: $pairing) {
                NavigationStack {
                    ScrollView { PairSteps().padding(24) }.background(Color.paper)
                        .navigationTitle("Pair with your computer").navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { pairing = false } } }
                }
            }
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
        HStack(spacing: 14) {
            CanisterView(roll.film, format: roll.format, height: 62)
            VStack(alignment: .leading, spacing: 4) {
                Text(roll.film).font(.app(.body, .medium)).foregroundStyle(Color(.label)) // these two stay readable on the chosen row, light or dark
                Text([roll.code, roll.camera, roll.scannedOn.map { dayText($0, .dateTime.day().month(.abbreviated).year()) }].compactMap { $0 }.joined(separator: " · ")).font(.app(.subheadline)).foregroundStyle(Color(.secondaryLabel))
                Text([counted(roll.frames, "frame"), roll.marked > 0 ? "\(roll.marked) marked" : nil].compactMap { $0 }.joined(separator: " · ")).font(.app(.subheadline)).foregroundStyle(Color(.secondaryLabel))
            }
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
                    .paperForm()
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
        .onAppear { store.sheetOpen = true }.onDisappear { store.sheetOpen = false }
        .task(id: store.notebook.syncedAt) { await sheets.open(rollId) }
    }

    @ViewBuilder
    private func note(_ sheet: Sheet) -> some View {
        if let a = store.sheets.arriving[rollId] {
            ProgressView(value: Double(a.done), total: Double(a.of)) { Text("Getting pictures, \(a.done) of \(a.of)").font(.app(.footnote)) }.padding(12).frame(maxWidth: 320).background(.regularMaterial, in: .rect(cornerRadius: 16)).padding(8)
        } else if let p = store.sheets.problem { Text(p).font(.app(.footnote)).padding(12).background(.regularMaterial, in: .rect(cornerRadius: 16)).padding(8) }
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
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 2) { drawing; line(6); editing(short: false) }
            HStack(spacing: 0) { drawing; line(3); editing(short: true) } // beside the list on an upright iPad
            VStack(spacing: 0) { HStack(spacing: 0) { drawing }; HStack(spacing: 0) { editing(short: true) } } // in a narrow window
        }
        .padding(6)
        .background(.regularMaterial, in: .rect(cornerRadius: 28)).clipShape(.rect(cornerRadius: 28)).shadow(color: .black.opacity(0.2), radius: 12, y: 2)
        .buttonStyle(PressButton())
    }
    private func line(_ room: Double) -> some View { Divider().frame(height: 28).padding(.horizontal, room) }
    @ViewBuilder
    private var drawing: some View {
        ForEach(Mark.Colour.allCases, id: \.self) { c in
            choice(.pen(c), "\(c.rawValue.capitalized) pencil") { Circle().fill(Color(c.ink)).overlay { Circle().strokeBorder(.secondary, lineWidth: 1) }.frame(width: 22, height: 22) }
        }
        choice(.crop(colour), "Crop") { Image(systemName: "crop") }
        choice(.eraser, "Eraser") { Image(systemName: "eraser") }
    }
    /// The short one has only pictures.
    @ViewBuilder
    private func editing(short: Bool) -> some View {
        button("Undo", "arrow.uturn.backward", undo).disabled(history.past.isEmpty)
        button("Redo", "arrow.uturn.forward", redo).disabled(history.future.isEmpty)
        if let clear { button("Clear marks", "trash", clear).disabled(!hasMarks) }
        if !short { line(6) }
        button(showing ? "Hide marks" : "Show marks", showing ? "eye" : "eye.slash") { showing.toggle() }
        Button { finger.toggle() } label: { HStack(spacing: 6) { Image(systemName: "hand.draw"); if !short { Text("Finger") } }.padding(.horizontal, short ? 0 : 12).frame(minWidth: 44).frame(height: 44).background(finger ? AnyShapeStyle(.fill.tertiary) : AnyShapeStyle(.clear), in: .capsule) }
            .accessibilityLabel("Draw with a finger").accessibilityAddTraits(finger ? .isSelected : [])
    }
    /// A crop is drawn in the last pencil's colour.
    private var colour: Mark.Colour { switch tool { case .pen(let c), .crop(let c): c; case .eraser: .red } }
    private func choice(_ t: MarkTool, _ name: String, @ViewBuilder _ icon: () -> some View) -> some View {
        let on = switch (t, tool) { case (.crop, .crop): true; default: t == tool }
        return Button { tool = t; showing = true } label: { icon().frame(width: 44, height: 44).background(on ? AnyShapeStyle(.fill.tertiary) : AnyShapeStyle(.clear), in: .circle).overlay { if on { Circle().strokeBorder(.primary, lineWidth: 2) } }.contentShape(.circle) }
            .accessibilityLabel(name).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func button(_ name: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: icon).frame(width: 44, height: 44).contentShape(.circle) }.accessibilityLabel(name)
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
                        HStack(spacing: 8) { flags(f); stars(f); Spacer(minLength: 12); steps(i, frames) }
                        VStack(spacing: 8) { stars(f); HStack(spacing: 8) { flags(f); Spacer(minLength: 8); steps(i, frames) } }
                    }
                    MarkTools(tool: $tool, finger: $finger, showing: $showing, history: history, hasMarks: !f.marks.isEmpty, undo: undo, redo: redo)
                }
                .padding(16)
                .paperForm()
                .navigationTitle("Frame \(f.number)").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                .task(id: f.id) { if await store.sheets.enlarge(f, roll: rollId) { larger += 1 } }
            }
        }
        .interactiveDismissDisabled() // or a stroke down the picture would close it
        .pageSized()
    }

    @ViewBuilder
    private func details(_ f: SheetFrame) -> some View {
        let settings = [apertureText(f.aperture), f.shutter, f.lens].compactMap { $0 }.joined(separator: " · ")
        if !settings.isEmpty || f.notes != nil {
            VStack(spacing: 4) {
                if !settings.isEmpty { Text(settings).font(.app(.callout)) }
                if let n = f.notes { Text(n).font(.app(.footnote)).foregroundStyle(.secondary).lineLimit(3) }
            }
        }
    }
    private func flags(_ f: SheetFrame) -> some View {
        HStack(spacing: 8) {
            toggle("Pick", "flag.fill", on: f.flag == 1) { store.sheets.flag(rollId, f.id, f.flag == 1 ? 0 : 1) }
            toggle("Reject", "xmark", on: f.flag == -1) { store.sheets.flag(rollId, f.id, f.flag == -1 ? 0 : -1) }
        }
    }
    private func stars(_ f: SheetFrame) -> some View {
        HStack(spacing: 0) {
            ForEach(1...5, id: \.self) { n in
                let on = n <= (f.rating ?? 0)
                Button { store.sheets.rate(rollId, f.id, stars: f.rating == n ? 0 : n) } label: { Image(systemName: on ? "star.fill" : "star").frame(width: 40, height: 44).contentShape(.rect) }
                    .buttonStyle(PressButton()).accessibilityLabel(counted(n, "star")).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
    private func toggle(_ name: String, _ icon: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(name, systemImage: icon).lineLimit(1).fixedSize().padding(.horizontal, 16).frame(minHeight: 44).foregroundStyle(.primary).background(on ? AnyShapeStyle(Color.softAmber) : AnyShapeStyle(.fill.tertiary), in: .capsule) }
            .buttonStyle(PressButton()).accessibilityAddTraits(on ? .isSelected : [])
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
            .paperForm()
            .navigationTitle("Share contact sheet").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium])
    }
}
