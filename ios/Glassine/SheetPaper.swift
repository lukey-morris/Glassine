import CoreTransferable
import GlassineCore
import UIKit

/// A contact sheet on white paper, four across like the computer's.
struct SheetPaper: Sendable {
    let sheet: Sheet
    /// Frame → its picture's file.
    let pictures: [Int: URL]
    let marks: Bool

    var name: String { ["Glassine", sheet.roll.code ?? sheet.roll.film, "contact sheet"].joined(separator: " ").replacingOccurrences(of: "/", with: "-") }

    private static let page = CGSize(width: 595, height: 842), margin: CGFloat = 28, gap: CGFloat = 7, columns = 4
    private static var cell: CGSize { let w = (page.width - 2 * margin - gap * CGFloat(columns - 1)) / CGFloat(columns); return CGSize(width: w, height: w * 2 / 3) }
    private static let caption: CGFloat = 24, head: CGFloat = 52
    private static var row: CGFloat { cell.height + caption + gap }

    func pdf() -> Data {
        UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: Self.page)).pdfData { c in
            let first = rows(in: Self.page.height - 2 * Self.margin - Self.head), rest = max(1, rows(in: Self.page.height - 2 * Self.margin))
            var left = sheet.frames[...]
            var top = Self.margin + Self.head, fits = max(1, first)
            repeat {
                c.beginPage()
                if top > Self.margin { header() }
                draw(left.prefix(fits * Self.columns), top: top, c.cgContext)
                left = left.dropFirst(fits * Self.columns)
                (top, fits) = (Self.margin, rest)
            } while !left.isEmpty
        }
    }

    func jpeg() -> Data {
        let rows = CGFloat((sheet.frames.count + Self.columns - 1) / Self.columns)
        let size = CGSize(width: Self.page.width, height: 2 * Self.margin + Self.head + rows * Self.row)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.88) { c in
            UIColor.white.setFill()
            c.fill(CGRect(origin: .zero, size: size))
            header()
            draw(sheet.frames[...], top: Self.margin + Self.head, c.cgContext)
        }
    }

    private func rows(in height: CGFloat) -> Int { Int((height + Self.gap) / Self.row) }

    private func write(_ s: String, _ at: CGRect, _ size: CGFloat, _ weight: UIFont.Weight = .regular, _ ink: UIColor = .black) {
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byTruncatingTail
        (s as NSString).draw(with: at, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: [.font: UIFont.systemFont(ofSize: size, weight: weight), .foregroundColor: ink, .paragraphStyle: style], context: nil)
    }

    private func header() {
        let r = sheet.roll, w = Self.page.width - 2 * Self.margin
        write([r.code, r.film].compactMap { $0 }.joined(separator: "  "), CGRect(x: Self.margin, y: Self.margin, width: w, height: 22), 16, .bold)
        let facts = ["ISO \(r.shotIso ?? r.boxIso)", formatNames[r.format] ?? r.format, r.camera, r.scannedOn.map { "scanned \(dayText($0, .dateTime.day().month(.abbreviated).year()))" }, counted(r.frames, "frame")]
        write(facts.compactMap { $0 }.joined(separator: " · "), CGRect(x: Self.margin, y: Self.margin + 23, width: w, height: 14), 9, .regular, .darkGray)
    }

    private func draw(_ frames: ArraySlice<SheetFrame>, top: CGFloat, _ c: CGContext) {
        let size = Self.cell
        var later: [(SheetFrame, Fitted)] = []
        for (i, f) in frames.enumerated() {
            let box = CGRect(x: Self.margin + CGFloat(i % Self.columns) * (size.width + Self.gap), y: top + CGFloat(i / Self.columns) * Self.row, width: size.width, height: size.height)
            c.setFillColor(UIColor(white: 0.94, alpha: 1).cgColor)
            c.fill(box)
            if let p = pictures[f.id].flatMap({ UIImage(contentsOfFile: $0.path) }), p.size.height > 0 {
                let at = Fitted(ratio: p.size.width / p.size.height, x: box.minX, y: box.minY, width: box.width, height: box.height)
                p.draw(in: CGRect(x: at.x, y: at.y, width: at.width, height: at.height))
                later.append((f, at))
            }
            let stars = String(repeating: "★", count: f.rating ?? 0)
            write(["\(f.number)", f.flag == 1 ? "⚑" : nil, stars.isEmpty ? nil : stars].compactMap { $0 }.joined(separator: " "), CGRect(x: box.minX, y: box.maxY + 2, width: box.width, height: 10), 7, .bold)
            write([apertureText(f.aperture), f.shutter, f.lens].compactMap { $0 }.joined(separator: " · "), CGRect(x: box.minX, y: box.maxY + 11, width: box.width, height: 10), 6.5, .regular, .darkGray)
        }
        // After every picture, as a mark can run over the next frame.
        if marks { for (f, at) in later { for m in f.marks { m.draw(in: c, at: at, paper: true) } } }
    }
}

private func file(_ name: String, _ data: Data) throws -> SentTransferredFile {
    let url = URL.temporaryDirectory.appending(path: name)
    try data.write(to: url, options: .atomic)
    return SentTransferredFile(url)
}
struct SheetPDF: Transferable {
    let paper: SheetPaper
    static var transferRepresentation: some TransferRepresentation { FileRepresentation(exportedContentType: .pdf) { try file($0.paper.name + ".pdf", $0.paper.pdf()) } }
}
struct SheetPicture: Transferable {
    let paper: SheetPaper
    static var transferRepresentation: some TransferRepresentation { FileRepresentation(exportedContentType: .jpeg) { try file($0.paper.name + ".jpg", $0.paper.jpeg()) } }
}
