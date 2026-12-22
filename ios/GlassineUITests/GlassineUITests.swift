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

    /// Taps something further down a list or form, scrolling to it first.
    func reach(_ e: XCUIElement, in app: XCUIApplication, line: UInt = #line) {
        for _ in 0..<4 where !(e.exists && e.isHittable) { app.swipeUp() }
        XCTAssertTrue(e.exists, app.debugDescription, line: line)
        e.tap()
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

        // Stock: move one of the two rolls left, then buy more.
        app.tabBars.buttons["Stock"].tap()
        // It's also listed under Running low, where tapping the name does nothing.
        let hp5 = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'stock-' AND label CONTAINS 'Ilford HP5 Plus'")).firstMatch
        XCTAssertTrue(hp5.waitForExistence(timeout: 5), app.debugDescription)
        shot("7-stock")
        hp5.tap()
        let lot = app.buttons["Move or edit"].firstMatch
        XCTAssertTrue(lot.waitForExistence(timeout: 5), app.debugDescription)
        lot.tap()
        XCTAssertTrue(app.steppers.firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        app.steppers.firstMatch.buttons.element(boundBy: 0).tap() // one roll fewer
        labelled("Kept in", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() // the row takes the tap, not its label
        XCTAssertTrue(app.buttons["Freezer"].waitForExistence(timeout: 5), app.debugDescription)
        app.buttons["Freezer"].firstMatch.tap()
        shot("8-move")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(labelled("Freezer", in: app).waitForExistence(timeout: 5), app.debugDescription)
        app.buttons["Add more"].tap()
        XCTAssertTrue(app.navigationBars["Add film"].waitForExistence(timeout: 5), app.debugDescription)
        shot("9-add-film")
        reach(app.buttons["Add 1 roll"], in: app)

        // Load a roll from stock into the other camera, take it out again unused, then archive that camera.
        app.buttons["Load in camera"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars.buttons["Load"].waitForExistence(timeout: 5), app.debugDescription)
        shot("10-load-from-stock")
        app.navigationBars.buttons["Load"].tap()
        app.tabBars.buttons["Cameras"].tap()
        let xa = labelled("Olympus XA", in: app)
        XCTAssertTrue(xa.waitForExistence(timeout: 5), app.debugDescription)
        xa.tap()
        XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 5), app.debugDescription)
        app.buttons["More"].tap()
        app.buttons["Take out of the camera"].tap()
        XCTAssertTrue(app.navigationBars.buttons["Take out"].waitForExistence(timeout: 5), app.debugDescription)
        shot("11-take-out")
        app.navigationBars.buttons["Take out"].tap()
        XCTAssertTrue(app.buttons["Gear"].waitForExistence(timeout: 10), app.debugDescription)
        app.buttons["Gear"].tap()
        XCTAssertTrue(app.navigationBars["Gear"].waitForExistence(timeout: 5), app.debugDescription)
        shot("12-gear")
        app.buttons["gear-Olympus XA"].firstMatch.tap()
        let serial = app.textFields["serial"]
        XCTAssertTrue(serial.waitForExistence(timeout: 5), app.debugDescription)
        serial.tap()
        serial.typeText("A123")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(labelled("A123", in: app).waitForExistence(timeout: 5), app.debugDescription)
        labelled("A123", in: app).tap()
        XCTAssertTrue(app.buttons["Archive"].waitForExistence(timeout: 5), app.debugDescription)
        app.buttons["Archive"].tap()
        XCTAssertTrue(app.staticTexts["Archived"].waitForExistence(timeout: 5) || app.staticTexts["ARCHIVED"].exists, app.debugDescription)
        app.navigationBars.buttons["Done"].tap()

        // Finish the roll and send it to the lab.
        app.tabBars.buttons["Cameras"].tap()
        labelled("Leica M4", in: app).tap()
        app.navigationBars.buttons["Finish roll"].tap()
        XCTAssertTrue(app.staticTexts["Finish this roll?"].waitForExistence(timeout: 5), app.debugDescription)
        let bar = app.navigationBars.firstMatch.frame // the dialog's button has the same name as the one in the bar
        let finish = app.buttons.matching(identifier: "Finish roll").allElementsBoundByIndex.first { !bar.intersects($0.frame) }
        try XCTUnwrap(finish, app.debugDescription).tap()
        XCTAssertTrue(app.tabBars.buttons["Lab"].waitForExistence(timeout: 5), app.debugDescription)
        app.tabBars.buttons["Lab"].tap()
        XCTAssertTrue(app.buttons["Send to lab"].waitForExistence(timeout: 5), app.debugDescription)
        shot("13-lab")
        app.buttons["Send to lab"].tap()
        let lab = app.textFields["lab"]
        XCTAssertTrue(lab.waitForExistence(timeout: 5), app.debugDescription)
        app.navigationBars.buttons["Save"].tap() // the lab used last is filled in
        XCTAssertTrue(app.buttons["Mark developed"].waitForExistence(timeout: 5), app.debugDescription)

        app.tabBars.buttons["Stats"].tap()
        XCTAssertTrue(labelled("Cost per frame", in: app).waitForExistence(timeout: 10), app.debugDescription)
        expectation(for: NSPredicate(format: "label == 'Synced'"), evaluatedWith: app.buttons["sync"].firstMatch)
        waitForExpectations(timeout: 40)
        shot("14-stats")
    }
}
