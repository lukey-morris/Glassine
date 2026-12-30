import GlassineCore
import SwiftUI
import UIKit
import WidgetKit

/// The app's state: the notebook, saved after every change, and the connection to the computer.
@MainActor @Observable
final class Store {
    enum SyncState: Equatable { case idle, syncing, offline, left, busy, failed(String) }

    private(set) var notebook = Notebook() { didSet { if notebook != oldValue { library = notebook.library; save(); showOnWidgets() } } }
    private(set) var library = Library()
    private(set) var computer: Computer?
    private(set) var sync = SyncState.idle
    private(set) var saveError: String?
    /// Used without a computer, chosen on the welcome screen.
    private(set) var alone = UserDefaults.standard.bool(forKey: "alone") { didSet { UserDefaults.standard.set(alone, forKey: "alone") } }
    var pairingError: String?
    let location = LocationFinder()
    let sheets = SheetStore()
    /// The roll open on the Cameras tab, if any.
    var path: [Int] = []
    /// The contact sheet that's open.
    var sheet: Int?
    /// Goes up each time another tab opens a contact sheet.
    private(set) var showedSheet = 0
    /// Whether a contact sheet is on screen, rather than their list.
    var sheetOpen = false
    func show(sheet id: Int) { sheet = id; showedSheet += 1 }
    /// Goes up each time a widget opens a roll.
    private(set) var opened = 0

    @ObservationIgnored private var token: String?
    @ObservationIgnored private var cloud: CloudClient?
    @ObservationIgnored private var waits = 0
    @ObservationIgnored private var again = false
    @ObservationIgnored private var timer: Task<Void, Never>?
    /// Quick shots taken before the first GPS fix.
    @ObservationIgnored private var needPlace: [(clientId: String, rollId: Int, at: Date)] = []

    private static let folder: URL = {
        let u = URL.applicationSupportDirectory.appending(path: "Glassine", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: u.appending(path: "photos"), withIntermediateDirectories: true)
        return u
    }()
    private static let notebookFile = folder.appending(path: "notebook.json")
    private static let computerFile = folder.appending(path: "computer.json")
    static func photoURL(_ file: String) -> URL { folder.appending(path: "photos").appending(path: file) }

    init() {
        if let data = try? Data(contentsOf: Self.notebookFile) {
            if let n = try? JSONDecoder().decode(Notebook.self, from: data) { notebook = n } else {
                // Never overwrite shots we can't read: set the file aside.
                try? FileManager.default.moveItem(at: Self.notebookFile, to: Self.folder.appending(path: "notebook-unreadable-\(Int(Date.now.timeIntervalSince1970)).json"))
            }
        }
        #if DEBUG
        if ProcessInfo.processInfo.environment["DEMO"] == "1", notebook == Notebook() { notebook = Demo.notebook(); alone = true }
        #endif
        library = notebook.library
        token = Keychain.token
        if token != nil, let data = try? Data(contentsOf: Self.computerFile) { computer = try? JSONDecoder().decode(Computer.self, from: data) }
        if let computer, notebook.home == nil { notebook.paired(with: computer.fingerprint) } // paired by an earlier version
        openSheets()
        location.onFix = { [weak self] in self?.placeFound() }
        NotificationCenter.default.addObserver(forName: .shotLogged, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.takeIn() } }
        showOnWidgets()
        takeIn()
    }

    // MARK: Widgets and Siri

    private func showOnWidgets() { if Shelf.shared?.save(library.glance) == true { WidgetCenter.shared.reloadAllTimelines() } }

    /// Shots logged outside the app. Each stays on the shelf until it's saved here.
    func takeIn() {
        guard let shelf = Shelf.shared else { return }
        let shots = shelf.waiting
        guard !shots.isEmpty else { return }
        var n = notebook
        let taken = shots.filter { n.take($0) }
        notebook = n
        guard saveError == nil else { return }
        taken.forEach(shelf.remove)
        WidgetCenter.shared.reloadAllTimelines()
        syncSoon()
    }

    /// Contact sheets are an iPad feature, and come from the computer.
    static let hasSheets = UIDevice.current.userInterfaceIdiom == .pad
    private func openSheets() {
        guard Self.hasSheets else { return }
        sheet = nil
        sheets.use(computer, in: Self.folder, connect: { [weak self] in
            guard let self, let computer, let token else { return nil }
            return SyncClient(computer: computer, token: token)
        }, changed: { [weak self] in self?.syncSoon() })
    }
    /// Changes and photos the computer doesn't have yet.
    var unsent: Int { notebook.unsent + sheets.unsent }

    private func save() {
        do {
            try JSONEncoder().encode(notebook).write(to: Self.notebookFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            saveError = nil
        } catch { saveError = "Your \(device) couldn't save the last change. Free up some storage. (\(error.localizedDescription))" }
    }
    private func removeFiles(_ files: [String]) { for f in files { try? FileManager.default.removeItem(at: Self.photoURL(f)) } }

    // MARK: Without a computer

    func startAlone() { notebook.start(); alone = true }

    /// Whether this phone looks after the whole library. Paired, it's a companion: gear, new films and scanning are the computer's.
    var canAdd: Bool { computer == nil }

    @discardableResult
    func addCamera(_ name: String, format: String, lensId: Int?, serial: String, backs: Bool) -> Int { defer { syncSoon() }; return notebook.addCamera(name, format: format, lensId: lensId, serial: serial, backs: backs) }
    @discardableResult
    func addLens(_ name: String, maxAperture: Double?, serial: String) -> Int { defer { syncSoon() }; return notebook.addLens(name, maxAperture: maxAperture, serial: serial) }
    func film(_ f: Film) -> Int { defer { syncSoon() }; return notebook.film(f) }
    func change(_ kind: Notebook.Gear, _ id: Int, _ fields: [String: Value]) { notebook.change(kind, id, fields); syncSoon() }
    /// A finished roll that only this phone has.
    func delete(_ roll: Roll) { removeFiles(notebook.delete(roll)); syncSoon() }

    // MARK: Pairing

    func open(_ url: URL) {
        if url.host() == "roll" {
            if let id = Int(url.lastPathComponent), let roll = roll(id), roll.status == "loaded" { path = [roll.id]; opened += 1 }
            return
        }
        Task { await pair(url.absoluteString) }
    }

    @discardableResult
    func pair(_ text: String) async -> Bool {
        guard let link = PairingLink(text) else { pairingError = "That isn't a Glassine pairing code. On your computer, open Settings and choose Pair an iPhone or iPad."; return false }
        do {
            let made = try await SyncClient(computer: link.computer, token: nil).pair(code: link.code, name: UIDevice.current.name)
            var c = link.computer
            c.name = made.computer
            try JSONEncoder().encode(c).write(to: Self.computerFile, options: .atomic)
            Keychain.token = made.token
            token = made.token
            cloud = nil
            notebook.paired(with: c.fingerprint)
            computer = c
            alone = false
            openSheets()
            syncSoon()
            return true
        } catch { pairingError = Self.explain(error); return false }
    }

    /// Forget the computer and go back to the welcome screen. Everything here stays, for either choice there.
    func unpair() {
        if let computer { notebook.unpaired(from: computer.fingerprint) }
        Keychain.token = nil
        token = nil
        computer = nil
        cloud = nil
        openSheets()
        try? FileManager.default.removeItem(at: Self.computerFile)
        sync = .idle
    }

    // MARK: Syncing

    /// Sync now, or once more after the sync that's running.
    func syncSoon() {
        guard computer != nil else { return }
        if sync == .syncing { again = true; return }
        timer?.cancel()
        sync = .syncing
        Task { await runSync() }
    }

    private func runSync() async {
        guard let computer, let token else { sync = .idle; return }
        let client = SyncClient(computer: computer, token: token)
        do {
            if notebook.synced.relay != nil { try await client.find() }
            repeat {
                again = false
                while case let out = notebook.outgoing(), !out.isEmpty {
                    let results = try await client.push(out)
                    // Without an answer for each change, this loop would never end.
                    guard Set(results.compactMap(\.id)).isSuperset(of: out.map(\.id)) else { throw SyncError.message("Your computer sent an answer Glassine doesn't understand. Update both apps.") }
                    notebook.received(results)
                }
                for id in notebook.waitingPhotos {
                    guard let file = notebook.photos[id]?.file else { continue }
                    guard let data = try? Data(contentsOf: Self.photoURL(file)) else { notebook.refusedPhoto(id, "The photo is missing from this \(device)"); continue }
                    do { try await client.upload(data, for: id); notebook.uploaded(id, file: file) }
                    catch SyncError.refused(let why) { notebook.refusedPhoto(id, why) }
                }
                let fresh = try await client.state()
                guard notebook.canTake(fresh) else { throw SyncError.message("Update Glassine on your computer to bring across what you've added on this \(device). It's safe here until then.") }
                removeFiles(notebook.refresh(fresh, at: .now))
                if Self.hasSheets, fresh.sheets != nil { try await sheets.sync(client) }
            } while again || !notebook.outgoing().isEmpty
            sync = .idle
        } catch let e as URLError where Self.unreachable.contains(e.code) {
            await syncByCloud(token)
        } catch { sync = .failed(Self.explain(error)) }
        if unsent > 0 {
            // Web hosts block whoever asks too often, so slow down while waiting for the computer to collect.
            waits = sync == .left || sync == .busy ? min(waits + 1, 4) : 0
            let pause = waits == 0 ? 30 : min(30 * pow(2, Double(waits)), 300)
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(pause))
                if !Task.isCancelled { self?.syncSoon() }
            }
        }
    }

    /// The computer isn't here. If the user turned cloud sync on, leave changes on their website and collect what's there.
    private func syncByCloud(_ token: String) async {
        guard let relay = notebook.synced.relay else { cloud = nil; sync = .offline; return }
        if cloud?.relay != relay { cloud = CloudClient(relay: relay, token: token) }
        guard let cloud else { return }
        do {
            if let answer = try await cloud.collect() { removeFiles(notebook.read(answer)) }
            guard notebook.synced.relay != nil else { sync = .offline; return } // it was turned off
            for id in notebook.waitingPhotos where !FileManager.default.fileExists(atPath: Self.photoURL(notebook.photos[id]!.file).path) { notebook.refusedPhoto(id, "The photo is missing from this \(device)") }
            repeat {
                again = false
                try await cloud.leave(notebook.letter()) { try? Data(contentsOf: Self.photoURL($0)) }
            } while again
            sync = notebook.unsent > 0 ? .left : .idle
        } catch SyncError.busy { sync = .busy } catch let e as URLError where Self.unreachable.contains(e.code) {
            sync = .offline
        } catch { sync = .failed(Self.explain(error)) }
    }

    private static let unreachable: Set<URLError.Code> = [.timedOut, .cannotFindHost, .cannotConnectToHost, .notConnectedToInternet, .networkConnectionLost, .dnsLookupFailed]
    static func explain(_ error: Error) -> String {
        if let e = error as? URLError, unreachable.contains(e.code) {
            return "Your computer didn't answer. Check that Glassine is open there and both are on the same Wi-Fi. If \(device) asked about finding devices on your local network, it needs to be allowed in Settings, Privacy & Security, Local Network."
        }
        return (error as? SyncError)?.errorDescription ?? error.localizedDescription
    }

    func retryRefused() { notebook.retry(); syncSoon() }
    func discardRefused() { removeFiles(notebook.discardRefused()) }

    // MARK: Logging

    func roll(_ id: Int) -> Roll? { library.roll(notebook.current(id)) }

    @discardableResult
    func quickShot(_ rollId: Int, set: [String: Value]) -> Frame? {
        let places = Setting.savesLocation
        let fix = places ? location.recent : nil
        let f = notebook.quickShot(rollId: rollId, set: set, at: .now, lat: fix?.lat, lng: fix?.lng)
        if let f, places, fix == nil { needPlace.append((f.clientId, rollId, .now)) }
        syncSoon()
        return f
    }

    /// What's on the camera, unless something else was chosen for the next shot.
    func extrasOn(_ roll: Roll, next: [String: Value]) -> String? { next["filter"].map(\.string) ?? notebook.extrasOn(roll, in: library) }
    @discardableResult
    func add(_ e: Extra) -> Bool { notebook.add(e) }
    func change(_ e: Extra) { notebook.change(e) }
    func remove(_ e: Extra) { notebook.remove(e) }
    /// Takes a shot back. What was only on for that shot goes back on.
    func undo(_ f: Frame, in roll: Roll, next: inout [String: Value]) {
        delete(f, in: roll)
        guard next["filter"] == nil, let now = self.roll(roll.id), f.filter != extrasOn(now, next: [:]) else { return }
        next["filter"] = Value(f.filter)
    }
    /// The start of another exposure on a frame. The filter that stays on is still there.
    func another(on f: Frame) -> ExtraExposure {
        var e = ExtraExposure(lensId: f.lensId, aperture: f.aperture, shutter: f.shutter)
        e.filter = Extras.staying(f.filter, list: notebook.extras)
        return e
    }

    private func placeFound() {
        guard Setting.savesLocation else { needPlace = []; return }
        guard let fix = location.recent else { return }
        let waiting = needPlace
        needPlace = []
        for w in waiting where Date.now.timeIntervalSince(w.at) < 120 {
            if let roll = roll(w.rollId), let f = roll.shots.first(where: { $0.clientId == w.clientId }), f.lat == nil {
                notebook.edit(f, in: roll, ["lat": .double(fix.lat), "lng": .double(fix.lng)])
            }
        }
        if !waiting.isEmpty { syncSoon() }
    }

    func edit(_ f: Frame, in roll: Roll, _ fields: [String: Value]) {
        if fields["lat"] != nil { needPlace.removeAll { $0.clientId == f.clientId } } // or a late fix would undo it
        notebook.edit(f, in: roll, fields)
        syncSoon()
    }
    func delete(_ f: Frame, in roll: Roll) {
        needPlace.removeAll { $0.clientId == f.clientId }
        if let file = notebook.delete(f, in: roll) { removeFiles([file]) }
        syncSoon()
    }
    func save(_ e: ExtraExposure, of f: Frame, in roll: Roll, at date: Date? = nil) { notebook.save(e, of: f, in: roll, at: date); syncSoon() }
    func delete(_ e: ExtraExposure, of f: Frame, in roll: Roll) { notebook.delete(e, of: f, in: roll); syncSoon() }
    func load(_ roll: Roll, into camera: Camera, iso: Int, at date: Date) { notebook.load(roll, into: camera, iso: iso, at: date); syncSoon() }
    func finish(_ roll: Roll) { notebook.finish(roll, at: .now); syncSoon() }

    func purchase(_ box: Barcode?, stockId: Int, format: String, exposures: Int?, boxes: Int, pack: Int, expires: Date?, storage: String?, cents: Int?) {
        notebook.purchase(box, stockId: stockId, format: format, exposures: exposures, boxes: boxes, pack: pack,
                          expires: expires.map(dayString), storage: storage, cents: cents, own: canAdd, at: .now)
        syncSoon()
    }
    func restock(_ rolls: [Roll], storage: String?, expires: String?) { notebook.restock(rolls, storage: storage, expires: expires); syncSoon() }
    func remove(_ rolls: [Roll]) { notebook.remove(rolls); syncSoon() }
    func unload(_ roll: Roll, unused: Bool, storage: String?) { notebook.unload(roll, unused: unused, storage: storage); syncSoon() }
    func reload(_ roll: Roll, into camera: Camera) { notebook.reload(roll, into: camera, at: .now); syncSoon() }
    func setSerial(_ serial: String, _ kind: Notebook.Gear, _ id: Int) { notebook.setSerial(serial, kind, id); syncSoon() }
    func setArchived(_ on: Bool, _ kind: Notebook.Gear, _ id: Int) { notebook.setArchived(on, kind, id); syncSoon() }
    func sendToLab(_ roll: Roll, lab: String, on day: Date) { notebook.sendToLab(roll, lab: lab, day: dayString(day)); syncSoon() }
    func developed(_ roll: Roll, lab: String, cents: Int?, on day: Date) { notebook.developed(roll, lab: lab, cents: cents, day: dayString(day)); syncSoon() }

    func scanned(_ roll: Roll, on day: Date) { notebook.scanned(roll, day: dayString(day)); syncSoon() }

    func setPhoto(_ image: UIImage, for f: Frame) {
        let file = Ids.make() + ".jpg"
        guard let data = image.reduced(to: 1600).jpegData(compressionQuality: 0.8) else { return }
        do { try data.write(to: Self.photoURL(file), options: .atomic) } catch { saveError = "The photo couldn't be saved. (\(error.localizedDescription))"; return }
        if let old = notebook.setPhoto(file, for: f.clientId) { removeFiles([old]) }
        syncSoon()
    }
    func photo(_ f: Frame) -> UIImage? { notebook.photos[f.clientId].flatMap { UIImage(contentsOfFile: Self.photoURL($0.file).path) } }
}

private extension UIImage {
    func reduced(to edge: CGFloat) -> UIImage {
        let k = min(1, edge / max(size.width, size.height))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let to = CGSize(width: (size.width * k).rounded(), height: (size.height * k).rounded())
        return UIGraphicsImageRenderer(size: to, format: format).image { _ in draw(in: CGRect(origin: .zero, size: to)) }
    }
}
