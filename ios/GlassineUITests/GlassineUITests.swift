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

    /// Taps until what should open is there. The simulator on GitHub sometimes drops a tap; "Tapped again" in the log shows when.
    func tap(_ e: XCUIElement, toOpen opened: XCUIElement, in app: XCUIApplication, line: UInt = #line) {
        e.tap()
        if opened.waitForExistence(timeout: 8) { return }
        XCTContext.runActivity(named: "Tapped again on line \(line)") { _ in if e.exists && e.isHittable { e.tap() } }
        XCTAssertTrue(opened.waitForExistence(timeout: 8), app.debugDescription, line: line)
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

        // A double exposure: a second one on frame 3, not a fourth frame.
        tap(app.buttons["Another exposure on frame 3"], toOpen: app.navigationBars.buttons["Add"], in: app)
        shot("4-double")
        app.navigationBars.buttons["Add"].tap()
        XCTAssertTrue(labelled("2 exposures", in: app).waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertEqual(log.label, "Log shot 4")

        app.buttons["frame-3"].firstMatch.tap()
        let notes = app.descendants(matching: .any)["notes"].firstMatch
        XCTAssertTrue(app.navigationBars["Frame 3"].waitForExistence(timeout: 5), app.debugDescription)
        let map = app.descendants(matching: .any)["frameMap"].firstMatch
        XCTAssertTrue(map.waitForExistence(timeout: 5), app.debugDescription)
        sleep(4) // for the map's pictures
        shot("5-map")
        reach(notes, in: app)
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
        let lot = app.buttons["Move or edit"].firstMatch
        tap(hp5, toOpen: lot, in: app)
        tap(lot, toOpen: app.steppers.firstMatch, in: app)
        app.steppers.firstMatch.buttons.element(boundBy: 0).tap() // one roll fewer
        // The row takes the tap, not its label.
        labelled("Kept in", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Freezer"].waitForExistence(timeout: 8), app.debugDescription)
        app.buttons["Freezer"].firstMatch.tap()
        shot("8-move")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(labelled("Freezer", in: app).waitForExistence(timeout: 5), app.debugDescription)
        tap(app.buttons["Add more"], toOpen: app.navigationBars["Add film"], in: app)
        shot("9-add-film")
        reach(app.buttons["Add 1 roll"], in: app)

        // Load a roll from stock into the other camera, take it out again unused, then archive that camera.
        tap(app.buttons["Load in camera"].firstMatch, toOpen: app.navigationBars.buttons["Load"], in: app)
        shot("10-load-from-stock")
        app.navigationBars.buttons["Load"].tap()
        app.tabBars.buttons["Cameras"].tap()
        let xa = labelled("Olympus XA", in: app)
        XCTAssertTrue(xa.waitForExistence(timeout: 5), app.debugDescription)
        tap(xa, toOpen: app.buttons["More"], in: app)
        tap(app.buttons["More"], toOpen: app.buttons["Take out of the camera"], in: app)
        tap(app.buttons["Take out of the camera"], toOpen: app.navigationBars.buttons["Take out"], in: app)
        shot("11-take-out")
        app.navigationBars.buttons["Take out"].tap()
        XCTAssertTrue(app.buttons["Gear"].waitForExistence(timeout: 10), app.debugDescription)
        tap(app.buttons["Gear"], toOpen: app.navigationBars["Gear"], in: app)
        shot("12-gear")
        let serial = app.textFields["serial"]
        tap(app.buttons["gear-Olympus XA"].firstMatch, toOpen: serial, in: app)
        serial.tap()
        serial.typeText("A123")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(labelled("A123", in: app).waitForExistence(timeout: 5), app.debugDescription)
        tap(app.buttons["gear-Olympus XA"].firstMatch, toOpen: app.buttons["Archive"], in: app)
        app.buttons["Archive"].tap()
        XCTAssertTrue(app.staticTexts["Archived"].waitForExistence(timeout: 5) || app.staticTexts["ARCHIVED"].exists, app.debugDescription)
        app.navigationBars.buttons["Done"].tap()

        // Finish the roll and send it to the lab.
        app.tabBars.buttons["Cameras"].tap()
        tap(labelled("Leica M4", in: app), toOpen: app.navigationBars.buttons["Finish roll"], in: app)
        tap(app.navigationBars.buttons["Finish roll"], toOpen: app.staticTexts["Finish this roll?"], in: app)
        shot("12b-finish")
        let bar = app.navigationBars.firstMatch.frame // the dialog's button has the same name as the one in the bar
        let finish = app.buttons.matching(identifier: "Finish roll").allElementsBoundByIndex.first { !bar.intersects($0.frame) }
        try XCTUnwrap(finish, app.debugDescription).tap()
        XCTAssertTrue(app.tabBars.buttons["Lab"].waitForExistence(timeout: 5), app.debugDescription)
        app.tabBars.buttons["Lab"].tap()
        XCTAssertTrue(app.buttons["Send to lab"].waitForExistence(timeout: 5), app.debugDescription)
        shot("13-lab")
        tap(app.buttons["Send to lab"], toOpen: app.textFields["lab"], in: app)
        app.navigationBars.buttons["Save"].tap() // the lab used last is filled in
        XCTAssertTrue(app.buttons["Mark developed"].waitForExistence(timeout: 5), app.debugDescription)

        app.tabBars.buttons["Stats"].tap()
        XCTAssertTrue(labelled("Cost per frame", in: app).waitForExistence(timeout: 10), app.debugDescription)
        expectation(for: NSPredicate(format: "label == 'Synced'"), evaluatedWith: app.buttons["sync"].firstMatch)
        waitForExpectations(timeout: 40)
        shot("14-stats")

        tap(app.buttons["Settings"].firstMatch, toOpen: app.navigationBars["Settings"], in: app)
        shot("15-settings")
        labelled("Appearance", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        tap(app.buttons["Dark"], toOpen: labelled("Appearance, Dark", in: app), in: app)
        shot("16-settings-dark")
        labelled("Open on", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Stock"].firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        app.buttons.matching(identifier: "Stock").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        app.switches["Save location with shots"].switches.firstMatch.tap()
        tap(labelled("Computer", in: app), toOpen: app.navigationBars["Sync"], in: app)
        shot("17-settings-sync")

        // The choices are still there after a restart.
        app.terminate()
        app.launchEnvironment["PAIR_URL"] = nil
        app.launch()
        XCTAssertTrue(app.navigationBars["Stock"].waitForExistence(timeout: 20), app.debugDescription)
        shot("18-opens-on-stock")
        tap(app.buttons["Settings"].firstMatch, toOpen: app.navigationBars["Settings"], in: app)
        XCTAssertEqual(app.switches["Save location with shots"].value as? String, "0")
    }
}
