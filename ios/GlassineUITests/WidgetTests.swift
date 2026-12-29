import XCTest

/// Puts the widget on the simulator's Home Screen and logs a shot with it. Runs only with TEST_RUNNER_WIDGETS=1, because
/// it works the Home Screen itself, which changes between versions of iOS. Needs a simulator without the app installed.
final class WidgetTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testLogAShotFromTheHomeScreen() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["WIDGETS"] == "1", "Only on a simulator kept for this")
        let app = XCUIApplication(), home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["DEMO"] = "1"
        app.launch()
        let camera = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Nikon FM2'")).firstMatch
        XCTAssertTrue(camera.waitForExistence(timeout: 20), app.debugDescription)

        XCUIDevice.shared.press(.home)
        sleep(2)
        home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 2)
        XCTAssertTrue(home.buttons["Edit"].waitForExistence(timeout: 8), home.debugDescription)
        home.buttons["Edit"].tap()
        home.buttons["Add Widget"].firstMatch.tap()
        let search = home.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10), home.debugDescription)
        search.tap()
        search.typeText("Glassine")
        let found = home.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Glassine'")).matching(NSPredicate(format: "elementType == %d", XCUIElement.ElementType.cell.rawValue)).firstMatch
        // A new simulator can take a while to list a new app's widgets, and doesn't add them to a search that's open.
        for _ in 0..<6 where !found.waitForExistence(timeout: 10) {
            home.buttons["Clear text"].firstMatch.tap()
            search.typeText("Glassine")
        }
        XCTAssertTrue(found.waitForExistence(timeout: 10), home.debugDescription)
        found.tap()
        sleep(2)
        shot("w1-gallery-small")
        home.swipeLeft()
        sleep(2)
        shot("w2-gallery-medium")
        home.buttons.matching(NSPredicate(format: "label CONTAINS 'Add Widget'")).firstMatch.tap()
        sleep(2)
        if home.buttons["Done"].exists { home.buttons["Done"].tap() } else { XCUIDevice.shared.press(.home) }
        let log = home.buttons.matching(NSPredicate(format: "label CONTAINS 'Log shot'")).firstMatch
        XCTAssertTrue(log.waitForExistence(timeout: 15), home.debugDescription)
        shot("w3-widget")
        XCTAssertTrue(log.label.contains("15"), log.label) // the made-up roll has 14 shots
        log.tap()
        sleep(3)
        shot("w4-logged")
        let undo = home.buttons.matching(NSPredicate(format: "label CONTAINS 'Undo'")).firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 10), home.debugDescription)
        undo.tap()
        let undone = Date.now
        while !log.label.contains("15"), Date.now.timeIntervalSince(undone) < 30 { usleep(200_000) } // a busy Mac redraws the widget late
        XCTAssertTrue(log.label.contains("15"), log.label)
        log.tap()
        sleep(3)

        app.activate()
        XCTAssertTrue(app.staticTexts["15 frames shot"].waitForExistence(timeout: 10) || app.staticTexts["15/36"].exists || app.buttons.matching(NSPredicate(format: "label CONTAINS '15 frames shot'")).firstMatch.exists, app.debugDescription)
        shot("w5-in-the-app")
        XCUIDevice.shared.press(.home)
        sleep(3)
        shot("w6-after")
        // Anywhere else on the widget opens the roll.
        home.descendants(matching: .any)["15 of 36 shot"].firstMatch.tap()
        XCTAssertTrue(app.buttons["logShot"].waitForExistence(timeout: 10), app.debugDescription)
        // The first roll opened asks for the location, and the Home button does nothing until that's answered.
        let allow = home.alerts.buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 5) { allow.tap() }
        shot("w7-opened-the-roll")
        XCUIDevice.shared.press(.home)
        sleep(2)
        XCTAssertFalse(undo.exists, "the app has the shot now")
        XCTAssertTrue(log.label.contains("16"), log.label)

        // Every colour turns into the same one when the Home Screen is tinted.
        home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 2)
        XCTAssertTrue(home.buttons["Edit"].waitForExistence(timeout: 8), home.debugDescription)
        home.buttons["Edit"].tap()
        home.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Customi'")).firstMatch.tap() // -ise or -ize
        let tinted = home.buttons["Tinted"].firstMatch
        XCTAssertTrue(tinted.waitForExistence(timeout: 8), home.debugDescription)
        tinted.tap()
        sleep(3)
        shot("w8-tinted")
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
