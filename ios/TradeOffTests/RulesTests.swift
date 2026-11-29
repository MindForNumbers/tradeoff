import Foundation
import Testing
@testable import TradeOff

// The web app's own cases (src/lib/dashboard.test.js, src/lib/wrappedStats.test.js), so the
// iPhone app and the dashboard agree.

private let calendar = Calendar(identifier: .gregorian)
private func at(_ day: Int, _ hour: Int = 12, month: Int = 11) -> Date {
    calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour))!
}
private let now = at(25, 20)
private func rec(_ decision: String = "saved", confirmed: Bool? = nil, impulse: String? = nil, _ date: Date) -> Decision {
    Decision(decision: decision, confirmed: confirmed, impulseLevel: impulse, createdAt: date)
}
/// A "Wait 24 hours" decision on `date`.
private func rec(_ date: Date) -> Decision { rec("saved", date) }
private func goal(_ name: String, _ target: Double, _ current: Double) -> Goal {
    Goal(id: name, name: name, type: "savings", target: target, current: current, createdAt: nil)
}

@Suite("Goal runway")
struct RunwayTests {
    @Test func nearestUnfinishedGoal() {
        let goals = [goal("Stocks", 5000, 2000), goal("House", 50000, 1000)]
        #expect(goalRunway(goals: goals, monthlySavings: 500) == "Your Stocks goal is about 6.0 months away at $500 a month.")
        #expect(goalRunway(goals: [goal("trip", 1200, 600)], monthlySavings: 1200) == "Your trip goal is about 2 weeks away at $1,200 a month.")
        #expect(goalRunway(goals: [goal("Trip", 100, 90)], monthlySavings: 600) == "Your Trip goal is 1 day away at $600 a month.")
        #expect(goalRunway(goals: [goal("Car", 9000, 0)], monthlySavings: 1000) == "Your Car goal is about 9.0 months away at $1,000 a month.")
        #expect(goalRunway(goals: [goal("Emergency goal", 100, 90)], monthlySavings: 600) == "Your Emergency goal is 1 day away at $600 a month.")
    }

    @Test func defaultMonthlySavingsIsLabelled() {
        #expect(goalRunway(goals: [goal("trip", 1200, 600)], monthlySavings: nil).hasSuffix("at $500 a month (the default until you set yours)."))
    }

    @Test func emptyAndFunded() {
        #expect(goalRunway(goals: [], monthlySavings: 500) == "Add a goal to see how far away it is.")
        #expect(goalRunway(goals: [goal("Trip", 100, 100)], monthlySavings: 500) == "Your Trip goal is fully funded.")
        #expect(goalRunway(goals: [goal("A", 1, 2), goal("B", 1, 1)], monthlySavings: 500) == "All 2 of your goals are fully funded.")
    }

    @Test func durationsAndMoney() {
        #expect(formatDuration(days: 1) == "1 day")
        #expect(formatDuration(days: 6.4) == "6 days")
        #expect(formatDuration(days: 14) == "about 2 weeks")
        #expect(formatDuration(days: 200) == "about 6.6 months")
        #expect(Money.format(1234.5) == "$1,234.50")
        #expect(Money.short(600) == "$600")
        #expect(Money.short(612.5) == "$612.50")
    }
}

@Suite("Calm streak")
struct StreakTests {
    @Test func countsDaysUpToToday() {
        #expect(computeStreak([rec(at(21))], now: now, calendar: calendar) == Streak(current: 5, best: 5, started: true))
    }

    @Test func confirmedHighImpulsePurchaseBreaksIt() {
        let records = [rec(at(10)), rec("continued", confirmed: true, impulse: "high", at(20))]
        #expect(computeStreak(records, now: now, calendar: calendar) == Streak(current: 5, best: 10, started: true))
    }

    @Test func calmPurchasesSavesAndChangedMindNeverBreakIt() {
        let records = [
            rec(at(20)),
            rec("continued", confirmed: true, impulse: "low", at(22)),
            rec("continued", confirmed: true, impulse: "medium", at(23)),
            rec("continued", confirmed: false, impulse: "high", at(24)),
            rec("saved", impulse: "high", at(25, 9)),
            rec("continued", impulse: "high", at(25, 19)),
            rec("bought", at(21)),
        ]
        #expect(computeStreak(records, now: now, calendar: calendar).current == 6)
    }

    @Test func freshStartTodayKeepsTheBest() {
        let records = [rec(at(1)), rec("continued", confirmed: true, impulse: "high", at(25, 9))]
        let streak = computeStreak(records, now: now, calendar: calendar)
        #expect(streak == Streak(current: 0, best: 24, started: true))
        #expect(streak.title == "A fresh start today")
        #expect(streak.bestText == "Best: 24 days")
    }

    @Test func copyIsNeverShaming() {
        #expect(Streak(current: 5, best: 9, started: true).title == "5 calm days in a row")
        #expect(Streak(current: 1, best: 1, started: true).title == "1 calm day")
        #expect(Streak(current: 1, best: 1, started: true).bestText == "Best: 1 day")
        #expect(Streak.none.title == "Your calm streak starts with your first checkout")
        #expect(computeStreak([], now: now) == .none)
    }

    @Test func decisionStatusFollowsTheWebApp() {
        #expect(decisionStatus(rec("saved", at(25)), now: now) == .saved)
        #expect(decisionStatus(rec("bought", at(1)), now: now) == .bought)
        #expect(decisionStatus(rec("continued", confirmed: true, at(25)), now: now) == .bought)
        #expect(decisionStatus(rec("continued", at(25, 10)), now: now) == .continued)
        #expect(decisionStatus(rec("continued", at(23)), now: now) == .didntBuy)
    }
}
