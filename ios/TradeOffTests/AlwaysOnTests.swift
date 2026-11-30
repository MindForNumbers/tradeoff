import Foundation
import Testing
@testable import TradeOff

// M4: the always-on card's trigger rules, its text, the "Still want it?" reminders and the
// iPhone wording.

private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
private func freshStore() -> AlwaysOnStore {
    AlwaysOnStore(defaults: UserDefaults(suiteName: "tradeoff-tests-\(UUID().uuidString)")!)
}
private func goal(_ name: String, _ target: Double, _ current: Double, id: String? = nil) -> Goal {
    Goal(id: id ?? name, name: name, type: "savings", target: target, current: current, createdAt: nil)
}

@Suite("Always-on trigger")
struct AlwaysOnTriggerTests {
    @Test func atMostOncePerAppPer30Minutes() {
        let store = freshStore()
        #expect(store.admit("amazon", now: t0) == .show)
        #expect(store.admit("amazon", now: t0 + 60) == .shownRecently)
        #expect(store.admit("amazon", now: t0 + 29 * 60) == .shownRecently)
        // Each app has its own 30 minutes.
        #expect(store.admit("instagram", now: t0 + 60) == .show)
        #expect(store.admit("amazon", now: t0 + 30 * 60) == .show)
    }

    @Test func aLaunchPassSilencesTheReturnOnce() {
        let store = freshStore()
        store.grantPass("amazon", now: t0)
        #expect(store.admit("amazon", now: t0 + 3) == .returning)
        // Used up: the next opening is a real one.
        #expect(store.admit("amazon", now: t0 + 10) == .show)
    }

    @Test func aLaunchPassIsShortLived() {
        let store = freshStore()
        store.grantPass("tiktok", now: t0)
        #expect(store.admit("tiktok", now: t0 + AlwaysOnStore.passLifetime + 1) == .show)
        // A pass is only for the app TradeOff opened.
        store.grantPass("tiktok", now: t0 + 100)
        #expect(store.admit("shop", now: t0 + 101) == .show)
        #expect(store.admit("tiktok", now: t0 + 102) == .returning)
    }

    @Test func justBrowsingStartsAQuietHalfHour() {
        let store = freshStore()
        #expect(store.admit("amazon", now: t0) == .show)
        store.markBrowsing("amazon", now: t0 + 20 * 60)
        #expect(store.isBrowsing("amazon", now: t0 + 21 * 60))
        // 30 minutes from "Just browsing", not from the card.
        #expect(store.admit("amazon", now: t0 + 40 * 60) == .shownRecently)
        #expect(!store.isBrowsing("amazon", now: t0 + 51 * 60))
        #expect(store.admit("amazon", now: t0 + 51 * 60) == .show)
        #expect(!store.isBrowsing("instagram", now: t0 + 21 * 60))
    }

    @Test func aClockSetBackDoesNotSilenceForever() {
        let store = freshStore()
        #expect(store.admit("amazon", now: t0) == .show)
        #expect(store.admit("amazon", now: t0 - 3600) == .show)
    }

    @Test func signingOutClearsEverything() {
        let store = freshStore()
        store.saveRunway(RunwaySnapshot(headline: "Your Stocks goal is about 6 weeks away", detail: nil))
        _ = store.admit("amazon", now: t0)
        store.grantPass("instagram", now: t0)
        store.clearAll()
        #expect(store.runway == nil)
        #expect(store.admit("amazon", now: t0 + 1) == .show)
        #expect(store.admit("instagram", now: t0 + 1) == .show)
    }
}

@Suite("Always-on card text")
struct RunwaySnapshotTests {
    @Test func theNearestGoalAndWhatsLeft() {
        // $700 at $500 a month: 42.6 days, about 6 weeks. House is much further away.
        let snapshot = RunwaySnapshot.make(goals: [goal("House", 50_000, 1_000), goal("Stocks", 2_000, 1_300)], monthlySavings: 500)
        #expect(snapshot == RunwaySnapshot(headline: "Your Stocks goal is about 6 weeks away", detail: "$700 to go at $500 a month"))
        // The same goal and duration as Home's runway line.
        #expect(goalRunway(goals: [goal("House", 50_000, 1_000), goal("Stocks", 2_000, 1_300)], monthlySavings: 500) == "Your Stocks goal is about 6 weeks away at $500 a month.")
    }

    @Test func noGoalsFundedGoalsAndTheDefault() {
        #expect(RunwaySnapshot.make(goals: [], monthlySavings: 500).headline == "Add a goal to see how far away it is")
        #expect(RunwaySnapshot.make(goals: [goal("Trip", 100, 100)], monthlySavings: 500).headline == "Your Trip goal is fully funded")
        #expect(RunwaySnapshot.make(goals: [goal("Trip", 1200, 600)], monthlySavings: nil).detail == "$600 to go at $500 a month (the default until you set yours)")
    }

    @Test func storedAndReadBack() {
        let store = freshStore()
        #expect(store.runway == nil)
        let snapshot = RunwaySnapshot(headline: "Your Stocks goal is about 6 weeks away", detail: "$700 to go at $500 a month")
        store.saveRunway(snapshot)
        #expect(store.runway == snapshot)
        store.saveRunway(nil)
        #expect(store.runway == nil)
    }
}

@Suite("Still want it? reminders")
struct RevisitReminderTests {
    private let item = RevisitReminder.Item(
        decisionId: "abc123", itemName: "Aurora earbuds", store: "Northwind Supply (demo)", amount: 249.99,
        link: URL(string: "https://opportunity-cost-fe9d6.web.app/demo-store/product.html"),
        goalId: "g1", goalName: "Stocks", goalRemaining: 1600
    )

    @Test func theText() {
        let content = RevisitReminder.content(item)
        #expect(content.title == "Still want the Aurora earbuds?")
        #expect(content.body == "Your Stocks goal is $1,600 away.")
        var noGoal = item
        noGoal.goalName = nil
        noGoal.goalRemaining = nil
        noGoal.itemName = "  "
        let plain = RevisitReminder.content(noGoal)
        #expect(plain.title == "Still want it?")
        #expect(plain.body == "You held back $249.99. Decide now, calmly.")
    }

    @Test func stillWantItFillsTheCheckTabIn() {
        let prefill = RevisitReminder.prefill(from: RevisitReminder.content(item).userInfo)
        #expect(prefill == CheckPrefill(itemName: "Aurora earbuds", store: "Northwind Supply (demo)", amount: 249.99, link: item.link, goalId: "g1"))
        // Only web links come back, and a missing price means no prefill.
        var info = RevisitReminder.content(item).userInfo as [AnyHashable: Any]
        info["link"] = "javascript:alert(1)"
        #expect(RevisitReminder.prefill(from: info)?.link == nil)
        info["amount"] = nil
        #expect(RevisitReminder.prefill(from: info) == nil)
    }

    @Test func whenItArrives() {
        #expect(RevisitReminder.fireDate(decidedAt: t0, minutes: 1440) == t0 + 86_400)
        #expect(RevisitReminder.fireDate(decidedAt: t0, minutes: 2) == t0 + 120)
        #expect(RevisitReminder.clampMinutes(nil) == 1440)
        #expect(RevisitReminder.clampMinutes(0) == 1)
        #expect(RevisitReminder.clampMinutes(-5) == 1)
        #expect(RevisitReminder.clampMinutes(1_000_000) == 10_080)
        #expect(RemoteSettings.defaults["ios_revisit_minutes"] as? NSNumber == 1440)
    }

    @Test func cancelledWhenTheDecisionChanges() {
        let waited = Decision(decision: "saved", confirmed: nil, impulseLevel: nil, createdAt: t0, id: "w1", amount: 249.99, store: "amazon.com", itemName: "Earbuds")
        let pending = [RevisitReminder.identifier("w1"), RevisitReminder.identifier("gone"), "something-else"]
        // Still waiting: kept. Deleted on the dashboard: cancelled. Other notifications: untouched.
        #expect(RevisitReminder.stale(pendingIds: pending, decisions: [waited]) == [RevisitReminder.identifier("gone")])
        // The same item decided again afterwards (anywhere): cancelled.
        let again = Decision(decision: "continued", confirmed: nil, impulseLevel: nil, createdAt: t0 + 600, id: "c1", amount: 249.99, store: "amazon.com", itemName: "Earbuds")
        #expect(RevisitReminder.stale(pendingIds: [RevisitReminder.identifier("w1")], decisions: [again, waited]) == [RevisitReminder.identifier("w1")])
        // A different item, or one decided before: kept.
        let other = Decision(decision: "continued", confirmed: nil, impulseLevel: nil, createdAt: t0 + 600, id: "c2", amount: 19, store: "amazon.com", itemName: "Cable")
        let before = Decision(decision: "saved", confirmed: nil, impulseLevel: nil, createdAt: t0 - 600, id: "w0", amount: 249.99, store: "amazon.com", itemName: "Earbuds")
        #expect(RevisitReminder.stale(pendingIds: [RevisitReminder.identifier("w1")], decisions: [other, waited, before]).isEmpty)
    }

    @Test func decisionIdsAreFirestoreShaped() {
        let ids = (0..<50).map { _ in DecisionRecord.newId() }
        #expect(Set(ids).count == 50)
        #expect(ids.allSatisfy { $0.count == 20 && $0.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) } })
    }
}

@Suite("iPhone wording")
struct IPhoneWordingTests {
    private let facts = computeFacts(cartTotal: 249.99, goal: goal("Stocks", 3000, 1200), monthlySavings: 500)

    @Test func noTabToClose() {
        #expect(iPhoneWording("Close the tab and wait 24 hours before you buy.") == "Wait 24 hours before you buy.")
        #expect(iPhoneWording("Maybe close this tab, then wait a day.") == "Maybe wait a day.")
        #expect(iPhoneWording("Close the tab.") == "Wait 24 hours before deciding.")
        #expect(iPhoneWording("Wait 24 hours before you buy.") == "Wait 24 hours before you buy.")
        #expect(!fallbackMessage(facts).lowercased().contains("tab"))
    }

    @Test func aCheckedMessageStaysChecked() {
        let text = "This $249.99 purchase delays your Stocks goal by 16 days. Close the tab and wait 24 hours."
        let result = finalizeMessage(text, facts: facts)
        #expect(result.validated)
        #expect(result.message == "This $249.99 purchase delays your Stocks goal by 16 days. Wait 24 hours.")
        #expect(validateMessage(result.message, facts: facts))
    }
}

@Suite("Store name for a check")
struct StoreForCheckTests {
    @Test func neverAFullURL() {
        let link = URL(string: "https://www.amazon.com/dp/B0ABC?tag=x")
        #expect(StoreName.forCheck(typed: "", link: link) == "amazon.com")
        #expect(StoreName.forCheck(typed: "https://www.bestbuy.com/site/123?skuId=9", link: nil) == "bestbuy.com")
        #expect(StoreName.forCheck(typed: "amazon.com/dp/B0ABC", link: nil) == "amazon.com")
        #expect(StoreName.forCheck(typed: "www.target.com", link: nil) == "target.com")
        #expect(StoreName.forCheck(typed: "  Target  ", link: link) == "Target")
        #expect(StoreName.forCheck(typed: "amazon.com", link: nil) == "amazon.com")
        #expect(StoreName.forCheck(typed: "", link: nil) == "")
        #expect(StoreName.forCheck(typed: "", link: URL(string: "https://opportunity-cost-fe9d6.web.app/demo-store/product.html")) == "Northwind Supply (demo)")
    }
}
