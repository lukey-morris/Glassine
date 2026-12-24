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
        let at = { (x: Double, y: Double) in canvas.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        at(0.05, 0.12).press(forDuration: 0.05, thenDragTo: at(0.14, 0.2))
        app.buttons["Yellow pencil"].tap()
        at(0.22, 0.12).press(forDuration: 0.05, thenDragTo: at(0.3, 0.12))
        app.buttons["Crop"].tap()
        at(0.38, 0.1).press(forDuration: 0.05, thenDragTo: at(0.46, 0.18))
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "something was drawn")
        app.buttons["Undo"].tap()
        XCTAssertTrue(app.buttons["Redo"].isEnabled)
        app.buttons["Redo"].tap()
        shot("ipad-6-marked")

        app.buttons["Draw with a finger"].tap() // off, so a tap opens the frame
        at(0.1, 0.15).tap()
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
}
