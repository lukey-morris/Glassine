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
    /// Sync between all of the user's devices, apart from the computer above.
    enum GroupStatus: Equatable { case idle, syncing, failed(String) }
    private(set) var groupStatus = GroupStatus.idle
    private(set) var groupState = GroupState()
    private(set) var groupPeers: [GroupSync.Peer] = []
    private(set) var groupChecked: Date?
    /// A code from another device, opened with the Camera app.
    var shareLink: JoinLink?
    /// Goes up when a reference photo arrives.
    private(set) var photosArrived = 0
    var isSharing: Bool { notebook.isSharing }
    /// Paired with a computer that keeps the library.
    var isCompanion: Bool { computer != nil && !isSharing }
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

    @ObservationIgnored private var group: GroupSync!
    @ObservationIgnored private var mailboxes: [GroupState.Web: WebMailbox] = [:]
    @ObservationIgnored private var place: ICloudFolder?
    @ObservationIgnored private var watch: ICloudWatch?
    @ObservationIgnored private var beat: Task<Void, Never>?
    @ObservationIgnored private var soon: Task<Void, Never>?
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
    private static let groupFile = folder.appending(path: "sync.json")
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
        if let computer, notebook.home == nil, !notebook.isSharing { notebook.paired(with: computer.fingerprint) } // paired by an earlier version
        startGroup()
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
    var canAdd: Bool { !isCompanion }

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
        if let link = JoinLink(text) { shareLink = link; return true }
        guard let link = PairingLink(text) else { pairingError = "That isn't a Glassine pairing code. On your computer, open Settings and choose Pair an iPhone or iPad."; return false }
        do {
            let made = try await SyncClient(computer: link.computer, token: nil).pair(code: link.code, name: UIDevice.current.name)
            var c = link.computer
            c.name = made.computer
            try JSONEncoder().encode(c).write(to: Self.computerFile, options: .atomic)
            Keychain.token = made.token
            token = made.token
            cloud = nil
            if !isSharing { notebook.paired(with: c.fingerprint) } // or it's only for contact sheets
            computer = c
            alone = isSharing
            openSheets()
            syncSoon()
            return true
        } catch { pairingError = Self.explain(error); return false }
    }

    /// Forget the computer and go back to the welcome screen. Everything here stays, for either choice there.
    func unpair() {
        if let computer, !isSharing { notebook.unpaired(from: computer.fingerprint) }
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
        groupSoon()
        guard computer != nil else { return }
        if sync == .syncing { again = true; return }
        timer?.cancel()
        sync = .syncing
        Task { await runSync() }
    }

    private func runSync() async {
        guard let computer, let token else { sync = .idle; return }
        let client = SyncClient(computer: computer, token: token)
        /// Sync between devices was turned on meanwhile, so the computer's answers don't belong in this notebook any more.
        func stillPaired() throws { if isSharing { throw CancellationError() } }
        do {
            if isSharing { // the computer only sends contact sheets
                if Self.hasSheets, try await client.state().sheets != nil { try await sheets.sync(client) }
                sync = .idle
                return
            }
            if notebook.synced.relay != nil { try await client.find() }
            repeat {
                again = false
                while case let out = notebook.outgoing(), !out.isEmpty {
                    let results = try await client.push(out)
                    try stillPaired()
                    // Without an answer for each change, this loop would never end.
                    guard Set(results.compactMap(\.id)).isSuperset(of: out.map(\.id)) else { throw SyncError.message("Your computer sent an answer Glassine doesn't understand. Update both apps.") }
                    notebook.received(results)
                }
                for id in notebook.waitingPhotos {
                    guard let file = notebook.photos[id]?.file else { continue }
                    guard let data = try? Data(contentsOf: Self.photoURL(file)) else { notebook.refusedPhoto(id, "The photo is missing from this \(device)"); continue }
                    do { try await client.upload(data, for: id); try stillPaired(); notebook.uploaded(id, file: file) }
                    catch SyncError.refused(let why) { notebook.refusedPhoto(id, why) }
                }
                let fresh = try await client.state()
                try stillPaired()
                guard notebook.canTake(fresh) else { throw SyncError.message("Update Glassine on your computer to bring across what you've added on this \(device). It's safe here until then.") }
                removeFiles(notebook.refresh(fresh, at: .now))
                if Self.hasSheets, fresh.sheets != nil { try await sheets.sync(client) }
            } while again || !notebook.outgoing().isEmpty
            sync = .idle
        } catch let e as URLError where Self.unreachable.contains(e.code) {
            if isSharing { sync = .offline } else { await syncByCloud(token) }
        } catch is CancellationError {
            sync = .idle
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
            if let answer = try await cloud.collect(), !isSharing { removeFiles(notebook.read(answer)) }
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
    func add(_ e: Extra) -> Bool { defer { groupSoon() }; return notebook.add(e) }
    func change(_ e: Extra) { notebook.change(e); groupSoon() }
    func remove(_ e: Extra) { notebook.remove(e); groupSoon() }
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
    func photo(_ f: Frame) -> UIImage? { _ = photosArrived; return notebook.photos[f.clientId].flatMap { UIImage(contentsOfFile: Self.photoURL($0.file).path) } }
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

// MARK: Sync between devices

extension Store: GroupHost {
    private func startGroup() {
        let kept = (try? Data(contentsOf: Self.groupFile)).flatMap { try? JSONDecoder().decode(GroupState.self, from: $0) }
        group = GroupSync(kept, host: self)
        // On a new phone set up from this one's backup, which leaves the file out: it's another device.
        if notebook.isSharing, !group.state.isOn { notebook.stopSharing() }
        showGroup()
    }
    private func showGroup() { (groupState, groupPeers, groupChecked) = (group.state, group.peers, group.checked) }

    /// While the app is on screen: brings in what others logged, soon after they did.
    func groupAwake() {
        guard group.state.isOn else { return }
        if group.state.icloud, watch == nil { watch = ICloudWatch { [weak self] in self?.groupSoon() } }
        groupSoon()
        guard beat == nil else { return }
        beat = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard !Task.isCancelled else { return }
                await self?.groupRound()
            }
        }
    }
    /// The app left the screen, so send what's here before iOS stops it.
    func groupAsleep() {
        beat?.cancel(); beat = nil
        watch?.stop(); watch = nil
        guard group.state.isOn else { return }
        group.note()
        soon?.cancel()
        var id = UIBackgroundTaskIdentifier.invalid
        id = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(id); id = .invalid }
        Task { await groupRound(now: true); UIApplication.shared.endBackgroundTask(id) }
    }
    private func groupSoon() {
        guard isSharing else { return }
        soon?.cancel()
        soon = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            self?.group.note()
            await self?.groupRound()
        }
    }
    /// For the Sync button and pulling down.
    func groupNow() async { await groupRound(now: true) }
    private func groupRound(now: Bool = false) async {
        guard group.state.isOn else { return }
        if now { groupStatus = .syncing }
        do {
            try await group.round(website: now || group.due())
            groupStatus = .idle
        } catch { groupStatus = .failed(Self.explainGroup(error)) }
        if !group.state.isOn { stopped() }
        showGroup()
    }
    static func explainGroup(_ error: Error) -> String {
        if let e = error as? URLError { return unreachable.contains(e.code) ? "You're offline, or your website didn't answer. What you log is safe here and goes across later." : e.localizedDescription }
        return error.localizedDescription
    }

    func look(icloud: Bool = false, link: JoinLink? = nil) async throws -> GroupSync.Look { try await group.look(icloud: icloud, link: link) }
    func join(icloud: Bool = false, link: JoinLink? = nil) async throws {
        do { try await group.turnOn(icloud: icloud, link: link) } catch { if !group.state.isOn { throw error }; groupStatus = .failed(Self.explainGroup(error)) }
        if computer != nil, !Self.hasSheets { unpair() } // only contact sheets need it now
        alone = true
        groupAwake()
        showGroup()
    }
    func leaveGroup(icloud: Bool = true, web: Bool = true) async {
        await group.turnOff(icloud: icloud, web: web)
        if group.state.isOn { await groupRound(now: true) } else { stopped() }
        showGroup()
    }
    private func stopped() {
        watch?.stop(); watch = nil
        beat?.cancel(); beat = nil
        groupStatus = .idle
        if computer != nil { unpair() } // it was only for contact sheets, and this library is its own
        alone = true
    }
    func invite() async throws -> JoinLink { defer { showGroup() }; return try await group.invite() }
    func removePeer(_ id: String) { group.remove(id); showGroup(); groupSoon() }
    func checked(_ roll: Roll) { notebook.checked(roll); groupSoon() }

    var deviceName: String { UIDevice.current.name }
    func write(_ n: Notebook) { notebook = n }
    func keep(_ state: GroupState) {
        do {
            try JSONEncoder().encode(state).write(to: Self.groupFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            var u = Self.groupFile, v = URLResourceValues()
            v.isExcludedFromBackup = true // or a phone set up from this one's backup would be taken for this one
            try u.setResourceValues(v)
        } catch { saveError = "Your \(device) couldn't save the last change. Free up some storage. (\(error.localizedDescription))" }
    }
    func folder() async -> SharedFolder? {
        if place == nil { place = await ICloudFolder.find() }
        return place
    }
    func mailbox(_ web: GroupState.Web) -> Mailbox {
        if let m = mailboxes[web] { return m }
        let m = WebMailbox(web)
        mailboxes[web] = m
        return m
    }
    func photo(_ file: String) -> Data? { try? Data(contentsOf: Self.photoURL(file)) }
    func hasPhoto(_ file: String) -> Bool { FileManager.default.fileExists(atPath: Self.photoURL(file).path) }
    func savePhoto(_ data: Data, as file: String) {
        guard UIImage(data: data) != nil else { return }
        try? data.write(to: Self.photoURL(file), options: .atomic)
        photosArrived += 1
    }
    func discard(_ files: [String]) { removeFiles(files) }
    func pack(_ data: Data) throws -> Data { try (data as NSData).compressed(using: .zlib) as Data }
    func unpack(_ data: Data) throws -> Data { try (data as NSData).decompressed(using: .zlib) as Data }
    func backUp() {
        let to = Self.folder.appending(path: "notebook-before-sync.json")
        try? FileManager.default.removeItem(at: to)
        try? FileManager.default.copyItem(at: Self.notebookFile, to: to)
    }
}
