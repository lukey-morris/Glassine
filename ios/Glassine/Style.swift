import AVFoundation
import GlassineCore
import SwiftUI

extension Color {
    /// For fills. Color.accentColor would follow the app's tint, which is black or white.
    static let amber = Color("AccentColor")
    /// For a thin line, which amber is too pale for on white.
    static let amberLine = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(named: "AccentColor")! : UIColor(red: 0xE5 / 255, green: 0xA8 / 255, blue: 0x23 / 255, alpha: 1) })
}

/// The main action: near-black on light, near-white on dark.
struct InkButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.headline).frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(Color(.systemBackground)).background(Color(.label), in: .capsule)
            .opacity(enabled ? (c.isPressed ? 0.8 : 1) : 0.4)
            .scaleEffect(c.isPressed ? 0.98 : 1)
    }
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
