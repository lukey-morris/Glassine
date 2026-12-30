import XCTest
@testable import GlassineCore

/// A folder like iCloud's, in memory.
actor TestFolder: SharedFolder {
    struct Full: Error {}
    var files: [String: (Data, Int)] = [:], n = 0, full = false
    func fill(_ on: Bool) { full = on }
    func list(_ dir: String) -> [String: String?] { Dictionary(uniqueKeysWithValues: files.filter { $0.key.hasPrefix(dir + "/") }.map { (String($0.key.dropFirst(dir.count + 1)), Optional("\($0.value.1)")) }) }
    func read(_ path: String) throws -> Data { try files[path]?.0 ?? { throw CocoaError(.fileReadNoSuchFile) }() }
    func write(_ data: Data, to path: String) throws { if full { throw Full() }; n += 1; files[path] = (data, n) }
    func remove(_ path: String) { files[path] = nil }
    func age(_ path: String) -> TimeInterval { 0 }
    var names: [String] { files.keys.sorted() }
}
/// The website, which isn't asked too often.
actor TestWebsite: Mailbox {
    var boxes: [String: [String: Data]] = [:], asked = 0, limit = Int.max
    func allow(_ n: Int) { limit = n; asked = 0 }
    private func ask() throws { asked += 1; if asked > limit { throw GroupError("busy") } }
    func get(_ file: String, of token: String, seen: String) throws -> (data: Data, tag: String)? {
        try ask()
        guard let d = boxes[token]?[file] else { return nil }
        let tag = "\(d.hashValue)"
        return tag == seen ? nil : (d, tag)
    }
    func put(_ data: Data, as file: String, of token: String) throws { try ask(); boxes[token, default: [:]][file] = data }
    func delete(_ files: [String], of token: String) throws { try ask(); for f in files { boxes[token]?[f] = nil } }
    func empty(_ token: String) throws { try ask(); boxes[token] = nil }
    func room() -> Int { limit - asked }
    var photos: Int { boxes.values.flatMap(\.keys).filter { $0.hasPrefix("photo-") }.count }
}

@MainActor
final class TestPhone: GroupHost {
    let deviceName: String
    var notebook = Notebook(), saved: GroupState?, files: [String: Data] = [:], backups = 0
    let cloud: TestFolder?, site: TestWebsite
    lazy var group = GroupSync(nil, host: self)
    init(_ name: String, cloud: TestFolder? = nil, site: TestWebsite = TestWebsite()) { (deviceName, self.cloud, self.site) = (name, cloud, site); notebook.start() }
    func write(_ n: Notebook) { notebook = n }
    func keep(_ state: GroupState) { saved = state }
    func folder() async -> SharedFolder? { cloud }
    func mailbox(_ web: GroupState.Web) -> Mailbox { site }
    func photo(_ file: String) -> Data? { files[file] }
    func hasPhoto(_ file: String) -> Bool { files[file] != nil }
    func savePhoto(_ data: Data, as file: String) { files[file] = data }
    func discard(_ gone: [String]) { for f in gone { files[f] = nil } }
    func pack(_ data: Data) -> Data { data }
    func unpack(_ data: Data) -> Data { data }
    func backUp() { backups += 1 }
    /// Closed and opened again.
    func reopen() throws { group = GroupSync(try JSONDecoder().decode(GroupState.self, from: JSONEncoder().encode(saved)), host: self) }

    func fill(_ film: String) {
        let cam = notebook.addCamera("Leica M4", format: "35mm", lensId: nil, serial: nil)
        let stock = notebook.film(Film.all.first { $0.title == film }!)
        notebook.purchase(nil, stockId: stock, format: "35mm", exposures: 36, boxes: 1, pack: 1, expires: nil, storage: nil, own: true, at: .now)
        notebook.load(notebook.library.inStock[0], into: notebook.library.camera(cam)!, iso: 400, at: .now)
        shoot()
    }
    func shoot() { notebook.quickShot(rollId: notebook.library.loaded[0].id, at: .now) }
    func snap() {
        let f = notebook.library.loaded[0].shots.last!, name = Ids.make() + ".jpg"
        files[name] = Data(name.utf8)
        if let old = notebook.setPhoto(name, for: f.clientId) { files[old] = nil }
    }
    var rolls: Int { notebook.library.loaded.count + notebook.library.parked!.count + notebook.library.developing!.count }
    var shots: Set<String> { Set((notebook.library.loaded + notebook.library.parked! + notebook.library.developing!).flatMap(\.shots).map(\.clientId)) }
}

@MainActor
final class GroupTests: XCTestCase {
    /// Until nobody has anything new.
    func settle(_ all: TestPhone...) async throws { for _ in 0..<4 { for p in all { try await p.group.round() } } }
    let web = GroupState.Web(url: "https://example.com/glassine-relay.php", key: String(repeating: "a", count: 48), secret: String(repeating: "b", count: 64))

    func testICloud() async throws {
        let cloud = TestFolder(), a = TestPhone("iPhone", cloud: cloud), b = TestPhone("iPad", cloud: cloud), none = TestPhone("No iCloud")
        a.fill("Ilford HP5 Plus"); b.fill("Kodak Portra 400"); a.snap()
        do { try await none.group.turnOn(icloud: true); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("iCloud Drive")) }
        XCTAssertFalse(none.group.state.isOn)
        let first = try await a.group.look(icloud: true)
        XCTAssertEqual(first.devices, [])
        try await a.group.turnOn(icloud: true)
        let look = try await b.group.look(icloud: true)
        XCTAssertEqual([look.rolls, look.shots, look.devices.count, b.rolls], [1, 1, 1, 1])
        try await b.group.turnOn(icloud: true)
        XCTAssertEqual([b.rolls, b.backups], [2, 1])
        try await settle(a, b)
        XCTAssertEqual(a.rolls, 2)
        XCTAssertEqual(a.shots, b.shots)
        XCTAssertEqual(a.files, b.files)
        XCTAssertEqual(a.group.peers.map(\.name), ["iPhone", "iPad"])
        XCTAssertNotNil(a.group.peers[1].seen)

        // Quiet when nothing changes, also after the app was closed.
        try a.reopen()
        XCTAssertTrue(a.notebook.isSharing)
        try await settle(a, b)
        let n = await cloud.n
        try await settle(a, b)
        let m = await cloud.n
        XCTAssertEqual(n, m)

        // A new photo replaces the old one everywhere.
        a.snap()
        try await settle(a, b)
        a.snap()
        try await settle(a, b)
        XCTAssertEqual(b.files.count, 2, "one on each roll")
        XCTAssertEqual(a.files, b.files)

        // Off and on again: nothing twice, and nothing lost that was done in between.
        await b.group.turnOff()
        XCTAssertFalse(b.notebook.isSharing)
        b.shoot(); a.shoot()
        try await a.group.round()
        XCTAssertEqual(a.group.peers.count, 1)
        try await b.group.turnOn(icloud: true)
        try await settle(a, b)
        XCTAssertEqual([a.rolls, b.rolls, a.shots.count], [2, 2, 4])
        XCTAssertEqual(a.shots, b.shots)

        // Moved to a new phone from its own backup, which leaves out what makes it this device.
        let old = b.notebook
        a.shoot()
        try await a.group.round()
        b.saved = nil
        b.group = GroupSync(nil, host: b)
        b.write(old)
        try await b.group.turnOn(icloud: true)
        try await settle(a, b)
        XCTAssertEqual([a.rolls, b.rolls, a.shots.count, b.shots.count], [2, 2, 5, 5])

        // A full iCloud says so, and nothing is lost.
        await cloud.fill(true)
        a.shoot()
        do { try await a.group.round(); XCTFail() } catch {}
        await cloud.fill(false)
        try await settle(a, b)
        XCTAssertEqual(b.shots.count, 6)

        a.group.remove(b.group.peers[0].id)
        try await a.group.round(); try await b.group.round()
        XCTAssertFalse(b.group.state.isOn)
        XCTAssertEqual(b.shots.count, 6)
    }

    func testWebsite() async throws {
        let site = TestWebsite(), cloud = TestFolder()
        let a = TestPhone("Android", site: site), b = TestPhone("iPhone", cloud: cloud, site: site), c = TestPhone("Tablet", site: site), d = TestPhone("iPad", cloud: cloud)
        // The computer sets the website up. Here the first device already has it.
        var s = GroupState(); s.web = web
        a.notebook.startSharing()
        a.group = GroupSync(s, host: a)
        a.fill("Ilford HP5 Plus"); a.snap(); b.fill("Kodak Portra 400"); d.fill("Kodak Tri-X 400")
        let link = try await a.group.invite()
        XCTAssertEqual(ShareLink(link.text), link)
        for bad in ["glassine://pair?v=1", link.text.replacingOccurrences(of: "https", with: "http"), link.text.replacingOccurrences(of: "v=1", with: "v=2"), "x"] { XCTAssertNil(ShareLink(bad), bad) }
        var wrong = link; wrong.secret = String(repeating: "c", count: 64)
        do { try await b.group.turnOn(link: wrong); XCTFail() } catch {}
        XCTAssertFalse(b.notebook.isSharing)
        let look = try await b.group.look(link: link)
        XCTAssertEqual(look.rolls, 1)
        try await b.group.turnOn(link: link)
        XCTAssertEqual(b.rolls, 2)
        try await settle(a, b)
        XCTAssertEqual(a.shots, b.shots)
        XCTAssertEqual(a.files, b.files)
        var left = await site.photos
        XCTAssertEqual(left, 0, "off the website once it has arrived")

        // The third joins from the second. One is in iCloud too, and passes things on.
        try await c.group.turnOn(link: b.group.invite())
        try await b.group.turnOn(icloud: true)
        try await d.group.turnOn(icloud: true)
        try await settle(b, c, d); try await settle(a, b, c, d)
        for p in [b, c, d] { XCTAssertEqual(p.shots, a.shots); XCTAssertEqual(p.files, a.files) }
        XCTAssertEqual(a.rolls, 3)

        // The website turns requests away for a while.
        await site.allow(1)
        for _ in 0..<5 { a.shoot(); a.snap() }
        do { try await a.group.round(); XCTFail() } catch {}
        for _ in 0..<12 { for p in [a, b, c, d] { await site.allow(8); try? await p.group.round() } }
        await site.allow(.max)
        try await settle(a, b, c, d); try await settle(a, b, c, d)
        for p in [b, c, d] { XCTAssertEqual(p.shots, a.shots); XCTAssertEqual(p.files, a.files) }
        left = await site.photos
        XCTAssertEqual(left, 0)
    }

    /// The desktop app shares its log, and the phone follows it there.
    func testPairedPhone() async throws {
        let cloud = TestFolder(), mac = TestPhone("Mac", cloud: cloud), a = TestPhone("iPhone", cloud: cloud)
        mac.fill("Ilford HP5 Plus")
        a.notebook = Notebook()
        a.notebook.paired(with: "fingerprint")
        var lib = mac.notebook.library // under the computer's own ids
        lib.cameras[0].id = 1; lib.stocks[0].id = 1; lib.loaded[0].id = 1; lib.loaded[0].stockId = 1; lib.loaded[0].cameraId = 1
        _ = a.notebook.refresh(lib, at: .now)
        do { try await a.group.turnOn(icloud: true); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("on your computer first")) }
        XCTAssertEqual(a.notebook.library.loaded.count, 1)
        XCTAssertFalse(a.group.state.isOn)
        try await mac.group.turnOn(icloud: true)
        do { try await a.group.turnOn(icloud: true); XCTFail() } catch {}
        // What the desktop app adds about itself.
        let path = await cloud.names[0]
        var f = try JSONDecoder().decode(SharedLog.File.self, from: await cloud.read(path))
        f.devices![f.device]!.pair = "fingerprint"
        f.devices![f.device]!.added! += 1
        try await cloud.write(JSONEncoder().encode(f), to: path)
        let synced = a.notebook
        a.notebook.quickShot(rollId: 1, at: .now)
        do { try await a.group.turnOn(icloud: true); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("everything from this device")) }
        a.notebook = synced
        try await a.group.turnOn(icloud: true)
        XCTAssertEqual([a.rolls, a.notebook.library.cameras.count, a.shots.count], [1, 1, 1])
        try await settle(mac, a)
        XCTAssertEqual([mac.rolls, mac.shots.count], [1, 1])
    }

    func testAsksTheWebsiteSparingly() async throws {
        let a = TestPhone("iPhone")
        var s = GroupState(); s.web = web
        a.notebook.startSharing()
        a.group = GroupSync(s, host: a)
        try await a.group.round()
        XCTAssertFalse(a.group.due(.now + 30))
        XCTAssertTrue(a.group.due(.now + 130))
        a.fill("Ilford HP5 Plus")
        a.group.note()
        XCTAssertTrue(a.group.due(.now + 30), "a change here goes sooner")
        XCTAssertFalse(a.group.due(.now + 10))
    }
}
