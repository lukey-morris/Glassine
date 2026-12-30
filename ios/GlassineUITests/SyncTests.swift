import XCTest

/// Joins the desktop app's log through a plain folder that stands in for iCloud Drive, logs two shots, and checks what the others
/// logged. Run it on one simulator after another, with SYNC_DIR the folder and SHOTS how many are there before it.
///
///     ICLOUD_DIR=$DIR node scripts/ios-test-server.js serve /tmp/x     then POST {"icloud": true} to /api/group/on
///     TEST_RUNNER_SYNC_DIR=$DIR TEST_RUNNER_SHOTS=0 xcodebuild test-without-building ... -only-testing:GlassineUITests/SyncTests
final class SyncTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = "sync-\(name)"
        a.lifetime = .keepAlways
        add(a)
    }
    private func first(_ q: XCUIElementQuery, _ app: XCUIApplication, line: UInt = #line) -> XCUIElement {
        for _ in 0..<30 {
            if let e = q.allElementsBoundByIndex.first(where: { $0.isHittable }) { return e }
            usleep(500_000)
        }
        XCTFail(app.debugDescription, line: line)
        return q.firstMatch
    }
    private func named(_ text: String, _ app: XCUIApplication) -> XCUIElementQuery { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)) }

    func testShareALog() throws {
        let env = ProcessInfo.processInfo.environment
        guard let folder = env["SYNC_DIR"] else { throw XCTSkip("Needs a folder: see above") }
        let before = Int(env["SHOTS"] ?? "0")!
        let app = XCUIApplication(), system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        app.launchEnvironment = ["LOADING": "0", "SYNC_DIR": folder]
        app.launch()
        first(app.buttons.matching(identifier: "Sync with my other devices"), app).tap()
        let icloud = app.switches["iCloud"].firstMatch
        XCTAssertTrue(icloud.waitForExistence(timeout: 10), app.debugDescription)
        shot("1-off")
        icloud.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        let join = app.descendants(matching: .any)["join"].firstMatch
        XCTAssertTrue(join.waitForExistence(timeout: 20), app.debugDescription)
        shot("2-join")
        join.tap()

        // Joined, so this isn't the welcome screen any more. The desktop's cameras are here.
        XCTAssertTrue(named("Leica M4", app).firstMatch.waitForExistence(timeout: 30), app.debugDescription)
        shot("3-cameras")
        let log = app.buttons["logShot"].firstMatch
        if before == 0 {
            first(app.buttons.matching(NSPredicate(format: "label == 'Load film'")), app).tap()
            first(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ilford HP5 Plus, ' AND NOT identifier BEGINSWITH 'stock-'")), app).tap()
            app.navigationBars.buttons["Load"].tap()
        } else if !log.exists { first(named("Ilford HP5 Plus", app), app).tap() }
        if system.alerts.buttons["Allow While Using App"].waitForExistence(timeout: 5) { system.alerts.buttons["Allow While Using App"].tap() }
        XCTAssertTrue(log.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(log.label, "Log shot \(before + 1)", "what the others logged is here")
        log.tap(); log.tap()
        XCTAssertTrue(app.buttons["frame-\(before + 2)"].firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        shot("4-logged")
        sleep(4) // it's sent a second after the last change

        // The same after it's opened again, with the devices listed.
        app.terminate()
        app.launch()
        first(app.buttons.matching(identifier: "sync"), app).tap()
        XCTAssertTrue(app.staticTexts["Your devices"].waitForExistence(timeout: 10) || app.staticTexts["YOUR DEVICES"].exists, app.debugDescription)
        XCTAssertFalse(app.descendants(matching: .any)["syncProblem"].exists, app.debugDescription)
        sleep(1)
        shot("5-devices")
    }
}
