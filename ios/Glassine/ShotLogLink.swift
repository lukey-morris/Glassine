import CoreTransferable
import GlassineCore
import SwiftUI

/// Shares rolls as a spreadsheet. The file is only made once somewhere to send it is chosen.
struct ShotLogLink: View {
    @Environment(Store.self) private var store
    let title: String
    /// Nil for every roll.
    var roll: Roll?

    var body: some View {
        let lib = store.library
        let name = ["Glassine", roll.map { $0.code ?? $0.film } ?? "shot log", today()].joined(separator: " ").replacingOccurrences(of: "/", with: "-")
        ShareLink(item: ShotLogFile(name: name + ".csv", rolls: roll.map { [$0] } ?? ShotLog.rolls(in: lib), library: lib), preview: SharePreview(name, icon: Image(systemName: "tablecells"))) { Label(title, systemImage: "square.and.arrow.up") }
    }
}

private struct ShotLogFile: Transferable {
    let name: String, rolls: [Roll], library: Library
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { f in
            let url = URL.temporaryDirectory.appending(path: f.name)
            try Data(ShotLog.csv(f.rolls, in: f.library).utf8).write(to: url, options: .atomic)
            return SentTransferredFile(url)
        }
    }
}
