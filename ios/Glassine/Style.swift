import AVFoundation
import SwiftUI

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

func apertureText(_ a: Double?) -> String? { a.map { "f/" + $0.formatted(.number.precision(.fractionLength(0...1)).grouping(.never).locale(Locale(identifier: "en_US_POSIX"))) } }
let formatNames = ["35mm": "35mm", "120": "120", "sheet": "Sheet", "half_frame": "Half frame"]
func counted(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }
