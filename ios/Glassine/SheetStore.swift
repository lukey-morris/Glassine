import GlassineCore
import SwiftUI
import UIKit

/// Contact sheets on this iPad: the computer's list, the sheets that were opened, and smaller copies of their scans.
@MainActor @Observable
final class SheetStore {
    private(set) var book = SheetBook()
    private(set) var loading: Set<Int> = []
    /// Pictures arriving for a sheet: how many of how many.
    private(set) var arriving: [Int: (done: Int, of: Int)] = [:]
    private(set) var problem: String?

    /// Each computer has a folder of its own, so its ids can't be mixed up with another's.
    @ObservationIgnored private var folder: URL?
    @ObservationIgnored private var connect: () -> SyncClient? = { nil }
    @ObservationIgnored private var changed: () -> Void = {}
    @ObservationIgnored private var edits = 0
    @ObservationIgnored private var soon: Task<Void, Never>?
    @ObservationIgnored private let pictures: NSCache<NSString, UIImage> = { let c = NSCache<NSString, UIImage>(); c.totalCostLimit = 300_000_000; return c }()

    /// Opens what's kept from this computer. Nothing is deleted when it's forgotten, in case it's paired again.
    func use(_ computer: Computer?, in place: URL, connect: @escaping () -> SyncClient?, changed: @escaping () -> Void) {
        soon?.cancel()
        self.connect = connect
        self.changed = changed
        problem = nil
        book = SheetBook()
        folder = computer.map { place.appending(path: "sheets").appending(path: String($0.fingerprint.prefix(16)), directoryHint: .isDirectory) }
        guard let folder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: bookFile(folder)) {
            if let b = try? JSONDecoder().decode(SheetBook.self, from: data) { book = b } else {
                // Never overwrite marks that can't be read.
                try? FileManager.default.moveItem(at: bookFile(folder), to: folder.appending(path: "book-unreadable-\(Int(Date.now.timeIntervalSince1970)).json"))
            }
        }
    }

    private func bookFile(_ f: URL) -> URL { f.appending(path: "book.json") }
    private func sheetFile(_ f: URL, _ id: Int) -> URL { f.appending(path: "roll-\(id).json") }
    private func pictureFolder(_ f: URL, _ id: Int) -> URL {
        var u = f.appending(path: "pictures-\(id)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        // The computer can send them again, so they don't need a place in the iPad's backup.
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? u.setResourceValues(v)
        return u
    }

    private func save(sheet id: Int? = nil) {
        guard let folder else { return }
        do {
            try JSONEncoder().encode(book).write(to: bookFile(folder), options: .atomic)
            if let id, let s = book.sheets[id] { try JSONEncoder().encode(s).write(to: sheetFile(folder, id), options: .atomic) }
            problem = nil
        } catch { problem = "Your iPad couldn't save the last change. Free up some storage. (\(error.localizedDescription))" }
    }

    // MARK: Changes

    var unsent: Int { book.waiting.count }

    func mark(_ roll: Int, _ frame: Int, _ marks: [Mark]) { book.mark(roll, frame: frame, marks, at: .now); keep(roll) }
    func rate(_ roll: Int, _ frame: Int, stars: Int) { book.rate(roll, frame: frame, stars: stars); keep(roll) }
    func flag(_ roll: Int, _ frame: Int, _ flag: Int) { book.flag(roll, frame: frame, flag); keep(roll) }
    func retry() { book.retry(); save(); changed() }
    func discardRefused() {
        let rolls = Set(book.refused.map(\.rollId))
        book.discardRefused()
        save()
        // What was refused is still drawn on the saved sheet, so ask for the computer's.
        for id in rolls { Task { await open(id) } }
    }

    private func keep(_ roll: Int) {
        edits += 1
        save(sheet: roll)
        // A moment after the last stroke, not after each one.
        soon?.cancel()
        soon = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { self?.changed() }
        }
    }

    // MARK: Syncing

    /// Sends what's waiting, then asks for the list again. Called by Store once the computer has answered.
    func sync(_ client: SyncClient) async throws {
        while case let out = book.outgoing(), !out.isEmpty {
            let results = try await client.push(SheetBook.message(out))
            guard Set(results.compactMap(\.id)).isSuperset(of: out.map(\.id)) else { throw SyncError.message("Your computer sent an answer Glassine doesn't understand. Update both apps.") }
            book.received(results)
            edits += 1
            save()
        }
        let gone = book.take(try await client.sheets())
        save()
        if let folder { for id in gone { for u in [sheetFile(folder, id), pictureFolder(folder, id)] { try? FileManager.default.removeItem(at: u) } } }
    }

    /// Shows this iPad's copy straight away, then the computer's when it answers.
    func open(_ id: Int) async {
        guard let folder else { return }
        if book.sheets[id] == nil, let data = try? Data(contentsOf: sheetFile(folder, id)), let s = try? JSONDecoder().decode(Sheet.self, from: data) { book.take(s) }
        guard !loading.contains(id), let client = connect() else { return }
        loading.insert(id)
        defer { loading.remove(id) }
        do {
            var fresh: Sheet, seen: Int
            // Marks sent while the answer was on its way aren't in it, so ask again.
            repeat { seen = edits; fresh = try await client.sheet(id) } while seen != edits
            guard folder == self.folder else { return } // another computer was paired meanwhile
            book.take(fresh)
            save(sheet: id)
            await collect(fresh, client, folder)
        } catch {
            if book.sheets[id] == nil { problem = Store.explain(error) }
        }
    }

    // MARK: Pictures

    private func file(_ f: SheetFrame, large: Bool, roll: Int, _ folder: URL) -> URL? {
        f.version.map { pictureFolder(folder, roll).appending(path: "\(f.scanId)-\($0)\(large ? "-large" : "").jpg") }
    }

    /// All of a sheet's pictures, so it can be looked at away from home.
    private func collect(_ sheet: Sheet, _ client: SyncClient, _ folder: URL) async {
        let id = sheet.roll.id
        let wanted = sheet.frames.compactMap { f in file(f, large: false, roll: id, folder).map { (f, $0) } }
        // Pictures of scans that have changed or gone.
        let names = Set(sheet.frames.flatMap { f in [false, true].compactMap { file(f, large: $0, roll: id, folder)?.lastPathComponent } })
        for old in (try? FileManager.default.contentsOfDirectory(at: pictureFolder(folder, id), includingPropertiesForKeys: nil)) ?? [] where !names.contains(old.lastPathComponent) { try? FileManager.default.removeItem(at: old) }
        let missing = wanted.filter { !FileManager.default.fileExists(atPath: $0.1.path) }
        guard !missing.isEmpty else { return }
        arriving[id] = (0, missing.count)
        defer { arriving[id] = nil }
        await withTaskGroup(of: Void.self) { group in
            for (i, (frame, url)) in missing.enumerated() {
                if i >= 4 { await group.next() }
                group.addTask {
                    if let data = try? await client.scan(frame.scanId, large: false) { try? data.write(to: url, options: .atomic) }
                    await MainActor.run { if let a = self.arriving[id] { self.arriving[id] = (a.done + 1, a.of) } }
                }
            }
        }
    }

    /// The picture as it is on this iPad now. Reading `arriving` in a view keeps it up to date.
    func picture(_ f: SheetFrame, roll: Int, large: Bool = false) -> UIImage? {
        guard let folder, let url = file(f, large: large, roll: roll, folder) else { return nil }
        let key = url.path as NSString
        if let p = pictures.object(forKey: key) { return p }
        guard let p = UIImage(contentsOfFile: url.path)?.preparingForDisplay() else { return large ? picture(f, roll: roll) : nil }
        pictures.setObject(p, forKey: key, cost: Int(p.size.width * p.size.height * 4))
        return p
    }

    /// The pictures that are here, for sharing the sheet.
    func files(_ sheet: Sheet) -> [Int: URL] {
        guard let folder else { return [:] }
        return Dictionary(uniqueKeysWithValues: sheet.frames.compactMap { f in file(f, large: false, roll: sheet.roll.id, folder).map { (f.id, $0) } })
    }

    /// The larger copy of one frame, for when it's opened. False if the smaller one has to do.
    func enlarge(_ f: SheetFrame, roll: Int) async -> Bool {
        guard let folder, let url = file(f, large: true, roll: roll, folder) else { return false }
        if FileManager.default.fileExists(atPath: url.path) { return true }
        guard let client = connect(), let data = try? await client.scan(f.scanId, large: true) else { return false }
        return (try? data.write(to: url, options: .atomic)) != nil
    }
}
