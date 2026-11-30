import XCTest

/// M4: the always-on card and the "Make TradeOff always on" screen, in the real app.
final class AlwaysOnUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    /// Home's card and the account menu both open the setup screen.
    func testOnboardingIsReachableFromHomeAndTheMenu() {
        let app = XCUIApplication()
        app.launchArguments = ["-TradeOffDemo"]
        app.launch()
        app.buttons["home.alwaysOn"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Make TradeOff always on"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["alwaysOn.openShortcuts"].exists || app.buttons["Open Shortcuts"].exists)
        app.buttons["Done"].tap()
        app.buttons["Account menu"].tap()
        app.buttons["Make TradeOff always on"].tap()
        XCTAssertTrue(app.staticTexts["Why a shortcut?"].waitForExistence(timeout: 5))
    }

    /// "Check a purchase" lands on the Check tab with "Back to Amazon".
    func testCheckAPurchaseOffersTheWayBack() {
        let app = XCUIApplication()
        app.launchArguments = ["-TradeOffDemo", "-TradeOffFromApp", "amazon"]
        app.launch()
        XCTAssertTrue(app.buttons["check.backToApp"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["check.backToApp"].label.contains("Back to Amazon"))
    }
}
