import AppIntents
import GlassineCore
import SwiftUI
import WidgetKit

@main
struct GlassineWidgets: WidgetBundle {
    var body: some Widget {
        RollWidget()
        if #available(iOS 18, *) { LogShotControl() }
    }
}

struct ChooseCamera: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Camera"
    static let description = IntentDescription("The camera to show.")
    @Parameter(title: "Camera", description: "The camera used last, if you don't choose one.")
    var camera: CameraEntity?
}

struct RollEntry: TimelineEntry {
    let date: Date
    var roll: GlanceRoll?
    /// Logged here and not yet taken in by the app, so it can still be undone here.
    var canUndo = false
    static let sample = RollEntry(date: .now, roll: GlanceRoll(id: 0, cameraId: 0, camera: "Nikon FM2", film: "Kodak Portra 400", shots: 12, exposures: 36, aperture: 8, shutter: "1/250", lens: "Nikkor 50mm"))
}

struct RollProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> RollEntry { .sample }
    func snapshot(for choice: ChooseCamera, in context: Context) async -> RollEntry {
        let e = entry(choice)
        return context.isPreview && e.roll == nil ? .sample : e
    }
    /// It changes only when a shot is logged, and that reloads it.
    func timeline(for choice: ChooseCamera, in context: Context) async -> Timeline<RollEntry> { Timeline(entries: [entry(choice)], policy: .never) }

    private func entry(_ choice: ChooseCamera) -> RollEntry {
        let rolls = Shelf.shared?.rolls ?? []
        let roll = if let c = choice.camera { rolls.first { $0.cameraId == c.id } } else { rolls.first }
        return RollEntry(date: .now, roll: roll, canUndo: roll.map { r in Shelf.shared?.waiting.contains { $0.rollId == r.id } ?? false } ?? false)
    }
}

struct RollWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "roll", intent: ChooseCamera.self, provider: RollProvider()) { RollWidgetView(entry: $0) }
            .configurationDisplayName("Roll in the camera")
            .description("How far through the roll you are. The medium one also logs a shot.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}

private struct RollWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var rendering
    let entry: RollEntry

    var body: some View {
        Group {
            if let roll = entry.roll {
                switch family {
                case .systemMedium: medium(roll)
                case .accessoryCircular: circular(roll)
                case .accessoryRectangular: rectangular(roll)
                default: small(roll)
                }
            } else { empty }
        }
        .containerBackground(for: .widget) { Color(.systemBackground) }
        .widgetURL(entry.roll.flatMap { URL(string: "glassine://roll/\($0.id)") })
    }

    @ViewBuilder
    private var empty: some View {
        if family == .accessoryCircular {
            ZStack { AccessoryWidgetBackground(); Image(systemName: "film").font(.title3) }.accessibilityElement().accessibilityLabel("No roll loaded")
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text("No roll loaded").font(.headline)
                Text("Load one in Glassine.").font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func title(_ r: GlanceRoll) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(r.camera).font(.footnote.weight(.semibold))
            Text(r.film).font(.footnote).foregroundStyle(.secondary)
        }
        .lineLimit(1).minimumScaleFactor(0.8)
    }

    private func count(_ r: GlanceRoll) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text("\(r.shots)").font(.system(size: 38, weight: .bold)).widgetAccentable()
            if let all = r.exposures { Text("/ \(all)").font(.title3).foregroundStyle(.secondary) }
        }
        .monospacedDigit().invalidatableContent()
        .accessibilityElement(children: .ignore).accessibilityLabel(shot(r))
    }
    private func shot(_ r: GlanceRoll) -> String { r.exposures.map { "\(r.shots) of \($0) shot" } ?? "\(r.shots) shot" }

    private func small(_ r: GlanceRoll) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            title(r)
            Spacer(minLength: 0)
            count(r)
            if let all = r.exposures, all > 0 {
                Capsule().fill(.fill.tertiary).frame(height: 5)
                    .overlay(alignment: .leading) { GeometryReader { g in Capsule().fill(amber).frame(width: g.size.width * min(1, Double(r.shots) / Double(all))) } }
                    .accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func medium(_ r: GlanceRoll) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                title(r)
                Spacer(minLength: 0)
                count(r)
                if entry.canUndo {
                    Button(intent: WidgetUndoIntent(rollId: r.id)) { Label("Undo \(r.shots)", systemImage: "arrow.uturn.backward").frame(minHeight: 28).contentShape(.rect) }
                        .buttonStyle(.plain).font(.footnote.weight(.semibold))
                } else {
                    Text([aperture(r), r.shutter.map(Scales.shown), lens(r)].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary).lineLimit(1).frame(minHeight: 28)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            Button(intent: WidgetShotIntent(rollId: r.id)) {
                VStack(spacing: 0) {
                    Text("Log shot").font(.footnote.weight(.semibold))
                    Text("\(r.shots + 1)").font(.system(size: 34, weight: .bold)).monospacedDigit().invalidatableContent()
                }
                .foregroundStyle(.primary).frame(maxWidth: 124, maxHeight: .infinity)
                // Tinted, every colour turns into the same one, and only how solid it is shows.
                .background(rendering == .fullColor ? Color.softAmber : .white.opacity(0.2), in: .rect(cornerRadius: 16))
            }
            .buttonStyle(.plain)
        }
    }

    /// Opens the roll. A button here did nothing but open the app when tested on the Lock Screen, so logging from there is LogShotControl's.
    @ViewBuilder
    private func circular(_ r: GlanceRoll) -> some View {
        let number = Text("\(r.shots)").monospacedDigit()
        Group {
            if let all = r.exposures, all > 0 {
                Gauge(value: Double(min(r.shots, all)), in: 0...Double(all)) { Image(systemName: "film") } currentValueLabel: { number }.gaugeStyle(.accessoryCircularCapacity)
            } else {
                ZStack { AccessoryWidgetBackground(); number.font(.title2.bold()) }
            }
        }
        .widgetAccentable().accessibilityElement(children: .ignore).accessibilityLabel("\(r.camera), \(shot(r))")
    }

    private func rectangular(_ r: GlanceRoll) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(r.camera).font(.headline).widgetAccentable()
            Text(r.film)
            Text(shot(r)).foregroundStyle(.secondary).invalidatableContent()
        }
        .lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity, alignment: .leading)
    }

    private func aperture(_ r: GlanceRoll) -> String? { r.aperture.map { "f/" + (Int(exactly: $0).map(String.init) ?? String($0)) } }
    /// "35mm" when that's in the name, as the whole name doesn't fit.
    private func lens(_ r: GlanceRoll) -> String? {
        r.lens.map { name in name.range(of: #"\d+([-–]\d+)? ?mm"#, options: .regularExpression).map { String(name[$0]) } ?? name }
    }
    private var amber: Color { Color(red: 0xFA / 255, green: 0xB6 / 255, blue: 0x17 / 255) }
}

/// For Control Center, the Lock Screen's corners and the Action button.
@available(iOS 18, *)
struct LogShotControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "logShot") {
            ControlWidgetButton(action: LogShotIntent()) { Label("Log a shot", systemImage: "camera.aperture") }
        }
        .displayName("Log a shot")
        .description("Logs the next frame on the camera you used last.")
    }
}
