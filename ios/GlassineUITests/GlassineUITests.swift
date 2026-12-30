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

    /// The tabs that aren't open are listed too, so one that can be tapped goes first.
    func labelled(_ text: String, in app: XCUIApplication) -> XCUIElement {
        let all = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).matching(NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.staticText.rawValue]))
        return all.allElementsBoundByIndex.first { $0.isHittable } ?? all.firstMatch
    }

    /// Waits for one that can be tapped, not one in a tab that isn't open.
    func onScreen(_ all: XCUIElementQuery, line: UInt = #line) -> XCUIElement {
        for _ in 0..<16 {
            if let e = all.allElementsBoundByIndex.first(where: { $0.isHittable }) { return e }
            usleep(500_000)
        }
        XCTFail("nothing on screen matches", line: line)
        return all.firstMatch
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

    /// Types something, and again if the field missed it because its screen was still opening. A slow machine can do that.
    func type(_ text: String, into field: XCUIElement, line: UInt = #line) {
        for _ in 0..<3 {
            field.typeText(text)
            let there = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
            if XCTWaiter.wait(for: [there], timeout: 4) == .completed { return }
            field.tap()
            if let was = field.value as? String, was != field.placeholderValue { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: was.count)) }
        }
        XCTFail("\(text) wasn't typed: \(field.debugDescription)", line: line)
    }

    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// A first roll with no computer: add a camera and film, shoot, finish and develop it.
    func useWithoutAComputer(_ app: XCUIApplication) throws {
        tap(app.buttons["Use on this iPhone"], toOpen: app.buttons["Add a camera"], in: app)
        shot("1b-no-cameras")
        let name = app.textFields["gearName"]
        tap(app.buttons["Add a camera"], toOpen: name, in: app)
        name.tap()
        name.typeText("Mamiya 7")
        let format = labelled("Film format", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        format.tap()
        // The form can still be moving for the keyboard, and then it ignores the tap.
        if !app.buttons["120"].waitForExistence(timeout: 4) { format.tap() }
        XCTAssertTrue(app.buttons["120"].waitForExistence(timeout: 8), app.debugDescription)
        app.buttons["120"].firstMatch.tap()
        shot("1c-add-camera")
        app.navigationBars.buttons["Add"].tap()

        XCTAssertTrue(app.buttons["Load film"].waitForExistence(timeout: 8), app.debugDescription)
        tap(app.buttons["Load film"], toOpen: app.buttons["Add film"], in: app)
        shot("1d-no-film")
        tap(app.buttons["Add film"].firstMatch, toOpen: app.buttons["Add without a barcode"], in: app)
        if system.alerts.buttons["Allow"].waitForExistence(timeout: 2) { system.alerts.buttons["Allow"].tap() } // the camera, on a device that has one
        let choose = labelled("Choose", in: app)
        tap(app.buttons["Add without a barcode"], toOpen: choose, in: app)
        let find = app.searchFields.firstMatch
        tap(choose, toOpen: find, in: app)
        shot("1e-film-list")
        find.tap()
        find.typeText("Gold 200")
        tap(labelled("Kodak Gold 200", in: app), toOpen: app.navigationBars["Add film"], in: app)
        reach(app.buttons["Add 1 roll"], in: app)
        onScreen(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Kodak Gold 200, 1 roll'"))).tap()
        let log = app.buttons["logShot"]
        tap(app.navigationBars.buttons["Load"], toOpen: log, in: app)
        let ask = system.alerts.buttons["Allow While Using App"]
        if ask.waitForExistence(timeout: 8) { ask.tap() }
        log.tap()
        log.tap()
        XCTAssertTrue(app.buttons["Log shot 3"].waitForExistence(timeout: 5) || log.label == "Log shot 3", log.label)

        // A long exposure, timed. Only a shutter speed chosen for this shot offers it.
        XCTAssertFalse(app.buttons["longExposure"].exists)
        XCTAssertEqual(app.descendants(matching: .any)["dial-Shutter"].firstMatch.value as? String, "Not set", "nothing is recorded that wasn't chosen")
        let one = app.buttons["1 s"].firstMatch
        tap(app.buttons["Shutter"], toOpen: one, in: app)
        tap(one, toOpen: app.buttons["longExposure"], in: app)
        shot("1f-long-exposure-offer")
        tap(app.buttons["longExposure"], toOpen: app.staticTexts["exposeFor"], in: app)
        shot("1f-long-exposure")
        app.buttons["Start 1 s timer"].tap()
        XCTAssertTrue(app.buttons["Cancel"].waitForExistence(timeout: 3), app.debugDescription)
        shot("1f-timer")
        XCTAssertTrue(app.buttons["logLong"].waitForExistence(timeout: 15), app.debugDescription)
        shot("1f-timer-done")
        tap(app.buttons["logLong"], toOpen: app.buttons["frame-3"].firstMatch, in: app)
        XCTAssertEqual(log.label, "Log shot 4")
        useTheMeter(app)
        finishRoll(app)

        app.bottomBar.buttons["Lab"].tap()
        tap(app.buttons["Developed at home"], toOpen: app.navigationBars.buttons["Save"], in: app)
        app.navigationBars.buttons["Save"].tap()
        let row = app.descendants(matching: .any)["finished-Kodak Gold 200"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5), app.debugDescription)
        shot("1f-lab")
        tap(row, toOpen: app.buttons["frame-2"].firstMatch, in: app)
        shot("1g-finished-roll")
        app.navigationBars["Kodak Gold 200"].buttons.firstMatch.tap() // back, as the tab stays on the roll
        tap(app.buttons["Mark scanned"], toOpen: app.navigationBars["Mark scanned"], in: app)
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Scanned"].waitForExistence(timeout: 5) || app.staticTexts["SCANNED"].exists, app.debugDescription)
        shot("1g-scanned")
        app.bottomBar.buttons["Stats"].tap()
        let used = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Mamiya 7'")).firstMatch
        XCTAssertTrue(app.navigationBars["Stats"].waitForExistence(timeout: 5), app.debugDescription)
        shot("1h-stats")
        for _ in 0..<3 where !used.waitForExistence(timeout: 2) { app.swipeUp() } // off the bottom of a small screen
        XCTAssertTrue(used.exists, app.debugDescription)
        XCTAssertFalse(app.buttons["sync"].exists, "there's nothing to sync with")
        tap(onScreen(app.buttons.matching(identifier: "Settings")), toOpen: app.navigationBars["Settings"], in: app)
        reach(labelled("Computer", in: app), in: app) // off the bottom of a small screen
        XCTAssertTrue(app.buttons["Scan the code"].waitForExistence(timeout: 8), app.debugDescription)
        shot("1i-pair")
        tap(app.navigationBars.buttons["Settings"].firstMatch, toOpen: app.navigationBars["Settings"], in: app)
        reach(app.descendants(matching: .any)["version"].firstMatch, in: app)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", ".*[0-9]+\\.[0-9]+\\.[0-9]+ \\([0-9]+\\)")).firstMatch.exists, app.debugDescription)
    }

    /// The light meter, with a pretend reading. Leaves the roll as it was.
    func useTheMeter(_ app: XCUIApplication) {
        let log = app.buttons["logShot"], dial = app.descendants(matching: .any)["dial"].firstMatch, metered = app.buttons["logMetered"]
        tap(app.buttons["lightMeter"], toOpen: metered, in: app)
        XCTAssertEqual(app.staticTexts["reading"].label, "EV\u{a0}13.0  ·  ISO\u{a0}200")
        XCTAssertEqual(dial.value as? String, "f/8 at 1/250")
        shot("1j-meter")
        let middle = dial.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: -70, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertEqual(dial.value as? String, "f/11 at 1/125")
        for _ in 0..<2 { middle.withOffset(CGVector(dx: -140, dy: 0)).tap() }
        XCTAssertEqual(dial.value as? String, "f/2.8 at 1/2000")
        XCTAssertFalse(metered.isEnabled, "too fast for the camera")
        sleep(1) // the dial slides
        shot("1j-meter-too-bright")
        middle.withOffset(CGVector(dx: 70, dy: 0)).tap()
        app.buttons["Spot"].tap()
        app.buttons["Highlight"].tap()
        XCTAssertEqual(dial.value as? String, "f/4 at 1/250")
        sleep(1) // the dial slides
        shot("1j-meter-spot")
        app.buttons["Whole"].tap()
        XCTAssertEqual(dial.value as? String, "f/4 at 1/1000")
        let more = app.steppers["compensation"].buttons.element(boundBy: 1)
        tap(app.buttons["Adjustments"], toOpen: more, in: app)
        more.tap()
        more.tap()
        shot("1j-meter-adjust")
        app.navigationBars["Adjustments"].buttons["Done"].tap()
        XCTAssertTrue(metered.waitForExistence(timeout: 5))
        XCTAssertEqual(dial.value as? String, "f/4 at 1/500")
        tap(metered, toOpen: app.buttons["undoMetered"], in: app)
        XCTAssertEqual(metered.label, "Log shot 5")
        shot("1j-meter-logged")
        app.buttons["undoMetered"].tap()
        XCTAssertEqual(metered.label, "Log shot 4")
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(2)
        shot("1j-meter-side")
        XCUIDevice.shared.orientation = .portrait
        sleep(2)
        tap(app.buttons["Use settings"], toOpen: log, in: app)
        XCTAssertEqual(app.descendants(matching: .any)["dial-Aperture"].firstMatch.value as? String, "f/4")
        XCTAssertEqual(app.descendants(matching: .any)["dial-Shutter"].firstMatch.value as? String, "1/500")
        XCTAssertEqual(log.label, "Log shot 4")
        shot("1j-metered-roll")
    }

    /// One reading that stays, then readings that follow the light. The pretend light changes after 3 seconds.
    func testMeterOnceOrLive() {
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["METER_EV"] = "13.4,10.4"
        app.launchEnvironment["DEMO"] = "1" // made-up rolls, unless another test left some
        app.launch()
        tap(app.bottomBar.buttons["Cameras"], toOpen: app.buttons["Light meter"], in: app)
        let open = app.buttons["Light meter"], reading = app.staticTexts["reading"], dial = app.descendants(matching: .any)["dial"].firstMatch
        tap(open, toOpen: reading, in: app)
        shot("m1-locked")
        sleep(5)
        XCTAssertEqual(reading.label, "EV\u{a0}13.4  ·  ISO\u{a0}400")
        XCTAssertEqual(dial.value as? String, "f/8 at 1/500")
        app.buttons["Meter again"].tap()
        XCTAssertEqual(reading.label, "EV\u{a0}10.4  ·  ISO\u{a0}400")
        XCTAssertEqual(dial.value as? String, "f/8 at 1/60")
        app.buttons["Spot"].tap()
        app.buttons["Shadow"].tap()
        XCTAssertEqual(dial.value as? String, "f/8 at 1/250")
        sleep(1) // the dial slides
        shot("m2-spot")
        app.buttons["Whole"].tap()

        // Too slow to hold by hand, which it says above the button.
        let middle = dial.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        for _ in 0..<2 { middle.withOffset(CGVector(dx: 140, dy: 0)).tap() }
        XCTAssertEqual(dial.value as? String, "f/32 at 1/4")
        sleep(1) // the dial slides
        shot("m3-advice")

        app.buttons["Live"].tap()
        XCTAssertFalse(app.buttons["Meter again"].exists)
        app.buttons["Close"].tap()
        tap(open, toOpen: reading, in: app)
        XCTAssertTrue(app.buttons["Live"].isSelected, "it's remembered")
        expectation(for: NSPredicate(format: "label == 'EV\u{a0}10.4  ·  ISO\u{a0}400'"), evaluatedWith: reading)
        waitForExpectations(timeout: 10)
        shot("m4-live")
        app.buttons["Once"].tap()
        XCTAssertTrue(app.buttons["Meter again"].waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertEqual(reading.label, "EV\u{a0}10.4  ·  ISO\u{a0}400")
    }

    /// Two rolls in one camera, settings that aren't on the dials, and a shot's time put right. With made-up rolls, so it needs an app nothing else has used.
    func testSeveralFilmBacks() throws {
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["DEMO"] = "1"
        app.launch()
        XCTAssertTrue(app.bottomBar.buttons["Cameras"].waitForExistence(timeout: 20), app.debugDescription)
        app.bottomBar.buttons["Cameras"].tap()
        try XCTSkipUnless(labelled("Mamiya 645", in: app).waitForExistence(timeout: 5), "Another test left its own rolls. Erase the simulator first.")
        let camera = app.descendants(matching: .any)["gear-Mamiya 645"].firstMatch, backs = app.switches["backs"]
        func openGear() {
            tap(app.buttons["Gear"], toOpen: camera, in: app)
            tap(camera, toOpen: app.navigationBars["Mamiya 645"], in: app)
            for _ in 0..<3 where !(backs.exists && backs.isHittable) { app.swipeUp() }
        }
        openGear()
        backs.switches.firstMatch.tap()
        shot("b1-gear")
        app.navigationBars["Mamiya 645"].buttons["Save"].tap()
        tap(app.navigationBars["Gear"].buttons["Done"], toOpen: app.buttons["Load a back"], in: app)

        // A second roll, loaded with the first one still in.
        tap(app.buttons["Load a back"], toOpen: app.navigationBars["Load back B"], in: app)
        // The tabs that aren't open list this film too, behind the sheet.
        let films = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Kodak Ektar 100'"))
        var film: XCUIElement?
        for _ in 0..<5 where film == nil { sleep(1); film = films.allElementsBoundByIndex.last { $0.isHittable } }
        try XCTUnwrap(film, app.debugDescription).tap()
        for _ in 0..<3 where !app.datePickers["loadedOn"].exists { app.swipeUp() }
        XCTAssertTrue(app.datePickers["loadedOn"].exists, app.debugDescription)
        shot("b2-load")
        let log = app.buttons["logShot"]
        tap(app.navigationBars.buttons["Load"], toOpen: log, in: app)
        let ask = system.alerts.buttons["Allow While Using App"]
        if ask.waitForExistence(timeout: 4) { ask.tap() }
        XCTAssertEqual(log.label, "Log shot 1 on back B")

        // A speed the dial doesn't have.
        let field = app.textFields["otherValue"], dial = app.descendants(matching: .any)["dial-Shutter"].firstMatch
        let other = app.buttons["Other\u{2026}"].firstMatch
        tap(app.buttons["Shutter"], toOpen: other, in: app)
        tap(other, toOpen: field, in: app)
        type("fast", into: field)
        app.buttons["Use"].tap()
        XCTAssertTrue(app.staticTexts["Type a speed such as 1/50, or seconds such as 3."].waitForExistence(timeout: 3), app.debugDescription)
        shot("b3-other")
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4))
        type("1/50", into: field)
        app.buttons["Use"].tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        XCTAssertEqual(dial.value as? String, "1/50")
        log.tap()
        XCTAssertEqual(log.label, "Log shot 2 on back B")
        shot("b4-back-b")

        app.buttons["back-A"].tap()
        XCTAssertEqual(log.label, "Log shot 7 on back A")
        XCTAssertNotEqual(dial.value as? String, "1/50", "each back keeps its own settings")
        shot("b5-back-a")
        app.buttons["back-B"].tap()
        XCTAssertEqual(dial.value as? String, "1/50")

        // A filter stays on, and a flash comes off after its shot.
        let extras = app.buttons["extras"].firstMatch, done = app.navigationBars.buttons["Done"].firstMatch
        XCTAssertEqual(extras.value as? String, "None")
        tap(extras, toOpen: app.buttons["extra-Yellow"], in: app)
        app.buttons["extra-Yellow"].tap()
        XCTAssertTrue(app.segmentedControls["stay-Yellow"].buttons["Until I take it off"].isSelected, app.debugDescription)
        shot("b9-extras")
        reach(app.buttons["extra-Flash"], in: app)
        let power = app.textFields["flashPower"]
        reach(power, in: app)
        type("1/4", into: power)
        power.typeText("\n")
        XCTAssertTrue(app.segmentedControls["stay-Flash"].buttons["One shot"].isSelected, app.debugDescription)
        let new = app.textFields["newExtra"]
        reach(new, in: app)
        type("85B", into: new)
        // The buttons come into view by themselves.
        let add = app.buttons["addFilter"], seen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND hittable == true"), object: add)
        XCTAssertEqual(XCTWaiter.wait(for: [seen], timeout: 8), .completed, app.debugDescription)
        shot("b10-extras-typing")
        new.typeText("\n") // the keyboard's tick adds it too
        XCTAssertTrue(app.buttons["extra-85B"].waitForExistence(timeout: 5), app.debugDescription)
        shot("b10-extras-end")
        done.tap()
        XCTAssertTrue(done.waitForNonExistence(timeout: 5))
        XCTAssertEqual(extras.value as? String, "Yellow, Flash 1/4, 85B")
        shot("b11-on")
        log.tap()
        XCTAssertEqual(extras.value as? String, "Yellow, 85B")
        XCTAssertTrue(labelled("Flash 1/4 is off again.", in: app).exists, app.debugDescription)
        shot("b12-off-again")
        app.buttons["Undo"].firstMatch.tap()
        XCTAssertEqual(extras.value as? String, "Yellow, Flash 1/4, 85B", "taking the shot back puts it back on")
        log.tap()

        // With large text the first shot can be behind the controls.
        let first = app.buttons["frame-1"].firstMatch, second = app.buttons["frame-2"].firstMatch
        for _ in 0..<4 where first.frame.maxY > extras.frame.minY {
            let from = second.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -100)), withVelocity: .slow, thenHoldForDuration: 0.2)
        }

        let taken = app.datePickers["taken"]
        tap(app.buttons["frame-1"].firstMatch, toOpen: app.navigationBars["Frame 1"], in: app)
        // Short drags inside the form. On an iPad it's in a window lower than the screen, and a swipe goes past.
        let form = app.collectionViews.containing(.textField, identifier: "focus").firstMatch.frame
        let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: form.minX + 40, dy: form.midY + 60)) // on the cards, not in the margin beside them
        func drag() { from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -140)), withVelocity: .slow, thenHoldForDuration: 0.2) }
        for _ in 0..<10 where !(taken.exists && taken.isHittable) { drag() }
        XCTAssertTrue(taken.exists, app.debugDescription)
        shot("b6-taken")
        // The map mustn't get in the way of scrolling, so one drag starts on it.
        let map = app.descendants(matching: .any)["frameMap"].firstMatch
        for _ in 0..<14 where !(map.exists && map.isHittable && map.frame.midY < form.maxY - 40) { drag() }
        XCTAssertTrue(map.exists, app.debugDescription)
        let mapTop = map.frame.minY, middle = map.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -100)), withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertTrue(!map.exists || map.frame.minY < mapTop - 40, "a drag on the map scrolls the page")
        for _ in 0..<14 where !app.buttons["choosePhoto"].exists { drag() }
        XCTAssertTrue(app.buttons["choosePhoto"].exists, app.debugDescription)
        if app.navigationBars.buttons["Cancel"].exists { app.navigationBars.buttons["Cancel"].firstMatch.tap() }

        // Turning it off would leave a roll with nowhere to be.
        if UIDevice.current.userInterfaceIdiom == .phone { app.navigationBars["Mamiya 645"].buttons.firstMatch.tap() }
        XCTAssertTrue(app.buttons["open-back-A"].waitForExistence(timeout: 5), app.debugDescription)
        shot("b7-cameras")
        openGear()
        backs.switches.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Finish or take out the other rolls first."].waitForExistence(timeout: 3), app.debugDescription)
        XCTAssertEqual(backs.value as? String, "1")
        shot("b8-refused")
    }

    /// The loading screen, slowed down, then skipped with a tap. Then each tab, on an iPhone or an iPad.
    /// Its name puts it after testLogARollAndSyncIt, which needs an app without made-up rolls. So it has to work with the rolls and settings that leaves.
    func testTabsAndLoading() {
        let app = XCUIApplication()
        app.launchEnvironment["DEMO"] = "1"
        app.launchEnvironment["LOADING"] = "20"
        app.launch()
        let loading = app.descendants(matching: .any)["loading"].firstMatch
        XCTAssertTrue(loading.waitForExistence(timeout: 15), app.debugDescription)
        sleep(8)
        shot("l1-loading")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).tap()
        XCTAssertTrue(loading.waitForNonExistence(timeout: 3), "a tap skips it")
        XCTAssertTrue(app.bottomBar.buttons["Cameras"].waitForExistence(timeout: 5), app.debugDescription)
        shot("l2-open")
        for tab in ["Stock", "Lab", "Stats", "Cameras"] {
            let b = app.bottomBar.buttons[tab]
            XCTAssertTrue(b.waitForExistence(timeout: 5), app.debugDescription)
            b.tap()
            XCTAssertTrue(app.navigationBars[tab].waitForExistence(timeout: 5), app.debugDescription)
            XCTAssertTrue(b.isSelected)
            sleep(1)
            shot("l3-\(tab.lowercased())")
        }
        // Tapping the open tab goes back to its first screen.
        guard UIDevice.current.userInterfaceIdiom == .phone else { return }
        app.bottomBar.buttons["Stock"].tap()
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'stock-'"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        for _ in 0..<4 where !rows.firstMatch.isHittable { app.swipeUp() } // off the bottom of a small screen
        rows.firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Stock"].buttons["Stock"].waitForExistence(timeout: 5) || app.navigationBars.buttons["Stock"].waitForExistence(timeout: 5), app.debugDescription)
        app.bottomBar.buttons["Stock"].tap()
        XCTAssertTrue(app.navigationBars["Stock"].waitForExistence(timeout: 5), app.debugDescription)
    }

    func finishRoll(_ app: XCUIApplication) {
        tap(app.navigationBars.buttons["Finish roll"], toOpen: app.staticTexts["Finish this roll?"], in: app)
        shot("finish")
        let bar = app.navigationBars.firstMatch.frame // the dialog's button has the same name as the one in the bar
        guard let finish = app.buttons.matching(identifier: "Finish roll").allElementsBoundByIndex.first(where: { !bar.intersects($0.frame) }) else { return XCTFail(app.debugDescription) }
        finish.tap()
        XCTAssertTrue(app.bottomBar.buttons["Lab"].waitForExistence(timeout: 5), app.debugDescription)
    }

    func testLogARollAndSyncIt() throws {
        let link = try XCTUnwrap(ProcessInfo.processInfo.environment["PAIR_URL"], "Start scripts/ios-test-server.js first")
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["METER_EV"] = "13"
        app.launch()
        XCTAssertTrue(app.buttons["Use on this iPhone"].waitForExistence(timeout: 20))
        shot("1-welcome")
        try useWithoutAComputer(app)
        app.terminate()

        app.launchEnvironment["PAIR_URL"] = link
        app.launch()
        if system.alerts.buttons["Allow"].waitForExistence(timeout: 5) { system.alerts.buttons["Allow"].tap() }
        XCTAssertTrue(app.staticTexts["Leica M4"].waitForExistence(timeout: 40), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Mamiya 7"].exists, "what was added before pairing is still here")
        shot("2-cameras")

        // An empty camera: load film, then log.
        app.buttons["Load film"].firstMatch.tap()
        onScreen(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ilford HP5 Plus, ' AND NOT identifier BEGINSWITH 'stock-'"))).tap()
        shot("3-load")
        app.navigationBars.buttons["Load"].tap()
        let log = app.buttons["logShot"]
        XCTAssertTrue(log.waitForExistence(timeout: 10))
        let aperture = app.descendants(matching: .any)["dial-Aperture"].firstMatch
        XCTAssertEqual(aperture.value as? String, "Not set", "opening a new roll sets nothing")
        aperture.swipeLeft()
        XCTAssertNotEqual(aperture.value as? String, "Not set", "dragging the dial sets the aperture")
        app.buttons["Aperture"].tap()
        app.buttons["f/4"].tap()
        XCTAssertEqual(aperture.value as? String, "f/4")
        for _ in 0..<4 { log.tap() }
        XCTAssertTrue(app.buttons["Log shot 5"].waitForExistence(timeout: 5) || log.label == "Log shot 5", log.label)
        app.buttons["Undo"].tap()
        XCTAssertEqual(log.label, "Log shot 4")

        // The line is still on f/4 now that the dash has gone from the scale: one stop along is f/5.6.
        let line = aperture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        line.press(forDuration: 0.05, thenDragTo: line.withOffset(CGVector(dx: -72, dy: 0)), withVelocity: 100, thenHoldForDuration: 0.3)
        sleep(1)
        XCTAssertEqual(aperture.value as? String, "f/5.6")
        app.buttons["Aperture"].tap()
        app.buttons["f/4"].tap()
        XCTAssertEqual(aperture.value as? String, "f/4")

        // A swipe deletes one too. Slowly, because a fast one deletes it without showing the button.
        log.tap()
        let last = app.buttons["frame-4"].firstMatch, delete = app.buttons["Delete"]
        XCTAssertTrue(last.waitForExistence(timeout: 5), app.debugDescription)
        let end = last.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        end.press(forDuration: 0.05, thenDragTo: end.withOffset(CGVector(dx: -110, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.1)
        XCTAssertTrue(delete.waitForExistence(timeout: 5) && delete.isHittable, app.debugDescription)
        shot("4-delete")
        delete.tap()
        XCTAssertTrue(last.waitForNonExistence(timeout: 5), app.debugDescription)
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
        for _ in 0..<4 where !map.waitForExistence(timeout: 5) { app.swipeUp() } // off the bottom of a small screen
        XCTAssertTrue(map.exists, app.debugDescription)
        sleep(4) // for the map's pictures
        shot("5-map")

        // Move it: slide the map, then find a place.
        let spot = app.staticTexts["spot"]
        reach(app.buttons["changeLocation"], in: app)
        XCTAssertTrue(spot.waitForExistence(timeout: 8), app.debugDescription)
        let before = spot.label
        sleep(3) // for the map's pictures
        shot("5-move")
        let middle = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: -60, dy: 60)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertNotEqual(spot.label, before, "sliding the map moves the shot")
        let moved = spot.label
        app.buttons["Same as frame 2"].tap()
        XCTAssertNotEqual(spot.label, moved)
        let find = app.textFields["findPlace"]
        find.tap()
        find.typeText("Flinders Street Station")
        if app.buttons["place"].firstMatch.waitForExistence(timeout: 15) { // needs the internet
            shot("5-find")
            let finder = app.descendants(matching: .any)["spotMap"].firstMatch.frame
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == '2' OR label == 'Frame 2'")).allElementsBoundByIndex.contains { abs($0.frame.midX - finder.midX) < 3 && abs($0.frame.midY - finder.midY) < 3 }, "the keyboard doesn't move the map under the viewfinder")
            app.buttons["place"].firstMatch.tap()
            sleep(3)
            shot("5-found")
        } else { find.typeText("\n") }
        middle.press(forDuration: 0.1, thenDragTo: middle.withOffset(CGVector(dx: 60, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        tap(app.navigationBars.buttons["Done"], toOpen: app.navigationBars["Frame 3"], in: app)
        for _ in 0..<4 where !labelled("Save to keep it", in: app).waitForExistence(timeout: 5) { app.swipeUp(velocity: .slow) } // off the bottom of a big screen too
        XCTAssertTrue(labelled("Save to keep it", in: app).exists, app.debugDescription)
        shot("5-moved")
        reach(notes, in: app)
        notes.typeText("From the phone")
        shot("5-frame")
        app.buttons["Save"].tap()

        app.navigationBars.buttons.firstMatch.tap() // back
        let sync = onScreen(app.buttons.matching(identifier: "sync"))
        expectation(for: NSPredicate(format: "label == 'Synced'"), evaluatedWith: sync)
        waitForExpectations(timeout: 40)
        sync.tap()
        XCTAssertTrue(labelled("Nothing", in: app).waitForExistence(timeout: 5), app.debugDescription)
        shot("6-sync")
        app.buttons["Done"].tap()

        // Stock: move one of the two rolls left, then buy more.
        app.bottomBar.buttons["Stock"].tap()
        // It's also listed under Running low, where tapping the name does nothing.
        let hp5 = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'stock-' AND label CONTAINS 'Ilford HP5 Plus'")).firstMatch
        XCTAssertTrue(app.navigationBars["Stock"].waitForExistence(timeout: 5), app.debugDescription)
        shot("7-stock")
        for _ in 0..<4 where !(hp5.waitForExistence(timeout: 2) && hp5.isHittable) { app.swipeUp() } // off the bottom of a small screen
        XCTAssertTrue(hp5.exists, app.debugDescription)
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
        app.bottomBar.buttons["Cameras"].tap()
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
        XCTAssertFalse(app.buttons["Add gear"].exists, "paired, gear is added on the computer")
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
        app.bottomBar.buttons["Cameras"].tap()
        tap(labelled("Leica M4", in: app), toOpen: app.navigationBars.buttons["Finish roll"], in: app)
        finishRoll(app)
        app.bottomBar.buttons["Lab"].tap()
        XCTAssertTrue(app.buttons["Send to lab"].waitForExistence(timeout: 5), app.debugDescription)
        shot("13-lab")
        tap(app.buttons["Send to lab"], toOpen: app.textFields["lab"], in: app)
        app.navigationBars.buttons["Save"].tap() // the lab used last is filled in
        XCTAssertTrue(app.buttons["Mark developed"].waitForExistence(timeout: 5), app.debugDescription)

        // A finished roll still opens, to correct a shot.
        let row = app.descendants(matching: .any)["finished-Ilford HP5 Plus"].firstMatch
        tap(row, toOpen: app.buttons["frame-1"].firstMatch, in: app)
        shot("13-finished-roll")
        tap(app.buttons["frame-1"].firstMatch, toOpen: app.navigationBars["Frame 1"], in: app)
        reach(app.buttons["changeLocation"], in: app)
        XCTAssertTrue(spot.waitForExistence(timeout: 8), app.debugDescription)
        tap(app.buttons["Remove the location"], toOpen: labelled("No location saved", in: app), in: app)
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.buttons["frame-1"].firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        app.navigationBars["Ilford HP5 Plus"].buttons.firstMatch.tap()

        app.bottomBar.buttons["Stats"].tap()
        for _ in 0..<4 where !labelled("Cost per frame", in: app).waitForExistence(timeout: 4) { app.swipeUp() } // off the bottom of a small screen
        XCTAssertTrue(labelled("Cost per frame", in: app).exists, app.debugDescription)
        expectation(for: NSPredicate(format: "label == 'Synced'"), evaluatedWith: app.buttons["sync"].firstMatch)
        waitForExpectations(timeout: 40)
        shot("14-stats")

        tap(onScreen(app.buttons.matching(identifier: "Settings")), toOpen: app.navigationBars["Settings"], in: app)
        shot("15-settings")
        labelled("Appearance", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        tap(app.buttons["Dark"], toOpen: labelled("Appearance, Dark", in: app), in: app)
        shot("16-settings-dark")
        labelled("Open on", in: app).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Stock"].firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        app.buttons.matching(identifier: "Stock").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        app.switches["Save location with shots"].switches.firstMatch.tap()
        reach(labelled("Computer", in: app), in: app)
        XCTAssertTrue(app.navigationBars["Sync"].waitForExistence(timeout: 8), app.debugDescription)
        shot("17-settings-sync")

        // The choices are still there after a restart.
        app.terminate()
        app.launchEnvironment["PAIR_URL"] = nil
        app.launch()
        XCTAssertTrue(app.navigationBars["Stock"].waitForExistence(timeout: 20), app.debugDescription)
        shot("18-opens-on-stock")
        tap(onScreen(app.buttons.matching(identifier: "Settings")), toOpen: app.navigationBars["Settings"], in: app)
        XCTAssertEqual(app.switches["Save location with shots"].value as? String, "0")
        reach(app.buttons["Export as a spreadsheet (CSV)"], in: app)
        XCTAssertTrue(app.otherElements["ActivityListView"].waitForExistence(timeout: 15), app.debugDescription)
        sleep(2)
        shot("19-export")
    }
}

extension XCUIApplication {
    /// The app's own bar along the bottom. It isn't Apple's, so `tabBars` doesn't find it.
    var bottomBar: XCUIElement { otherElements["tabs"] }
}
