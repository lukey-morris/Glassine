import XCTest

/// The App Store screenshots, from a made-up library (Glassine/Demo.swift). Runs only with TEST_RUNNER_STORE_SHOTS=1,
/// on a simulator without the app installed, so it can't touch anyone's data.
final class StoreScreenshots: XCTestCase {
    private let pad = UIDevice.current.userInterfaceIdiom == .pad
    override func setUp() {
        continueAfterFailure = false
        if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    }
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    func testTakeThem() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["STORE_SHOTS"] == "1", "Only for making App Store screenshots")
        let app = XCUIApplication()
        app.launchEnvironment["LOADING"] = "0"
        app.launchEnvironment["DEMO"] = "1"
        app.launchArguments += ["-AppleLanguages", "(en-AU)", "-AppleLocale", "en_AU"]
        app.launch()
        let cameras = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Nikon FM2'"))
        XCTAssertTrue(cameras.firstMatch.waitForExistence(timeout: 20), app.debugDescription)
        // Not one in a tab that isn't open: the iPad lists those too.
        let camera = try XCTUnwrap(cameras.allElementsBoundByIndex.first { $0.isHittable }, app.debugDescription)
        shot("2-cameras")

        camera.tap()
        let ask = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow While Using App"]
        if ask.waitForExistence(timeout: 8) { ask.tap() }
        XCTAssertTrue(app.buttons["logShot"].waitForExistence(timeout: 10), app.debugDescription)
        sleep(1)
        shot("1-log")

        app.buttons["frame-14"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["frameMap"].firstMatch.waitForExistence(timeout: 8), app.debugDescription)
        sleep(30) // for the map's pictures, slow to come on a new simulator
        shot("4-frame")
        if !pad { // the iPad shows them side by side
            app.navigationBars.buttons["Cancel"].tap()
            app.navigationBars.buttons.firstMatch.tap()
        }

        for (tab, name) in [("Stock", "3-stock"), ("Lab", "5-lab"), ("Stats", "6-stats")] {
            XCTAssertTrue(app.buttons[tab].firstMatch.waitForExistence(timeout: 8), app.debugDescription)
            let button = app.buttons.matching(NSPredicate(format: "label == %@", tab)).allElementsBoundByIndex.first { $0.isHittable }
            XCTAssertNotNil(button, app.debugDescription)
            button?.tap()
            sleep(2)
            shot(name)
        }
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
