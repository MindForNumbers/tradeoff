import Foundation
import Testing
@testable import TradeOff

// The reality check's facts and fact check (src/lib/opportunityMath.js, opportunityCostEngine.js).

private func goal(_ name: String = "Lisbon trip", target: Double = 3000, current: Double = 1200) -> Goal {
    Goal(id: "g1", name: name, type: "trip", target: target, current: current, createdAt: nil)
}

struct FactsTests {
    @Test func daysAndPercentOfWhatsLeft() {
        // $500 a month is $16.43 a day: $249.99 is 15.2 days of savings, so 16 days; 249.99 / 1,800 = 13.9%.
        let f = computeFacts(cartTotal: 249.99, goal: goal(), monthlySavings: 500)
        #expect(f == Facts(cartTotal: 249.99, goalName: "Lisbon trip", remaining: 1800, daysDelayed: 16, percentOfRemaining: 14))
        #expect(computeFacts(cartTotal: 249.99, goal: goal(), monthlySavings: 600).daysDelayed == 13)
    }

    @Test func atLeastOneDayAndCappedPercent() {
        #expect(computeFacts(cartTotal: 1, goal: goal(), monthlySavings: 500).daysDelayed == 1)
        #expect(computeFacts(cartTotal: 100_000, goal: goal(target: 10, current: 0), monthlySavings: 500).percentOfRemaining == 999)
        // A funded goal: nothing left, so 0%.
        #expect(computeFacts(cartTotal: 50, goal: goal(target: 100, current: 100), monthlySavings: 500).percentOfRemaining == 0)
    }

    @Test func goalNameIsALabel() {
        let f = computeFacts(cartTotal: 10, goal: goal("  New\n<b>bike</b> {now}  "), monthlySavings: 500)
        #expect(f.goalName == "New bbike/b now")
        #expect(computeFacts(cartTotal: 10, goal: goal("   "), monthlySavings: 500).goalName == "your goal")
    }

    @Test func factsOnlySentence() {
        let f = computeFacts(cartTotal: 249.99, goal: goal(), monthlySavings: 500)
        #expect(fallbackMessage(f) == "This $249.99 purchase delays your Lisbon trip goal by 16 days and uses 14% of what you still need. Close the tab and wait 24 hours before deciding.")
        // The facts-only sentence always passes its own check.
        #expect(validateMessage(fallbackMessage(f), facts: f))
    }

    @Test func onlyUnfinishedNamedGoalsAreCompared() {
        let goals = [goal("Trip"), goal("Done", target: 100, current: 100), goal(" ", target: 100, current: 0)]
        #expect(goalsToCompare(goals).map(\.name) == ["Trip"])
    }

    @Test func moneyIsWrittenAsTheWebWritesIt() {
        #expect(Money.format(249.99) == "$249.99")
        #expect(Money.format(1200) == "$1,200.00")
        #expect(Money.format(1234.5) == "$1,234.50")
    }
}

struct ValidationTests {
    let facts = Facts(cartTotal: 249.99, goalName: "Lisbon trip", remaining: 1800, daysDelayed: 16, percentOfRemaining: 14)

    @Test func acceptsTheFacts() {
        #expect(validateMessage("This $249.99 buy pushes your Lisbon trip goal back 16 days, 14% of what's left. Sleep on it.", facts: facts))
        #expect(validateMessage("$249.99 delays your LISBON TRIP goal by 16 days.", facts: facts)) // any case
    }

    @Test func rejectsAWrongAmountDaysOrGoal() {
        #expect(!validateMessage("This $250 buy delays your Lisbon trip goal by 16 days.", facts: facts))
        #expect(!validateMessage("This $249.99 buy delays your Lisbon trip goal by 15 days.", facts: facts))
        #expect(!validateMessage("This $249.99 buy delays your goal by 16 days.", facts: facts))
        #expect(!validateMessage("This $249.99 buy delays your Lisbon trip goal by 160 days.", facts: facts))
    }

    @Test func daysMustStandAlone() {
        let f = Facts(cartTotal: 249.99, goalName: "Trip", remaining: 1000, daysDelayed: 99, percentOfRemaining: 25)
        #expect(!validateMessage("$249.99 for your Trip goal.", facts: f)) // 99 only inside the price
        #expect(!validateMessage("$249.99 for your Trip goal, like 1990.", facts: f))
        #expect(validateMessage("$249.99 delays your trip goal by 99 days.", facts: f))
    }

    @Test func failedCheckUsesTheFactsSentence() {
        let bad = finalizeMessage("Treat yourself!", facts: facts)
        #expect(bad.validated == false)
        #expect(bad.message == fallbackMessage(facts))
        let good = finalizeMessage("$249.99 delays your Lisbon trip goal by 16 days.", facts: facts)
        #expect(good == ("$249.99 delays your Lisbon trip goal by 16 days.", true))
    }

    @Test func cleansTheAnswer() {
        #expect(cleanMessage("\"**This** $249.99 is a lot.   Wait a day! Third sentence.\"") == "This $249.99 is a lot. Wait a day!")
        #expect(cleanMessage("# Costs $1,249.99 today. \"Wait.\" More.") == "Costs $1,249.99 today. \"Wait.\"")
        #expect(cleanMessage(String(repeating: "a", count: 500)).count == 400)
    }
}

struct CloudInputTests {
    @Test func onlyTheSixSanitizedValues() {
        let f = Facts(cartTotal: 249.99, goalName: "Lisbon trip", remaining: 1800, daysDelayed: 16, percentOfRemaining: 14)
        let inputs = cloudInputs(f, tone: .gentle)
        #expect(inputs.map(\.key) == ["cartTotal", "goalName", "goalRemaining", "daysDelayed", "percentOfRemaining", "tone"])
        #expect(inputs.map(\.value) == ["$249.99", "Lisbon trip", "$1,800.00", "16", "14", "gentle"])
    }

    @Test func privateContextStaysInTheOnDevicePrompt() {
        let f = Facts(cartTotal: 249.99, goalName: "Lisbon trip", remaining: 1800, daysDelayed: 16, percentOfRemaining: 14)
        let ctx = PrivateContext(impulseScore: 55, impulseLevel: "medium", impulseReasons: ["Late night", "Arrived from an ad"], item: "Earbuds", store: "amazon.com", arrivedVia: "clicked an ad", localTime: "11:30 PM")
        let prompt = onDevicePrompt(f, context: ctx)
        #expect(prompt.contains("- Impulse level: medium (55/100)"))
        #expect(prompt.contains("- Why: Late night; Arrived from an ad"))
        #expect(prompt.contains("- This purchase delays the goal by 16 days."))
        let sent = cloudInputs(f, tone: .direct).map(\.value).joined(separator: " ")
        for secret in ["Earbuds", "amazon.com", "Late night", "55", "11:30"] { #expect(!sent.contains(secret)) }
    }
}
