import GlassineCore
import SwiftUI

/// "15 s" or "2 min 30 s".
func exposureText(_ s: Double) -> String {
    guard s >= 60 else { return "\(Reciprocity.shutter(s)) s" }
    let n = Int(s.rounded())
    return n % 60 == 0 ? "\(n / 60) min" : "\(n / 60) min \(n % 60) s"
}

/// "1/250", "8 s" or "2 min".
func shutterText(_ s: String) -> String { Reciprocity.seconds(s).flatMap { $0 >= 60 ? exposureText($0) : nil } ?? Scales.shown(s) }
/// What a film needs once the meter says a second or more.
func longOffer(_ film: String, metered t: Double) -> String {
    switch Reciprocity.answer(film, metered: t) {
    case .time(let s) where s > t: "\(exposureText(t)) needs about \(exposureText(s)) on this film"
    case .open: "This film needs a correction at \(exposureText(t))"
    default: "Long exposure"
    }
}

/// The time a film needs when the meter says a second or more, with a timer.
struct LongExposureView: View {
    @Environment(\.dismiss) private var dismiss
    let roll: Roll
    /// Logs the frame with this shutter time.
    let log: (String) -> Void
    @State private var metered: Double
    @State private var timing = false

    init(roll: Roll, metered: Double?, log: @escaping (String) -> Void) {
        self.roll = roll; self.log = log
        _metered = State(initialValue: max(1, metered ?? 8))
    }

    private var answer: Reciprocity.Answer { Reciprocity.answer(roll.film, metered: metered) }
    private var seconds: Double { if case .time(let s) = answer { s } else { metered } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Film", value: roll.film)
                    Picker("Your meter says", selection: $metered) {
                        ForEach(Array(Set(Reciprocity.metered + [metered])).sorted(), id: \.self) { Text(exposureText($0)).tag($0) }
                    }
                    .accessibilityIdentifier("metered")
                }
                Section {
                    VStack(spacing: 8) {
                        Text("Expose for").foregroundStyle(.secondary)
                        Text(exposureText(seconds)).font(.system(size: seconds < 60 ? 72 : 48, weight: .bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).accessibilityIdentifier("exposeFor")
                        Text(advice).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 16)
                } footer: { Text(source) }
            }
            .safeAreaInset(edge: .bottom) {
                Button("Start \(exposureText(seconds)) timer") { timing = true }.buttonStyle(InkButton()).padding(.horizontal, 16).padding(.vertical, 12).background(.bar)
            }
            .navigationTitle("Long exposure").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .fullScreenCover(isPresented: $timing) {
                ExposureTimer(film: roll.film, seconds: seconds, number: roll.nextNumber) { s in log(Reciprocity.shutter(s)); dismiss() }
            }
        }
    }

    private var advice: String {
        switch answer {
        case .asMetered: return "No correction needed."
        case .time(let s):
            let stops = log2(s / metered)
            return stops < 0.05 ? "No correction needed." : "\(stops.formatted(.number.precision(.fractionLength(1)))) stops more than the meter says."
        case .open(let stops, let filter):
            let open = stops > 0 ? "Open the lens by \(stops == 1 ? "1 stop" : stops == 0.5 ? "½ stop" : stops < 0.5 ? "⅓ stop" : "⅔ stop")" : nil
            switch (open, filter) {
            case (let o?, let f?): return "\(o) and use a \(f) filter."
            case (let o?, nil): return "\(o)."
            default: return "Use a \(filter ?? "") filter."
            }
        case .tooLong: return "This is longer than the film's data sheet covers, so the time isn't corrected."
        case .unknown(let testing): return testing ? "The maker gives no figures past 1 s and says to test, so the time isn't corrected." : "Glassine has no figures for this film, so the time isn't corrected."
        }
    }
    private var source: String {
        guard let f = Reciprocity.films[roll.film] else { return "Try a few longer exposures too, and note which one worked." }
        return "From \(f.maker)'s own figures (\(f.sheet)). For a shot that matters, take a longer one too."
    }
}

/// Counts down to opening the shutter, then to closing it.
private struct ExposureTimer: View {
    @Environment(\.dismiss) private var dismiss
    let film: String, seconds: Double, number: Int
    let log: (Double) -> Void
    @State private var opens = Date.now.addingTimeInterval(3)
    /// How long the shutter was open, once it's closed.
    @State private var open: Double?
    @State private var wasAwake = false

    var body: some View {
        TimelineView(.animation(minimumInterval: 0.05, paused: open != nil)) { t in
            let elapsed = open ?? t.date.timeIntervalSince(opens)
            VStack(spacing: 24) {
                Text(film).font(.headline)
                Spacer()
                ZStack {
                    Circle().stroke(.fill.tertiary, lineWidth: 10)
                    Circle().trim(from: 0, to: min(1, max(0, elapsed / seconds))).stroke(Color.amber, style: StrokeStyle(lineWidth: 10, lineCap: .round)).rotationEffect(.degrees(-90))
                    VStack(spacing: 4) {
                        Text(big(elapsed)).font(.system(size: 72, weight: .bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 24)
                        Text(small(elapsed)).font(.title3).multilineTextAlignment(.center).padding(.horizontal, 32)
                    }
                }
                .frame(maxWidth: 300, maxHeight: 300).accessibilityElement(children: .combine)
                Spacer()
                VStack(spacing: 8) {
                    if let open {
                        Button("Log shot \(number) at \(exposureText(open))") { log(open) }.buttonStyle(InkButton()).accessibilityIdentifier("logLong")
                        Button("Don't log it") { dismiss() }.frame(minHeight: 44)
                    } else if elapsed < 0 {
                        Button("Cancel") { dismiss() }.frame(minHeight: 44)
                    } else {
                        Button("Shutter closed early") { open = max(1, elapsed < 3 ? (elapsed * 10).rounded() / 10 : elapsed.rounded()) }.frame(minHeight: 44)
                    }
                }
                .frame(height: 112, alignment: .bottom) // the ring stays put when the buttons change
            }
            .padding(24)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(.black).environment(\.colorScheme, .dark).tint(.white).foregroundStyle(.white)
        .task {
            let buzz = UINotificationFeedbackGenerator()
            buzz.prepare()
            guard await sleep(until: opens) else { return }
            buzz.notificationOccurred(.warning)
            guard await sleep(until: opens.addingTimeInterval(seconds)), open == nil else { return }
            open = seconds
            for _ in 0..<3 { buzz.notificationOccurred(.success); try? await Task.sleep(for: .milliseconds(400)) }
        }
        .onAppear { wasAwake = UIApplication.shared.isIdleTimerDisabled; UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = wasAwake }
    }

    private func sleep(until d: Date) async -> Bool {
        try? await Task.sleep(for: .seconds(max(0, d.timeIntervalSinceNow)))
        return !Task.isCancelled
    }
    private func big(_ e: Double) -> String {
        if let open { return exposureText(open) }
        let left = Int((e < 0 ? -e : max(0, seconds - e)).rounded(.up))
        return left >= 60 && e >= 0 ? String(format: "%d:%02d", left / 60, left % 60) : "\(left)"
    }
    private func small(_ e: Double) -> String {
        if let open { return open == seconds ? "Close the shutter" : "Shutter closed" }
        return e < 0 ? "Get ready to open" : "left of \(exposureText(seconds))"
    }
}
