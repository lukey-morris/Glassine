import XCTest

/// The iPad's wider layouts and contact sheets, against scripts/ios-test-server.js. Skipped on an iPhone.
final class IPadTests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        XCUIDevice.shared.orientation = .landscapeLeft
    }
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
    /// The tab bar is at the top from iPadOS 18, and its buttons can be listed twice.
    private func open(_ tab: String, in app: XCUIApplication) {
        let b = app.buttons.matching(NSPredicate(format: "label == %@", tab)).allElementsBoundByIndex.first { $0.isHittable }
        XCTAssertNotNil(b, app.debugDescription)
        b?.tap()
    }

    func testMarkAContactSheet() throws {
        let link = try XCTUnwrap(ProcessInfo.processInfo.environment["PAIR_URL"], "Start scripts/ios-test-server.js first")
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["PAIR_URL"] = link
        app.launch()
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if system.alerts.buttons["Allow"].waitForExistence(timeout: 5) { system.alerts.buttons["Allow"].tap() }
        XCTAssertTrue(app.staticTexts["Leica M4"].waitForExistence(timeout: 40), app.debugDescription)
        shot("ipad-1-cameras")
        for (i, tab) in ["Stock", "Lab", "Stats"].enumerated() { open(tab, in: app); sleep(1); shot("ipad-\(i + 2)-\(tab.lowercased())") }

        open("Contact sheets", in: app)
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'sheet-'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20), app.debugDescription)
        row.tap()
        let finger = app.buttons["Draw with a finger"]
        XCTAssertTrue(finger.waitForExistence(timeout: 20), app.debugDescription)
        if !finger.isSelected { finger.tap() }
        let canvas = app.descendants(matching: .any)["markCanvas"].firstMatch
        XCTAssertTrue(canvas.waitForExistence(timeout: 20), app.debugDescription)
        sleep(4) // for the pictures
        shot("ipad-5-sheet")
        let frame = { (n: Int) in app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", "Frame \(n)", "Frame \(n),")).firstMatch }
        let draw = { (n: Int, a: CGVector, b: CGVector) in frame(n).coordinate(withNormalizedOffset: a).press(forDuration: 0.05, thenDragTo: frame(n).coordinate(withNormalizedOffset: b)) }
        XCTAssertTrue(frame(1).waitForExistence(timeout: 10) && frame(1).isHittable, app.debugDescription)
        draw(1, CGVector(dx: 0.2, dy: 0.2), CGVector(dx: 0.6, dy: 0.7))
        app.buttons["Yellow pencil"].tap()
        draw(2, CGVector(dx: 0.1, dy: 0.5), CGVector(dx: 0.9, dy: 0.5))
        app.buttons["Crop"].tap()
        draw(4, CGVector(dx: 0.25, dy: 0.25), CGVector(dx: 0.75, dy: 0.75)) // the upright one
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "something was drawn")
        app.buttons["Undo"].tap()
        XCTAssertTrue(app.buttons["Redo"].isEnabled)
        app.buttons["Redo"].tap()
        shot("ipad-6-marked")

        app.buttons["Draw with a finger"].tap() // off, so a tap opens the frame
        frame(1).tap()
        XCTAssertTrue(app.buttons["Pick"].waitForExistence(timeout: 8), app.debugDescription)
        app.buttons["Pick"].tap()
        app.buttons["4 stars"].tap()
        sleep(2)
        shot("ipad-7-frame")
        app.buttons["Done"].tap()

        app.buttons["Share"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Share as PDF"].waitForExistence(timeout: 8), app.debugDescription)
        shot("ipad-8-share")
        app.buttons["Done"].tap()
        sleep(8) // marks are sent two seconds after the last stroke

        // Closed and opened again: the marks are still here.
        XCUIDevice.shared.orientation = .portrait
        app.terminate()
        app.launchEnvironment["PAIR_URL"] = nil
        app.launch()
        XCTAssertTrue(app.staticTexts["Leica M4"].waitForExistence(timeout: 20), app.debugDescription)
        shot("ipad-9-portrait-cameras")
        open("Contact sheets", in: app)
        if !row.waitForExistence(timeout: 4) { app.navigationBars.buttons.firstMatch.tap() } // the list can be tucked away
        row.tap()
        XCTAssertTrue(canvas.waitForExistence(timeout: 20), app.debugDescription)
        sleep(2)
        shot("ipad-10-portrait-sheet")
    }

    /// With no computer, the steps are on the screen itself, or behind a button in a narrow window.
    func testPairFromContactSheets() {
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["DEMO"] = "1"
        app.launch()
        let tab = app.buttons["Contact sheets"].firstMatch
        XCTAssertTrue(tab.waitForExistence(timeout: 20), app.debugDescription)
        open("Contact sheets", in: app)
        let scan = app.buttons["Scan the code"].firstMatch
        XCTAssertTrue(scan.waitForExistence(timeout: 8) && scan.isHittable, app.debugDescription)
        XCTAssertFalse(app.staticTexts["No roll chosen"].exists)
        shot("pair-1-wide")
        XCUIDevice.shared.orientation = .portrait
        sleep(2)
        shot("pair-2-portrait")
        XCTAssertTrue(scan.isHittable, app.debugDescription)
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(2)
        resize(app, to: 0.36, 0.95)
        let pair = app.buttons["Pair with your computer"]
        XCTAssertTrue(pair.waitForExistence(timeout: 8) && pair.isHittable, app.debugDescription)
        shot("pair-3-narrow")
        pair.tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 8) && scan.isHittable, app.debugDescription)
        shot("pair-4-steps")
        app.buttons["Cancel"].tap()
        XCTAssertTrue(pair.waitForExistence(timeout: 8))
        resize(app, to: 0.998, 0.998) // the window stays this size for the next test
    }

    /// Drags the window's bottom right corner to a place on the screen, 0 to 1 each way.
    private func resize(_ app: XCUIApplication, to x: Double, _ y: Double) {
        let screen = XCUIApplication(bundleIdentifier: "com.apple.springboard").coordinate(withNormalizedOffset: .zero), size = XCUIScreen.main.screenshot().image.size, w = app.windows.firstMatch.frame
        screen.withOffset(CGVector(dx: w.maxX - 6, dy: w.maxY - 6)).press(forDuration: 0.4, thenDragTo: screen.withOffset(CGVector(dx: size.width * x, dy: size.height * y)), withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(2)
    }

    /// In a narrow window everything is laid out as on an iPhone, and what's open stays open when it's wide again.
    func testNarrowWindow() throws {
        let link = try XCTUnwrap(ProcessInfo.processInfo.environment["PAIR_URL"], "Start scripts/ios-test-server.js first")
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["PAIR_URL"] = link
        app.launch()
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if system.alerts.buttons["Allow"].waitForExistence(timeout: 5) { system.alerts.buttons["Allow"].tap() }
        XCTAssertTrue(app.staticTexts["Leica M4"].waitForExistence(timeout: 40), app.debugDescription)
        let full = app.windows.firstMatch.frame.width
        resize(app, to: 0.36, 0.95)
        shot("narrow-1-cameras")
        XCTAssertLessThan(app.windows.firstMatch.frame.width, full * 0.5, "the window got narrow")
        for (i, tab) in ["Stock", "Lab", "Stats", "Contact sheets"].enumerated() { open(tab, in: app); sleep(1); shot("narrow-\(i + 2)-\(tab.lowercased())") }

        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'sheet-'")).firstMatch
        if row.waitForExistence(timeout: 5) { row.tap() }
        let finger = app.buttons["Draw with a finger"], canvas = app.descendants(matching: .any)["markCanvas"].firstMatch
        XCTAssertTrue(canvas.waitForExistence(timeout: 20), app.debugDescription)
        sleep(4)
        shot("narrow-6-sheet")
        XCTAssertTrue(finger.isHittable, "every tool fits: " + app.debugDescription)
        finger.tap()
        let frame = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Frame 1' OR label BEGINSWITH 'Frame 1,'")).firstMatch
        frame.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.2)).press(forDuration: 0.05, thenDragTo: frame.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.7)))
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "something was drawn")
        finger.tap()
        frame.tap()
        XCTAssertTrue(app.buttons["Pick"].waitForExistence(timeout: 8), app.debugDescription)
        sleep(2)
        shot("narrow-7-frame")
        app.buttons["Done"].tap()
        sleep(1)
        resize(app, to: 0.998, 0.998)
        shot("narrow-8-wide-again")
        XCTAssertTrue(canvas.exists, "the sheet is still open")
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "and can still be undone")
        resize(app, to: 0.36, 0.95)
        XCTAssertTrue(canvas.exists, "still open when narrow again")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(row.waitForExistence(timeout: 8), app.debugDescription)
        shot("narrow-9-closed")
        resize(app, to: 0.998, 0.998) // the window stays this size for the next test
    }

    func testNarrowWindowKeepsTheRoll() {
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["DEMO"] = "1"
        app.launch()
        let camera = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Kodak Gold 200, Nikon FM2, ISO'")).firstMatch
        XCTAssertTrue(camera.waitForExistence(timeout: 20), app.debugDescription)
        camera.tap()
        XCTAssertTrue(app.buttons["logShot"].waitForExistence(timeout: 10), app.debugDescription)
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 5) { allow.tap(); sleep(1) }
        shot("roll-1-wide")
        let full = app.windows.firstMatch.frame.width
        resize(app, to: 0.36, 0.95)
        shot("roll-2-narrow")
        XCTAssertLessThan(app.windows.firstMatch.frame.width, full * 0.5, "the window got narrow")
        XCTAssertTrue(app.buttons["logShot"].isHittable, app.debugDescription)
        resize(app, to: 0.998, 0.998)
        shot("roll-3-wide-again")
        XCTAssertTrue(app.buttons["logShot"].isHittable, app.debugDescription)
        // The dial's line is still on the chosen value: one stop along from f/8 is f/11.
        let aperture = app.descendants(matching: .any)["dial-Aperture"].firstMatch
        XCTAssertEqual(aperture.value as? String, "f/8")
        let middle = aperture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: -72, dy: 0)), withVelocity: 100, thenHoldForDuration: 0.3)
        sleep(1)
        XCTAssertEqual(aperture.value as? String, "f/11")
    }
}
