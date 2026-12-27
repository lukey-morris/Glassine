import GlassineCore
import SwiftUI

/// The computer's stats as of the last sync, or this phone's own without a computer.
struct StatsView: View {
    @Environment(Store.self) private var store
    @Environment(\.isWide) private var wide
    @State private var chosen: String?

    var body: some View {
        let all = store.library.stats ?? []
        let s = all.first { $0.id == chosen } ?? all.first
        NavigationStack {
            Group {
                if wide, let s {
                    HStack(spacing: 0) {
                        List { update; content(s, all) }.paperList()
                        List { meters(s) }.paperList()
                    }
                } else {
                    List {
                        update
                        if let s { content(s, all); meters(s) }
                    }
                    .paperList()
                }
            }
            .overlay { if all.isEmpty && store.library.canManageStock { ContentUnavailableView("No stats yet", systemImage: "chart.bar", description: Text(store.computer == nil ? "They appear once you've loaded a roll." : "They appear once you've loaded a roll and synced.")) } }
            .navigationTitle("Stats")
            .syncing()
            .toolbar {
                if all.filter({ $0.year != nil }).count > 1 {
                    ToolbarItem(placement: .topBarTrailing) {
                        Picker("Year", selection: Binding(get: { chosen ?? all[0].id }, set: { chosen = $0 })) { ForEach(all) { Text($0.year ?? "All years").tag($0.id) } }.pickerStyle(.menu)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var update: some View { if !store.library.canManageStock && store.notebook.syncedAt != nil { UpdateNote(what: "see your stats here").paperRow() } }

    @ViewBuilder
    private func content(_ s: Stats, _ all: [Stats]) -> some View {
        let frames = s.totals.frames > 0 // someone who never logs frames still gets a chart
        let n = frames ? s.totals.frames : s.totals.rolls
        Group {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(n, format: .number.grouping(.never)).font(.number(104)).lineLimit(1).minimumScaleFactor(0.6)
                Text("\(frames ? "frame" : "roll")\(n == 1 ? "" : "s") shot\(s.year.map { " in \($0)" } ?? "")").foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            Stems(points: points(s, all, frames: frames), unit: frames ? "frame" : "roll")
        }
        .paperRow().listRowSeparator(.hidden)
        Group {
            if frames { LabeledContent("Rolls", value: s.totals.rolls, format: .number) }
            if s.totals.costCents > 0 { LabeledContent("Film and development", value: money(s.totals.costCents)) }
            if let c = s.totals.costPerFrameCents { LabeledContent("Cost per frame, finished rolls", value: money(c)) }
        }
        .frame(minHeight: 32).paperRow()
        Group {
            if store.notebook.syncedAt != nil && store.computer == nil { Text("From the computer you used before. Rolls since then are counted once you pair again.") }
            else if let d = store.notebook.syncedAt { Text("As of the last sync, \(Text(d, format: .relative(presentation: .named))).") }
        }
        .font(.app(.footnote)).foregroundStyle(.secondary).paperRow().listRowSeparator(.hidden)
    }

    @ViewBuilder
    private func meters(_ s: Stats) -> some View {
        Meters(title: "Film", unit: "roll", rows: s.films, films: true)
        Meters(title: "Cameras", unit: "roll", rows: s.cameras)
        Meters(title: "Lenses", unit: "frame", rows: s.lenses)
    }

    private func points(_ s: Stats, _ all: [Stats], frames: Bool) -> [Stems.Point] {
        if let months = s.months {
            let names = Calendar.current.veryShortStandaloneMonthSymbols, full = Calendar.current.standaloneMonthSymbols
            return months.filter { (1...12).contains($0.month) }.map { Stems.Point(id: $0.month, label: names[$0.month - 1], full: full[$0.month - 1], value: frames ? $0.frames : $0.rolls) }
        }
        var out: [Stems.Point] = []
        for t in all.prefix(12) { // newest first
            guard let y = t.year, let id = Int(y) else { continue }
            out.append(.init(id: id, label: "\u{2019}\(y.suffix(2))", full: y, value: frames ? t.totals.frames : t.totals.rolls))
        }
        return out.reversed()
    }
}

/// A line for each month or year, with the highest one in amber, like the desktop app.
private struct Stems: View {
    struct Point: Identifiable { let id: Int, label: String, full: String, value: Int }
    let points: [Point], unit: String
    var body: some View {
        let most = max(1, points.map(\.value).max() ?? 1), top = points.first { $0.value == most }?.id
        VStack(spacing: 6) {
            HStack(alignment: .bottom, spacing: 0) {
                ForEach(points) { p in
                    VStack(spacing: 3) {
                        if p.value > 0 {
                            Text("\(p.value)").font(.app(.footnote).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6)
                            Rectangle().fill(p.id == top ? Color.amberLine : .primary).frame(width: p.id == top ? 3 : 1.5, height: max(2, 130 * CGFloat(p.value) / CGFloat(most)))
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement(children: .ignore).accessibilityLabel("\(p.full), \(counted(p.value, unit))")
                }
            }
            .frame(height: 156, alignment: .bottom)
            Rectangle().fill(Color.tick).frame(height: 1)
            HStack(spacing: 0) { ForEach(points) { p in Text(p.label).font(.app(.footnote)).foregroundStyle(.secondary).lineLimit(1).frame(maxWidth: .infinity) } }.accessibilityHidden(true)
        }
        .padding(.vertical, 8)
    }
}

private struct Meters: View {
    let title: String, unit: String, rows: [Stats.Count]
    var films = false
    var body: some View {
        if !rows.isEmpty {
            let most = max(1, rows.map(\.count).max() ?? 1)
            Section {
                ForEach(rows) { r in
                    HStack(spacing: 12) {
                        if films { CanisterView(r.name ?? "Film", height: 42) }
                        VStack(spacing: 6) {
                            HStack { Text(r.name ?? "Unknown"); Spacer(); Text(r.count, format: .number).monospacedDigit() }
                            GeometryReader { g in
                                let w = g.size.width * CGFloat(r.count) / CGFloat(most)
                                ZStack(alignment: .leading) {
                                    Rectangle().fill(Color.hairline).frame(height: 1)
                                    Rectangle().frame(width: w, height: 2)
                                    Rectangle().frame(width: 2, height: 10).offset(x: max(0, w - 2))
                                }
                                .frame(height: 10)
                            }
                            .frame(height: 10)
                        }
                    }
                    .paperRow().listRowSeparator(.hidden)
                    .accessibilityElement(children: .ignore).accessibilityLabel("\(r.name ?? "Unknown"), \(counted(r.count, unit))")
                }
            } header: { Heading(title) }
        }
    }
}
