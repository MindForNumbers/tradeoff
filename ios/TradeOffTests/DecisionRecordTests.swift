import Foundation
import Testing
@testable import TradeOff

// The decision write: the same fields and values as the extension's recordDecision, and only
// fields firestore.rules allows on users/{uid}/intercepts.

private let goal = Goal(id: "g1", name: "Lisbon trip", type: "trip", target: 3000, current: 1200, createdAt: nil)
private let facts = computeFacts(cartTotal: 249.99, goal: goal, monthlySavings: 500)

private func isNull(_ value: Any?) -> Bool { value is NSNull }

struct DecisionRecordTests {
    @Test func waitWithAVerifiedOnDeviceAnswer() {
        let r = DecisionRecord(choice: .wait, amount: 249.99, store: "amazon.com", itemName: "Aurora Wireless Earbuds", goal: goal, facts: facts,
                               engine: .done(route: "on-device", validated: true), impulseLevel: "medium")
        let f = r.fields
        #expect(f["decision"] as? String == "saved")
        #expect(f["amount"] as? Double == 249.99)
        #expect(f["goalId"] as? String == "g1")
        #expect(f["goalName"] as? String == "Lisbon trip")
        #expect(f["store"] as? String == "amazon.com")
        #expect(f["itemName"] as? String == "Aurora Wireless Earbuds")
        #expect(f["route"] as? String == "on-device")
        #expect(f["validated"] as? Bool == true)
        #expect(f["daysDelayed"] as? Int == 16)
        #expect(f["percentOfRemaining"] as? Int == 14)
        #expect(isNull(f["intent"]))
        #expect(f["impulseLevel"] as? String == "medium")
        #expect(f["source"] as? String == "ios")
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(r.revisitAfter(now: now) == now.addingTimeInterval(24 * 3600))
    }

    @Test func buyBeforeTheAIAnswered() {
        let r = DecisionRecord(choice: .buy, amount: 249.99, store: "amazon.com", itemName: "Earbuds", goal: goal, facts: facts, engine: .pending, impulseLevel: "low")
        #expect(r.fields["decision"] as? String == "continued")
        #expect(r.fields["route"] as? String == "pending")
        #expect(r.fields["validated"] as? Bool == false)
        #expect(r.revisitAfter(now: Date()) == nil) // "Buy anyway" has no revisitAfter
    }

    @Test func failedEngineAndAFailedFactCheck() {
        let failed = DecisionRecord(choice: .buy, amount: 10, store: "", itemName: "", goal: goal, facts: facts, engine: .failed, impulseLevel: nil)
        #expect(failed.fields["route"] as? String == "fallback")
        #expect(failed.fields["validated"] as? Bool == false)
        let unverified = DecisionRecord(choice: .buy, amount: 10, store: "", itemName: "", goal: goal, facts: facts, engine: .done(route: "cloud", validated: false), impulseLevel: nil)
        #expect(unverified.fields["route"] as? String == "cloud")
        #expect(unverified.fields["validated"] as? Bool == false)
    }

    @Test func noGoalMeansNoFacts() {
        let r = DecisionRecord(choice: .wait, amount: 42, store: "shop.com", itemName: "Lamp", goal: nil, facts: nil, engine: .pending, impulseLevel: "high")
        #expect(isNull(r.fields["goalId"]) && isNull(r.fields["goalName"]))
        #expect(isNull(r.fields["daysDelayed"]) && isNull(r.fields["percentOfRemaining"]))
    }

    @Test func textIsSanitizedAndAmountsAreCents() {
        let r = DecisionRecord(choice: .wait, amount: 19.999, store: "Shop\n<b>", itemName: String(repeating: "x", count: 300), goal: nil, facts: nil, engine: .pending, impulseLevel: "extreme")
        #expect(r.fields["amount"] as? Double == 20)
        #expect(r.fields["store"] as? String == "Shop b")
        #expect((r.fields["itemName"] as? String)?.count == 200)
        #expect(isNull(r.fields["impulseLevel"]))
    }

    /// Every field the app writes (plus createdAt and revisitAfter) is one firestore.rules allows.
    @Test func onlyFieldsTheRulesAllow() throws {
        let rulesFile = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../firestore.rules")
        let rules = try String(contentsOf: rulesFile, encoding: .utf8)
        let function = try #require(rules.range(of: "function validIntercept").map { String(rules[$0.lowerBound...].prefix(2500)) })
        let hasOnly = try #require(function.range(of: "hasOnly\\(\\[[^\\]]*\\]", options: .regularExpression).map { String(function[$0]) })
        let allowed = Set(hasOnly.matches(of: /'([A-Za-z]+)'/).map { String($0.1) })
        let record = DecisionRecord(choice: .wait, amount: 1, store: "", itemName: "", goal: goal, facts: facts, engine: .pending, impulseLevel: nil)
        let written = Set(record.fields.keys).union(["createdAt", "revisitAfter"])
        #expect(written.isSubset(of: allowed), "not allowed: \(written.subtracting(allowed))")
        #expect(function.contains("d.source in ['ios']"))
    }
}

struct DecisionHistoryTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func saved(_ hoursAgo: Double, item: String = "Earbuds", amount: Double = 249.99) -> Decision {
        Decision(decision: "saved", confirmed: nil, impulseLevel: nil, createdAt: now.addingTimeInterval(-hoursAgo * 3600), amount: amount, store: "amazon.com", itemName: item)
    }

    @Test func theSamePurchaseHeldBackBefore() {
        let history = [saved(30), saved(2), saved(1, item: "Other"), saved(1, amount: 10)]
        #expect(timeSinceSaved(history, store: "amazon.com", itemName: "Earbuds", amount: 249.99, now: now) == TimeInterval(2 * 3600))
        #expect(timeSinceSaved([saved(200)], store: "amazon.com", itemName: "Earbuds", amount: 249.99, now: now) == nil) // over a week ago
    }

    @Test func todaysConfirmedPurchases() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let start = cal.startOfDay(for: now)
        let list = [
            Decision(decision: "continued", confirmed: true, impulseLevel: nil, createdAt: start.addingTimeInterval(60), amount: 19.99),
            Decision(decision: "continued", confirmed: true, impulseLevel: nil, createdAt: start.addingTimeInterval(120), amount: 0.02),
            Decision(decision: "continued", confirmed: nil, impulseLevel: nil, createdAt: start.addingTimeInterval(60), amount: 500),
            Decision(decision: "continued", confirmed: true, impulseLevel: nil, createdAt: start.addingTimeInterval(-60), amount: 500),
        ]
        #expect(todayConfirmedTotal(list, now: now, calendar: cal) == 20.01)
    }
}
