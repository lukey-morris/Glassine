import Foundation
import GlassineCore

// Where devices that share one log leave their files: iCloud Drive, and the user's own website. When and what is in GlassineCore's Group.swift.

/// Glassine's folder in iCloud Drive.
actor ICloudFolder: SharedFolder {
    private let root: URL
    private let cloud: Bool
    private var trouble: String?

    /// Nil when iCloud Drive is off. Looking for it can take a while the first time.
    static func find() async -> ICloudFolder? {
        #if DEBUG
        // The simulators and the desktop app can share a folder on the Mac, without an Apple Account.
        if let path = ProcessInfo.processInfo.environment["SYNC_DIR"] { return ICloudFolder(root: URL(filePath: path), cloud: false) }
        #endif
        return await Task.detached {
            guard let root = FileManager.default.url(forUbiquityContainerIdentifier: nil)?.appending(path: "Documents") else { return nil }
            // The Mac only gets the folder once there's something in it, and a paired phone can't join before the Mac has.
            try? FileManager.default.createDirectory(at: root.appending(path: "Sync"), withIntermediateDirectories: true)
            return ICloudFolder(root: root, cloud: true)
        }.value
    }
    private init(root: URL, cloud: Bool) { (self.root, self.cloud) = (root, cloud) }

    func list(_ dir: String) throws -> [String: String?] {
        let at = root.appending(path: dir, directoryHint: .isDirectory), files = FileManager.default
        guard files.fileExists(atPath: at.path) else { return [:] }
        var out: [String: String?] = [:], full: String?
        for u in try files.contentsOfDirectory(at: at, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey]) {
            var name = u.lastPathComponent
            // One that iCloud has put away is listed as ".name.icloud".
            let away = name.hasPrefix(".") && name.hasSuffix(".icloud")
            if away { name = String(name.dropFirst().dropLast(7)) } else if name.hasPrefix(".") { continue }
            let v = try? u.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey, .ubiquitousItemDownloadingStatusKey, .ubiquitousItemUploadingErrorKey])
            if let e = v?.ubiquitousItemUploadingError { full = Self.explain(e) }
            if cloud, away || v?.ubiquitousItemDownloadingStatus == .notDownloaded {
                try? files.startDownloadingUbiquitousItem(at: at.appending(path: name))
                out[name] = .some(nil)
            } else { out[name] = "\(v?.contentModificationDate?.timeIntervalSince1970 ?? 0) \(v?.fileSize ?? 0)" }
        }
        if dir == "Sync" || full != nil { trouble = full }
        return out
    }
    func read(_ path: String) throws -> Data {
        var data: Result<Data, Error>?, wrong: NSError?
        NSFileCoordinator().coordinate(readingItemAt: root.appending(path: path), error: &wrong) { u in data = Result { try Data(contentsOf: u) } }
        if let wrong { throw wrong }
        return try data!.get()
    }
    func write(_ data: Data, to path: String) throws {
        let to = root.appending(path: path)
        try FileManager.default.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        var wrong: NSError?, failed: Error?
        NSFileCoordinator().coordinate(writingItemAt: to, options: .forReplacing, error: &wrong) { u in do { try data.write(to: u, options: .atomic) } catch { failed = error } }
        if let e = wrong ?? failed { throw e }
    }
    func remove(_ path: String) throws {
        var wrong: NSError?
        NSFileCoordinator().coordinate(writingItemAt: root.appending(path: path), options: .forDeleting, error: &wrong) { try? FileManager.default.removeItem(at: $0) }
        if let wrong { throw wrong }
    }
    func age(_ path: String) -> TimeInterval {
        let d = try? root.appending(path: path).resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        return d.map { Date.now.timeIntervalSince($0) } ?? 0
    }
    func problem() -> String? { trouble }

    private static func explain(_ e: Error) -> String {
        let e = e as NSError
        let full = (e.domain == NSCocoaErrorDomain && e.code == NSUbiquitousFileNotUploadedDueToQuotaError) || (e.domain == "NSFileProviderErrorDomain" && e.code == -1003)
        return full ? "Your iCloud storage is full, so your other devices don't get what you log here. It's safe on this device. Free up some iCloud storage in Settings, under your name." : "iCloud couldn't send your log yet. (\(e.localizedDescription))"
    }
}

/// Tells when something in the folder changes, and has iCloud bring it here.
@MainActor
final class ICloudWatch {
    private let query = NSMetadataQuery()
    private var seen: [NSObjectProtocol] = []
    init(_ changed: @escaping @MainActor () -> Void) {
        query.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
        query.predicate = NSPredicate(format: "%K LIKE '*.glassine' OR %K LIKE '*.jpg'", NSMetadataItemFSNameKey, NSMetadataItemFSNameKey)
        for n in [Notification.Name.NSMetadataQueryDidUpdate, .NSMetadataQueryDidFinishGathering] {
            seen.append(NotificationCenter.default.addObserver(forName: n, object: query, queue: .main) { _ in MainActor.assumeIsolated { changed() } })
        }
        query.start()
    }
    func stop() { query.stop(); seen.forEach(NotificationCenter.default.removeObserver); seen = [] }
}

/// Boxes on the user's website. Everything in them is sealed first.
struct WebMailbox: Mailbox {
    let site: Website
    init(_ web: GroupState.Web) { site = Website(Relay(url: web.url, key: web.key)) }

    func get(_ file: String, of token: String, seen: String) async throws -> (data: Data, tag: String)? {
        let box = CloudBox(token: token)
        let (status, tag, data) = try await site.send("get", box: box.id, file: file, extra: ["seen": seen])
        guard status == 200 else { return nil }
        guard let plain = try? box.open(data, name: file) else { throw SyncError.message("What another device left on your website can't be read. Update Glassine on every device.") }
        return (plain, tag)
    }
    func put(_ data: Data, as file: String, of token: String) async throws {
        let box = CloudBox(token: token)
        _ = try await site.send("put", box: box.id, file: file, body: box.seal(data, name: file))
    }
    func delete(_ files: [String], of token: String) async throws { _ = try await site.send("delete", box: CloudBox(token: token).id, file: files.joined(separator: ","), body: Data()) }
    func empty(_ token: String) async throws { _ = try await site.send("empty", box: CloudBox(token: token).id, file: "", body: Data()) }
    func room() async -> Int { await site.room }
}
