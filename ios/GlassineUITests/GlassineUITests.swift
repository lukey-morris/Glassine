import XCTest

/// Runs the app against a real desktop server (scripts/ios-test-server.js), whose pairing link is in PAIR_URL.
final class GlassineUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func labelled(_ text: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).matching(NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.staticText.rawValue])).firstMatch
    }

    func testLogARollAndSyncIt() throws {
        let link = try XCTUnwrap(ProcessInfo.processInfo.environment["PAIR_URL"], "Start scripts/ios-test-server.js first")
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.buttons["Scan the code"].waitForExistence(timeout: 20))
        shot("1-welcome")
        app.terminate()

        app.launchEnvironment["PAIR_URL"] = link
        app.launch()
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if system.alerts.buttons["Allow"].waitForExistence(timeout: 5) { system.alerts.buttons["Allow"].tap() }
        XCTAssertTrue(app.staticTexts["Leica M4"].waitForExistence(timeout: 40), app.debugDescription)
        shot("2-cameras")

        // An empty camera: load film, then log.
        app.buttons["Load film"].firstMatch.tap()
        let film = labelled("Ilford HP5 Plus", in: app)
        XCTAssertTrue(film.waitForExistence(timeout: 5), app.debugDescription)
        film.tap()
        shot("3-load")
        app.navigationBars.buttons["Load"].tap()
        let log = app.buttons["logShot"]
        XCTAssertTrue(log.waitForExistence(timeout: 10))
        let ask = system.alerts.buttons["Allow While Using App"]
        if ask.waitForExistence(timeout: 8) { ask.tap() }
        app.buttons["Aperture"].tap()
        app.buttons["f/4"].tap()
        for _ in 0..<4 { log.tap() }
        XCTAssertTrue(app.buttons["Log shot 5"].waitForExistence(timeout: 5) || log.label == "Log shot 5", log.label)
        app.buttons["Undo"].tap()
        XCTAssertEqual(log.label, "Log shot 4")
        shot("4-roll")

        app.buttons["frame-3"].firstMatch.tap()
        let notes = app.descendants(matching: .any)["notes"].firstMatch
        XCTAssertTrue(notes.waitForExistence(timeout: 5))
        notes.tap()
        notes.typeText("From the phone")
        shot("5-frame")
        app.buttons["Save"].tap()

        app.navigationBars.buttons.firstMatch.tap() // back
        let sync = app.buttons["sync"]
        XCTAssertTrue(sync.waitForExistence(timeout: 5))
        expectation(for: NSPredicate(format: "label == 'Synced'"), evaluatedWith: sync)
        waitForExpectations(timeout: 40)
        sync.tap()
        XCTAssertTrue(labelled("Nothing", in: app).waitForExistence(timeout: 5), app.debugDescription)
        shot("6-sync")
        app.buttons["Done"].tap()
        app.buttons["Add film"].tap()
        XCTAssertTrue(app.buttons["Add without a barcode"].waitForExistence(timeout: 5))
        app.buttons["Add without a barcode"].tap()
        shot("7-add-film")
    }
}
