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
                        List { update; content(s, all) }
                        List { meters(s) }
                    }
                } else {
                    List {
                        update
                        if let s { content(s, all); meters(s) }
                    }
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
    private var update: some View { if !store.library.canManageStock && store.notebook.syncedAt != nil { Section { UpdateNote(what: "see your stats here") } } }

    @ViewBuilder
    private func content(_ s: Stats, _ all: [Stats]) -> some View {
        let frames = s.totals.frames > 0 // someone who never logs frames still gets a chart
        let n = frames ? s.totals.frames : s.totals.rolls
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(n, format: .number).font(.system(.largeTitle, weight: .bold).monospacedDigit())
                Text("\(frames ? "frame" : "roll")\(n == 1 ? "" : "s") shot\(s.year.map { " in \($0)" } ?? "")").foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            Stems(points: points(s, all, frames: frames), unit: frames ? "frame" : "roll")
                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 } // or the line starts at the first month's letter
            if frames { LabeledContent("Rolls", value: s.totals.rolls, format: .number) }
            if s.totals.costCents > 0 { LabeledContent("Film and development", value: money(s.totals.costCents)) }
            if let c = s.totals.costPerFrameCents { LabeledContent("Cost per frame, finished rolls", value: money(c)) }
        } footer: {
            if store.notebook.syncedAt != nil && store.computer == nil { Text("From the computer you used before. Rolls since then are counted once you pair again.") }
            else if let d = store.notebook.syncedAt { Text("As of the last sync, \(Text(d, format: .relative(presentation: .named))).") }
        }
    }

    @ViewBuilder
    private func meters(_ s: Stats) -> some View {
        Meters(title: "Film", unit: "roll", rows: s.films)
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

/// A dot on a stem for each month or year, like the desktop app.
private struct Stems: View {
    struct Point: Identifiable { let id: Int, label: String, full: String, value: Int }
    let points: [Point], unit: String
    var body: some View {
        let most = max(1, points.map(\.value).max() ?? 1)
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(points) { p in
                VStack(spacing: 4) {
                    if p.value > 0 {
                        Text("\(p.value)").font(.caption2.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6)
                        VStack(spacing: 0) {
                            Circle().frame(width: 8, height: 8)
                            Rectangle().frame(width: 1.6, height: 96 * CGFloat(p.value) / CGFloat(most))
                        }
                    }
                    Text(p.label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore).accessibilityLabel("\(p.full), \(counted(p.value, unit))")
            }
        }
        .frame(minHeight: 140, alignment: .bottom).padding(.vertical, 8)
    }
}

private struct Meters: View {
    let title: String, unit: String, rows: [Stats.Count]
    var body: some View {
        if !rows.isEmpty {
            let most = max(1, rows.map(\.count).max() ?? 1)
            Section(title) {
                ForEach(rows) { r in
                    VStack(spacing: 8) {
                        HStack { Text(r.name ?? "Unknown"); Spacer(); Text(r.count, format: .number).monospacedDigit().foregroundStyle(.secondary) }
                        GeometryReader { g in
                            let w = max(0, g.size.width - 8) * CGFloat(r.count) / CGFloat(most)
                            ZStack(alignment: .leading) {
                                Capsule().fill(.quaternary).frame(height: 1.6)
                                Capsule().frame(width: w, height: 1.6)
                                Circle().frame(width: 8, height: 8).offset(x: w)
                            }
                            .frame(height: 8)
                        }
                        .frame(height: 8)
                    }
                    .padding(.vertical, 4)
                    .accessibilityElement(children: .ignore).accessibilityLabel("\(r.name ?? "Unknown"), \(counted(r.count, unit))")
                }
            }
        }
    }
}
