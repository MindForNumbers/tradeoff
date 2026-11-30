import XCTest

/// The Check tab's paste button, tapped for real. SwiftUI delivers the pasted text off the main
/// thread; an action isolated to the main actor trapped there (_dispatch_assert_queue_fail).
/// Uses demo data (-TradeOffDemo: nothing is read from or written to Firestore) and the live
/// demo store page, which has JSON-LD.
final class CheckPasteUITests: XCTestCase {
    static let demoLink = "https://opportunity-cost-fe9d6.web.app/demo-store/product.html"

    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testPastingADemoLinkReadsThePage() {
        UIPasteboard.general.string = Self.demoLink
        let app = XCUIApplication()
        app.launchArguments = ["-TradeOffDemo", "-TradeOffCheck"]
        app.launch()

        let paste = app.buttons["Paste"]
        XCTAssertTrue(paste.waitForExistence(timeout: 15), "the paste button is on the Check tab")
        paste.tap()

        let item = app.textFields["check.item"]
        let read = expectation(for: NSPredicate(format: "value == %@", "Aurora Wireless Earbuds"), evaluatedWith: item)
        wait(for: [read], timeout: 30)
        XCTAssertEqual(app.textFields["check.price"].value as? String, "249.99")
        XCTAssertEqual(app.state, .runningForeground, "still running after the paste")
    }

    @MainActor
    func testReadThePageButton() {
        let app = XCUIApplication()
        app.launchArguments = ["-TradeOffDemo", "-TradeOffCheck"]
        app.launch()

        let link = app.textFields["check.link"]
        XCTAssertTrue(link.waitForExistence(timeout: 15))
        link.tap()
        link.typeText(Self.demoLink)
        app.buttons["Read the page"].tap()

        let item = app.textFields["check.item"]
        let read = expectation(for: NSPredicate(format: "value == %@", "Aurora Wireless Earbuds"), evaluatedWith: item)
        wait(for: [read], timeout: 30)
        XCTAssertEqual(app.state, .runningForeground)
    }
}
