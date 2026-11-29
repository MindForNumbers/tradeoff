import Foundation
import Testing
@testable import TradeOff

// Wrapped (src/lib/wrappedStats.js, wrappedSummary.js) and confirming a purchase.

private let cal = Calendar.current
private func at(_ day: Int, _ hour: Int = 12) -> Date { cal.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour))! }
private let NOW = at(25, 20) // Wednesday

private func rec(_ decision: String, _ amount: Double, _ store: String, _ date: Date, confirmed: Bool? = nil, intent: String? = nil, level: String? = nil, route: String = "on-device") -> Decision {
    Decision(decision: decision, confirmed: confirmed, impulseLevel: level, createdAt: date, amount: amount, store: store, route: route, intent: intent)
}

private let week = [
    rec("continued", 98, "allbirds.com", at(24, 23), confirmed: true, intent: "fomo", level: "high"),
    rec("saved", 249.99, "Northwind Supply (demo)", at(23, 22), intent: "boredom", level: "medium", route: "cloud"),
    rec("continued", 30, "allbirds.com", at(25, 1), level: "high"),
    rec("saved", 12, "allbirds.com", at(10, 9)), // earlier this month, not this week
]

struct WrappedStatsTests {
    @Test func thisWeek() {
        let s = computeStats(week, period: .week, now: NOW, calendar: cal)
        #expect(s.start == at(23, 0)) // Monday
        #expect(s.decisions == 3 && s.enough)
        #expect(s.savedCount == 1 && s.savedAmount == 249.99)
        #expect(s.outcomes == WrappedStats.Outcomes(bought: 1, confirmed: 1, legacyBought: 0, continued: 1, didntBuy: 0))
        #expect(s.topStores.map(\.store) == ["allbirds.com", "Northwind Supply (demo)"])
        #expect(s.topIntent == "boredom") // ties: the first in the fixed order
        #expect(s.riskBand == "late-night") // 1 am: Buy anyway + high (2 points) beats 11 pm (2 points, later in order)
        #expect(s.impulseAverage == "high") // (3 + 2 + 3) / 3 = 2.67
        #expect(s.onDeviceShare == 67)
    }

    @Test func thisMonthCountsTheEarlierWait() {
        let s = computeStats(week, period: .month, now: NOW, calendar: cal)
        #expect(s.decisions == 4)
        #expect(s.savedAmount == 261.99)
    }

    @Test func onlyTotalsCountsAndLabelsGoToTheCloud() {
        let s = computeStats(week, period: .week, now: NOW, calendar: cal)
        let sent = WrappedSummary.cloudVariables(s)
        #expect(sent.count == 13)
        #expect(sent.first { $0.key == "savedAmount" }?.value == "$249.99")
        #expect(sent.first { $0.key == "riskiestHourBand" }?.value == "late night")
        let all = sent.map(\.value).joined(separator: " ")
        #expect(!all.contains("allbirds") && !all.contains("Northwind"))
        // The on-device prompt has the store names (they stay on the iPhone).
        #expect(WrappedSummary.prompt(s).contains("allbirds.com (2)"))
    }

    @Test func summaryNumbersAreChecked() {
        let s = computeStats(week, period: .week, now: NOW, calendar: cal)
        #expect(WrappedSummary.validate("You held back $249.99 by waiting on 1 checkout this week. Nice going overall.", stats: s) == nil)
        #expect(WrappedSummary.validate("You held back $300.00 this week, which is great news for you.", stats: s)?.contains("isn't in the stats") == true)
        #expect(WrappedSummary.validate("You wasted money again on things this week, sadly.", stats: s) == "shaming wording")
        #expect(WrappedSummary.validate("Short.", stats: s) == "empty or too short")
        let fallback = WrappedSummary.fallback(s)
        #expect(fallback == "You held back $249.99 by waiting on 1 checkout this week. Your closest calls came in the late night, and Boredom was the reason you tagged most. Try leaving late carts until the morning; they often look different then.")
        #expect(WrappedSummary.validate(fallback, stats: s) == nil)
    }

    @Test func cleaningKeepsThreeSentences() {
        #expect(WrappedSummary.clean("**One.** Two! Three? Four.") == "One. Two! Three?")
    }
}

struct ConfirmTests {
    @Test func onlyAWentAheadDecisionCanBeSettled() {
        let now = Date()
        let wentAhead = Decision(decision: "continued", confirmed: nil, impulseLevel: nil, createdAt: now.addingTimeInterval(-3600))
        #expect(decisionStatus(wentAhead, now: now) == .continued)
        var bought = wentAhead
        bought.confirmed = true
        #expect(decisionStatus(bought, now: now) == .bought)
        var changed = wentAhead
        changed.confirmed = false
        #expect(decisionStatus(changed, now: now) == .didntBuy)
    }

    /// The update "I bought it" sends is the one firestore.rules allows: confirmed and confirmedAt only.
    @Test func theRulesAllowExactlyThisUpdate() throws {
        let rulesFile = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../firestore.rules")
        let rules = try String(contentsOf: rulesFile, encoding: .utf8)
        #expect(rules.contains("after.diff(before).affectedKeys().hasOnly(['confirmed', 'confirmedAt'])"))
        #expect(rules.contains("request.time < before.createdAt + duration.value(25, 'h')"))
        let source = try String(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../TradeOff/Model/UserData.swift"), encoding: .utf8)
        #expect(source.contains(#"["confirmed": bought, "confirmedAt": FieldValue.serverTimestamp()]"#))
    }
}
