import AVFoundation
import GlassineCore
import SwiftUI

extension Color {
    /// For fills. Color.accentColor would follow the app's tint, which is black or white.
    static let amber = Color("AccentColor")
}

/// The titles and tabs, which only UIKit can give another font.
@MainActor func useAppFont() {
    let font = { (name: String, size: CGFloat, style: UIFont.TextStyle) in UIFontMetrics(forTextStyle: style).scaledFont(for: UIFont(name: name, size: size) ?? .systemFont(ofSize: size)) }
    UINavigationBar.appearance().largeTitleTextAttributes = [.font: font("Barlow-Regular", 36, .largeTitle)]
    UINavigationBar.appearance().titleTextAttributes = [.font: font("Barlow-SemiBold", 18, .headline)]
    UITabBarItem.appearance().setTitleTextAttributes([.font: UIFont(name: "Barlow-Medium", size: 12) ?? .systemFont(ofSize: 11)], for: .normal)
}

/// How a pressed button looks. The same in the desktop and Android apps.
private struct Press: ViewModifier {
    let down: Bool, faded: Double
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var still
    func body(content: Content) -> some View {
        content.animation(.easeOut(duration: down ? 0.1 : 0.2)) { $0.opacity(enabled && down ? faded : 1).scaleEffect(down && !still ? 0.96 : 1) }
    }
}
/// For a button that draws itself. Rows of a list keep `.plain`, so they only fade.
struct PressButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View { c.label.opacity(enabled ? 1 : 0.4).modifier(Press(down: c.isPressed, faded: 0.7)) }
}

/// The main action, when it's one that has to be easy to hit.
struct BigButton: ButtonStyle {
    var height: CGFloat = 56
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.app(.title3, .semibold)).lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: height)
            .foregroundStyle(.primary).background(Color.softAmber, in: .rect(cornerRadius: 18)).contentShape(.rect)
            .opacity(enabled ? 1 : 0.4)
            .modifier(Press(down: c.isPressed, faded: 0.7))
    }
}

/// Every other action: a word on a line. The line is amber for the main one on a screen.
struct WordButton: ButtonStyle {
    var main = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View { Word(main: main) { c.label.foregroundStyle(c.role == .destructive ? AnyShapeStyle(Color.deleteInk) : AnyShapeStyle(.primary)) }.opacity(enabled ? 1 : 0.4).modifier(Press(down: c.isPressed, faded: 0.5)) }
}
struct Word<Label: View>: View {
    var main = false
    @ViewBuilder let label: Label
    @Environment(\.dynamicTypeSize) private var type
    var body: some View {
        label.font(.app(.body, .medium)).lineLimit(type.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.7).multilineTextAlignment(.leading).foregroundStyle(.primary)
            .padding(.vertical, 5)
            .overlay(alignment: .bottom) { Rectangle().fill(main ? AnyShapeStyle(Color.amberLine) : AnyShapeStyle(.primary.opacity(0.42))).frame(height: main ? 2.5 : 1.5) }
            .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
    }
}

/// Buttons beside each other, or below each other where the text is too large for that.
struct Actions<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View { ViewThatFits(in: .horizontal) { HStack(spacing: 20) { content }; VStack(alignment: .leading, spacing: 4) { content } } }
}

/// The corners of a viewfinder.
struct Corners: Shape {
    var length: CGFloat = 26
    func path(in r: CGRect) -> Path {
        var p = Path()
        for (x, y, dx, dy) in [(r.minX, r.minY, 1.0, 1.0), (r.maxX, r.minY, -1, 1), (r.maxX, r.maxY, -1, -1), (r.minX, r.maxY, 1, -1)] {
            p.move(to: CGPoint(x: x + dx * length, y: y))
            p.addLine(to: CGPoint(x: x, y: y))
            p.addLine(to: CGPoint(x: x, y: y + dy * length))
        }
        return p
    }
}

/// For film, never for forms. It's lit in the dark too, so what's on it is always drawn as in light mode.
private struct LightTable: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    func body(content: Content) -> some View {
        let glow: [UInt32] = scheme == .dark ? [0xDFE6E8, 0xCBD5D9, 0xA9B6BC] : [0xFFFFFF, 0xF2F8FA, 0xE2EBEF]
        content.frame(maxWidth: .infinity, alignment: .leading).environment(\.colorScheme, .light).tint(.black)
            .background {
                RoundedRectangle(cornerRadius: 14)
                    .fill(EllipticalGradient(stops: [.init(color: Color(hex: glow[0]), location: 0.4), .init(color: Color(hex: glow[1]), location: 0.76), .init(color: Color(hex: glow[2]), location: 1)], center: UnitPoint(x: 0.5, y: 0.4), endRadiusFraction: 0.9))
                    .overlay { RoundedRectangle(cornerRadius: 14).stroke(Color(hex: scheme == .dark ? 0xA9B6BC : 0xD5DEE2), lineWidth: 1) }
            }
    }
}
extension View {
    func lightTable() -> some View { modifier(LightTable()) }
    /// A list as lines on the page, with no cards.
    func paperList() -> some View { listStyle(.plain).scrollContentBackground(.hidden).background(Color.paper) }
    /// A form keeps its cards.
    func paperForm() -> some View { scrollContentBackground(.hidden).background(Color.paper) }
    /// For the rows of a paperList.
    func paperRow(_ fill: Color = .clear) -> some View { listRowBackground(fill).listRowSeparatorTint(Color.hairline).listRowInsets(EdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20)) }
}

/// A heading above some rows of a paperList.
struct Heading: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.app(.title2)).foregroundStyle(.primary).textCase(nil).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 12) }
}

struct ScannerSheet: View {
    let title: String
    let types: [AVMetadataObject.ObjectType]
    let found: (String) -> Bool
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            CodeScanner(types: types, found: found).ignoresSafeArea(edges: .bottom)
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}

/// Room for a list with something beside it: an iPad, unless its window is narrow. Set by MainView, because
/// a column of its own reports itself as narrow.
private struct IsWide: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues { var isWide: Bool { get { self[IsWide.self] } set { self[IsWide.self] = newValue } } }

/// What to call this device.
let device = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"

func apertureText(_ a: Double?) -> String? { a.map { "f/" + $0.formatted(.number.precision(.fractionLength(0...1)).grouping(.never).locale(Locale(identifier: "en_US_POSIX"))) } }
let formatNames = ["35mm": "35mm", "120": "120", "sheet": "Sheet", "half_frame": "Half frame"]
func counted(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }

/// Days are kept as yyyy-MM-dd.
func dayString(_ d: Date) -> String { String(LocalTime.string(d).prefix(10)) }
func today() -> String { dayString(.now) }
func dayDate(_ s: String?) -> Date? { s.flatMap { LocalTime.date($0.prefix(10) + "T12:00:00") } }
func dayText(_ s: String, _ style: Date.FormatStyle) -> String { dayDate(s)?.formatted(style) ?? s }
func money(_ cents: Int) -> String { (Double(cents) / 100).formatted(.currency(code: Locale.current.currency?.identifier ?? "AUD")) }
