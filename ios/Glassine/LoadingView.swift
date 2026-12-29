import SwiftUI

/// Drawn over the app when it's opened: the name, and a needle that goes through a roll's 36 frames. Then the app fades in.
/// A tap anywhere skips the rest. The app is already running behind it.
struct LoadingView: View {
    /// The whole of it, in seconds. `Loading.kt` on Android has the same times.
    static let length = 1.6
    /// Not for VoiceOver, which has nothing to say about it.
    @MainActor static var wanted: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.environment["LOADING"] == "0" { return false } // the tests don't wait for it
        #endif
        return !UIAccessibility.isVoiceOverRunning
    }
    /// Debug builds can slow it down, to test it.
    private static let pace: Double = {
        #if DEBUG
        return ProcessInfo.processInfo.environment["LOADING"].flatMap(Double.init) ?? 1
        #else
        return 1
        #endif
    }()

    let done: () -> Void
    @State private var start: Date?
    private let frames = 36

    var body: some View {
        TimelineView(.animation) { now in
            let t = start.map { now.date.timeIntervalSince($0) / Self.pace } ?? 0
            let part = { (from: Double, to: Double) in min(max((t - from) / (to - from), 0), 1) }
            ZStack {
                Color.paper
                VStack(spacing: 24) {
                    // A picture more than text, so it doesn't grow with the text size.
                    Text("GLASSINE").font(.custom("Barlow-Medium", fixedSize: 22)).kerning(5.3).padding(.leading, 5.3)
                    scale(shot: Int(part(0.15, 1.2) * Double(frames)))
                }
                .foregroundStyle(.primary)
                .opacity(part(0, 0.2) * (1 - part(1.25, 1.4)))
            }
            .opacity(1 - part(1.4, Self.length))
        }
        .ignoresSafeArea()
        .contentShape(.rect)
        .onTapGesture(perform: done)
        .accessibilityElement(children: .ignore).accessibilityIdentifier("loading")
        .onAppear { start = .now }
        .task {
            try? await Task.sleep(for: .seconds(Self.length * Self.pace))
            if !Task.isCancelled { done() }
        }
    }

    private func scale(shot: Int) -> some View {
        Canvas { c, size in
            let wide = size.width - 20, base = 24.0 // room for the numbers at both ends
            let x = { (i: Int) in 10 + wide * Double(i) / Double(frames) }
            for i in 0...frames {
                let whole = i % 6 == 0, tall = whole ? 15.0 : 8
                c.fill(Path(CGRect(x: x(i) - 0.5, y: base - tall, width: 1, height: tall)), with: .color(i <= shot ? .amberLine : whole ? .primary : .tick))
                if whole { c.draw(Text("\(i)").font(.custom("Barlow-Regular", fixedSize: 12)).foregroundStyle(.secondary), at: CGPoint(x: x(i), y: base + 12)) }
            }
            c.fill(Path(roundedRect: CGRect(x: x(shot) - 1.5, y: 0, width: 3, height: base), cornerRadius: 1.5), with: .color(.amberLine))
        }
        .frame(width: 250, height: 44)
    }
}
