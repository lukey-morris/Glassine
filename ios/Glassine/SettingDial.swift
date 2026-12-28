import SwiftUI

/// A setting on a scale that slides under a line, as in a viewfinder. Its name opens the whole list, for a value that's far away.
struct SettingDial: View {
    let name: String
    let values: [String]
    /// What the next shot will have. nil shows a dash.
    let value: String?
    /// Chosen for the next shot, not carried over from the last.
    let chosen: Bool
    /// Nothing to carry over, so there's a dash to start from.
    let blank: Bool
    let pick: (String?) -> Void
    @State private var at: String?
    @State private var width: CGFloat = 0
    @AppStorage(Setting.vibrate) private var vibrate = true
    @ScaledMetric(relativeTo: .body) private var stop: CGFloat = 72
    @ScaledMetric(relativeTo: .subheadline) private var label: CGFloat = 66
    private static let none = "–"

    private var all: [String] { blank ? [Self.none] + values : values }

    var body: some View {
        HStack(spacing: 8) {
            Menu { ForEach(values, id: \.self) { v in Button(v) { pick(v) } } } label: {
                Text(name).font(.app(.subheadline)).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7).frame(width: label, alignment: .leading).frame(minHeight: 44).contentShape(.rect)
            }
            .menuOrder(.fixed).accessibilityLabel(name).accessibilityValue(value ?? "Not set")
            scale
        }
        .frame(height: 56)
    }

    /// Puts the line back on the value when the scale itself has changed. Without the nil, `at` is the same as before, so nothing scrolls and the line is left over another value.
    private func lineUp() {
        at = nil
        Task { at = value ?? Self.none }
    }

    private var scale: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                ForEach(all, id: \.self) { v in
                    let on = v == (value ?? Self.none)
                    VStack(spacing: 2) {
                        Canvas { c, size in
                            // The tick for this value, and the thirds on both sides of it.
                            for i in -1...1 { let h: CGFloat = i == 0 ? 15 : 8; c.fill(Path(CGRect(x: size.width / 2 + CGFloat(i) * size.width / 3 - 0.75, y: 0, width: i == 0 ? 1.5 : 1, height: h)), with: .color(i == 0 ? .primary : .tick)) }
                        }
                        .frame(height: 22)
                        Text(v).font(on ? .app(.title3, chosen ? .semibold : .medium) : .app(.callout)).foregroundStyle(on ? .primary : .secondary).lineLimit(1).minimumScaleFactor(0.6).frame(height: 28)
                    }
                    .frame(width: stop).contentShape(.rect)
                    .onTapGesture { pick(v == Self.none ? nil : v) }
                }
            }
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
        .scrollPosition(id: $at, anchor: .center)
        .contentMargins(.horizontal, max(0, (width - stop) / 2), for: .scrollContent)
        .mask { LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.18), .init(color: .black, location: 0.82), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing) }
        .overlay(alignment: .top) { Capsule().fill(Color.amberLine).frame(width: 3.5, height: 22).allowsHitTesting(false) }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: width) { if width > 0 { lineUp() } }
        .onChange(of: all) { lineUp() } // another lens, or the dash goes once there's a shot to carry over from
        .onChange(of: value) { if at != value ?? Self.none { at = value ?? Self.none } }
        .onChange(of: at) { _, now in
            // Only a drag: when it was moved to follow the value, they're the same already.
            guard let now, now != value ?? Self.none else { return }
            pick(now == Self.none ? nil : now)
        }
        .sensoryFeedback(.selection, trigger: value) { old, _ in vibrate && old != nil }
        .accessibilityElement(children: .ignore).accessibilityIdentifier("dial-\(name)").accessibilityLabel(name).accessibilityValue(value ?? "Not set")
        .accessibilityAdjustableAction { d in
            let i = value.flatMap(values.firstIndex)
            let to = d == .increment ? (i ?? -1) + 1 : (i ?? 1) - 1
            if values.indices.contains(to) { pick(values[to]) }
        }
    }
}
