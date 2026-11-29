import Foundation
import Testing
@testable import TradeOff

// The agent, ported from src/lib/agent.js and agentTools.js: these mirror the web's own cases
// (src/lib/agent.test.js), with the same fixtures and the same expected sentences.

private let cal = Calendar.current
private func at(_ day: Int, _ hour: Int = 12) -> Date { cal.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour))! }
private let NOW = at(25, 20) // Wednesday 25 November 2026, 8 pm

private func rec(_ decision: String, _ amount: Double, _ store: String, _ date: Date, item: String = "", confirmed: Bool? = nil, intent: String? = nil, level: String? = nil, route: String = "on-device") -> Decision {
    Decision(decision: decision, confirmed: confirmed, impulseLevel: level, createdAt: date, amount: amount, store: store, itemName: item, route: route, intent: intent)
}

private let records = [
    rec("continued", 98, "allbirds.com", at(24, 23), item: "Men's Tree Runner", confirmed: true, intent: "fomo", level: "high"),
    rec("saved", 249.99, "Northwind Supply (demo)", at(23, 22), item: "Aurora Wireless Earbuds", intent: "boredom", level: "medium", route: "cloud"),
    rec("continued", 30, "allbirds.com", at(25, 1), item: "Wool socks", level: "high"),
]
private let stocks = Goal(id: "g1", name: "Stocks", type: "investment", target: 5000, current: 1200, createdAt: nil)
private let storeRule = CoachRule(id: "r1", enabled: true, seconds: 20, kind: .siteCooldown(store: "allbirds.com", weekdaysOnly: true))

private func data(_ r: [Decision] = records, goals: [Goal] = [stocks], rules: [CoachRule] = [storeRule], monthly: Double? = 600) -> AgentData {
    AgentData(records: r, goals: goals, rules: rules, monthlySavings: monthly, checkin: nil, now: NOW, calendar: cal)
}

/// A stand-in model: plays the given moves in order.
private final class Script {
    var moves: [Agent.Step]
    var lasts: [Bool] = []
    var fed: [Agent.Fed] = []
    init(_ moves: [Agent.Step]) { self.moves = moves }
    func step(_ feedback: [Agent.Fed]?, _ last: Bool) async throws -> Agent.Step? {
        lasts.append(last)
        fed += feedback ?? []
        return moves.isEmpty ? .answer("Done.") : moves.removeFirst()
    }
}

private func call(_ name: String, _ args: [(String, J)] = []) -> Agent.Step { .calls([Agent.Call(name: name, args: .obj(args))]) }

struct AgentToolTests {
    @Test func argumentsAreValidated() {
        #expect(AgentTools.validate("get_stats", .obj([("period", .str("this month"))])) == .ok(.obj([("period", .str("month"))])))
        #expect(AgentTools.validate("get_stats", nil) == .ok(.obj([("period", .str("month"))])))
        #expect(AgentTools.validate("list_decisions", .obj([("store", .str(" allbirds.com "))])) == .ok(.obj([("store", .str("allbirds.com")), ("period", .str("month")), ("limit", .int(10))])))
        for (name, args) in [("delete_everything", J.obj([])), ("get_stats", .obj([("period", .str("year"))])), ("get_goals", .obj([("x", .int(1))])),
                             ("list_decisions", .obj([("limit", .int(50))])), ("propose_monthly_savings", .obj([("amount", .int(0))])),
                             ("propose_rule", .obj([("type", .str("night_pause")), ("params", .obj([("seconds", .int(5)), ("startHour", .int(23)), ("endHour", .int(4))]))])),
                             ("propose_checkin", .obj([("day", .str("monday")), ("time", .str("25:00"))]))] {
            if case .ok = AgentTools.validate(name, args) { Issue.record("\(name) \(args.json) should be refused") }
        }
        #expect(AgentTools.validate("propose_rule", .obj([("type", .str("night_pause")), ("params", .obj([("seconds", .int(30)), ("startHour", .int(23)), ("endHour", .int(4))]))]))
                == .ok(.obj([("type", .str("night_pause")), ("seconds", .int(30)), ("startHour", .int(23)), ("endHour", .int(4))])))
    }

    @Test func moneyFactsKeepOutcomesApart() {
        var many: [Decision] = []
        for i in 0..<6 { many.append(rec("continued", 100, "allbirds.com", at(20 + i % 5, 12), confirmed: true)) }
        for i in 0..<17 { many.append(rec("continued", 50, "Northwind Supply (demo)", at(20 + i % 5, 13))) }
        for _ in 0..<4 { many.append(rec("saved", 249.99, "Northwind Supply (demo)", at(22, 14))) }
        let r = AgentTools.run("get_stats", .obj([("period", .str("month"))]), data: data(many))
        #expect(r["checkoutsPaused"] == .int(27))
        #expect(r["moneySpent"] == .obj([("amount", .str("$600.00")), ("confirmedPurchases", .int(6))]))
        #expect(r["wentAheadNoOrder"]?["amount"] == .str("$850.00"))
        #expect(r["moneyHeldBack"] == .obj([("amount", .str("$999.96")), ("waitedCheckouts", .int(4))]))
        #expect(r["byStore"]?.array?.first == .obj([
            ("store", .str("Northwind Supply (demo)")), ("checkoutsPaused", .int(21)), ("moneySpent", .str("$0.00")), ("confirmedPurchases", .int(0)),
            ("moneyHeldBack", .str("$999.96")), ("waitedCheckouts", .int(4)), ("wentAheadNoOrder", .str("$850.00")),
        ]))
        // The cloud gets the same fields, ranked instead of named.
        let view = AgentTools.cloudView("get_stats", r, showStores: false)
        #expect(view["byStore"]?.array?.first?.object?.prefix(2).map(\.0) == ["rank", "checkoutsPaused"])
        #expect(!view.json.contains("allbirds") && !view.json.contains("Northwind"))
        #expect(AgentTools.cloudView("get_stats", r, showStores: true).json.contains("allbirds"))
    }

    @Test func weekFactsAsSentences() {
        let r = AgentTools.run("get_stats", .obj([("period", .str("week"))]), data: data())
        #expect(r["facts"]?.array?.compactMap(\.string) == [
            "TradeOff paused 3 checkouts this week.",
            "You spent $98.00 on 1 confirmed purchase.",
            "1 checkout worth $30.00 went ahead without a confirmed order.",
            "You held back $249.99 by waiting on 1 checkout.",
        ])
    }

    @Test func cloudNeverSeesItemsOrDates() {
        let list = AgentTools.run("list_decisions", .obj([("period", .str("month")), ("limit", .int(10))]), data: data())
        #expect(list.json.contains("Wool socks"))
        let view = AgentTools.cloudView("list_decisions", list, showStores: false)
        for secret in ["Wool socks", "Tree Runner", "Aurora", "Nov", "Tuesday", "allbirds"] { #expect(!view.json.contains(secret), "\(secret)") }
        #expect(view["shownCheckouts"] == .int(3))
    }

    @Test func goalFactsWrittenInCode() {
        let d = data([rec("continued", 98, "s", at(24), confirmed: true), rec("saved", 40, "s", at(24))])
        let g = AgentTools.run("get_goals", .obj([]), data: d)["goals"]?.array?.first
        #expect(g?["stillNeeded"] == .str("$3,800.00"))
        #expect(g?["suggestedMonthlySavings"] == .num(650))
        #expect(g?["facts"]?.array?.compactMap(\.string) == [
            "Stocks has $1,200.00 of $5,000.00, so it still needs $3,800.00.",
            "At $600.00 a month, that's about 6.3 months.",
            "Saving $50.00 more a month ($650.00) would get you there in about 5.8 months, about 2 weeks sooner.",
            "If this month's $98.00 in purchases had gone to Stocks, you'd reach it 5 days sooner.",
            "This month you held back $40.00 by waiting on 1 checkout instead of buying right away.",
        ])
        #expect(AgentTools.suggestExtra(needed: 3800, monthly: 600)?.extra == 50)
        #expect(AgentTools.suggestExtra(needed: 3800, monthly: 20) == nil)
        let lisbon = AgentTools.goalFacts(Goal(id: "l", name: "Lisbon", type: "trip", target: 2400, current: 900), monthly: 600, spent: 0, heldBack: nil)
        #expect(Array(lisbon.facts[1...2]) == ["At $600.00 a month, that's about 11 weeks.", "Saving $150.00 more a month ($750.00) would get you there in about 9 weeks, about 2 weeks sooner."])
    }

    @Test func budgetFacts() {
        var r: [Decision] = []
        for i in 0..<8 { r.append(rec("continued", 100, "s", NOW.addingTimeInterval(-Double(i * 7 + 1) * 86_400), confirmed: true)) }
        for i in 0..<4 { r.append(rec("continued", 40, "s", NOW.addingTimeInterval(-Double(i * 7 + 2) * 86_400), confirmed: false)) }
        let b = AgentTools.budgetFacts(data(r))
        #expect(b.facts == [
            "Over the last 8 weeks, you spent about $100.00 a week on confirmed purchases (about $433.33 a month).",
            "Of your 12 “Buy anyway” checkouts, 4 (33%) didn't end in a confirmed order.",
            "A weekly cap of $80.00, about 20% below your average, would be a gentle place to start.",
            "That's about $10.00 a day.",
        ])
        #expect(Agent.plan("Help me spend less", data: data(r))?.card == .rule(CoachRule(id: "proposal", enabled: true, seconds: 20, kind: .dailyCap(amount: 10))))
        let capped = data(r, rules: [CoachRule(id: "r", enabled: true, seconds: 20, kind: .dailyCap(amount: 50))])
        #expect(Agent.plan("Set a budget", data: capped)?.card == .monthlySavings(700))
    }
}

struct AgentCheckTests {
    let seen: [J] = [.obj([
        ("checkoutsPaused", .int(44)),
        ("moneySpent", .obj([("amount", .str("$1,499.94")), ("confirmedPurchases", .int(6))])),
        ("moneyHeldBack", .obj([("amount", .str("$5,638.71")), ("waitedCheckouts", .int(18))])),
        ("wentAheadNoOrder", .obj([("amount", .str("$4,999.80")), ("checkouts", .int(20))])),
    ])]

    @Test func numbersMustComeFromTheTools() {
        #expect(Agent.checkAnswer("You bought 12 things this month.", seen: []) != nil)
        #expect(Agent.checkAnswer("Nice and steady.", seen: []) == nil)
        #expect(Agent.checkAnswer("You failed again.", seen: []) != nil)
        let spent: [J] = [.obj([("moneySpent", .obj([("amount", .str("$10,999.56")), ("confirmedPurchases", .int(6))]))])]
        #expect(Agent.checkAnswer("You spent $10,999.56 on 6 confirmed purchases.", seen: spent) == nil)
        #expect(Agent.checkAnswer("You spent $11,000 on 6 confirmed purchases.", seen: spent) != nil)
    }

    @Test func eachAmountKeepsItsCount() {
        #expect(Agent.checkAnswer("You protected $5,638.71 by pausing 44 checkouts.", seen: seen)?.contains("count doesn't match its amount") == true)
        #expect(Agent.checkAnswer("TradeOff paused 44 checkouts worth $5,638.71.", seen: seen)?.contains("count doesn't match") == true)
        #expect(Agent.checkAnswer("TradeOff paused 44 checkouts this month. You held back $5,638.71 by waiting on 18 checkouts and spent $1,499.94 on 6 confirmed purchases.", seen: seen) == nil)
        #expect(Agent.checkAnswer("You kept $5,638.71 by waiting on 18 checkouts.", seen: seen) == nil)
    }

    @Test func wentAheadIsNeverHeldBackAndPausedIsNeverBought() {
        #expect(Agent.checkAnswer("You saved $4,999.80 this month.", seen: seen) == "it called money that went ahead held back or saved")
        #expect(Agent.checkAnswer("You made 44 purchases this month.", seen: seen) == "it called paused checkouts purchases")
    }

    @Test func reversedFactsGuessesOffersAndFieldNames() {
        #expect(Agent.contradictsFacts("You spent $1,499.94 this month, which brought you 39 days closer to your goal."))
        #expect(Agent.contradictsFacts("Your purchases helped you get ahead."))
        #expect(!Agent.contradictsFacts("If this month's $1,499.94 had gone to Stocks, you'd reach it 39 days sooner."))
        #expect(!Agent.contradictsFacts("Saving $50.00 more a month would get you there about 2 weeks sooner."))
        #expect(Agent.checkAnswer("Would you like me to look at your stores?", seen: []) == "it offered to look something up instead of looking")
        #expect(Agent.checkAnswer("It was probably driven by stress.", seen: []) == "a guessed cause")
        #expect(Agent.checkAnswer("Your moneySpent is fine.", seen: []) == "it used a field name (moneySpent)")
    }

    @Test func aGoalIsNeverCalledAStore() {
        let waited: [J] = [.obj([("moneyHeldBack", .obj([("amount", .str("$1,634.47")), ("waitedCheckouts", .int(13))]))])]
        let goals = ["Lisbon trip", "Emergency fund"]
        let stores = ["allbirds.com", "amazon.com"]
        #expect(Agent.checkAnswer("You waited on 13 checkouts at the store Lisbon trip most.", seen: waited, goalNames: goals, storeNames: stores) == "it called a goal a store (Lisbon trip)")
        #expect(Agent.checkAnswer("You waited on 13 checkouts, most of them at allbirds.com, a store you like.", seen: waited, goalNames: goals, storeNames: stores) == nil)
        #expect(Agent.checkAnswer("Waiting more helps your Lisbon trip goal.", seen: waited, goalNames: goals, storeNames: stores) == nil)
        let ranked: [J] = [.obj([("byStore", .arr([.obj([("rank", .int(4)), ("waitedCheckouts", .int(3))])]))])]
        #expect(Agent.checkAnswer("You wait on rank 4 most.", seen: ranked) == "it named a store by its rank")
    }
}

struct AgentLoopTests {
    @Test func aCheckedAnswerIsKept() async throws {
        let s = Script([call("get_stats", [("period", .str("week"))]), .answer("This week TradeOff paused 3 checkouts: you held back $249.99 on 1 checkout and spent $98.00 on 1 confirmed purchase.")])
        let out = try await Agent.loop(question: "How was my week?", data: data(), route: "on-device", showStores: false, step: s.step)
        #expect(out.validated, "\(out.reason ?? "")")
        #expect(out.text.contains("$249.99"))
    }

    @Test func anInventedNumberShowsTheFactsInstead() async throws {
        let s = Script([call("get_stats", [("period", .str("week"))]), .answer("You spent $412 at night this week, about 70% of your budget.")])
        let out = try await Agent.loop(question: "How was my week?", data: data(), route: "on-device", showStores: false, step: s.step)
        #expect(!out.validated)
        #expect(out.reason?.contains("isn't in the stats") == true)
        #expect(out.text == "TradeOff paused 3 checkouts this week. You spent $98.00 on 1 confirmed purchase. 1 checkout worth $30.00 went ahead without a confirmed order. You held back $249.99 by waiting on 1 checkout.")
    }

    @Test func proposalsAreOnlyCards() async throws {
        let s = Script([call("propose_monthly_savings", [("amount", .int(700))]), .answer("A card is below.")])
        let out = try await Agent.loop(question: "Should I save more?", data: data(), route: "on-device", showStores: false, step: s.step)
        #expect(out.proposals == [.monthlySavings(700)])
    }

    @Test func aGoalAnswerEndsWithOneCard() async throws {
        let s = Script([call("get_goals"), .answer("Stocks still needs $3,800.00, and at $600.00 a month that's about 6.3 months. Saving $50.00 more a month ($650.00) would get you there about 2 weeks sooner. You're making real progress.")])
        let out = try await Agent.loop(question: "Help me reach my Stocks goal sooner.", data: data(), route: "on-device", showStores: false, step: s.step)
        #expect(out.validated, "\(out.reason ?? "")")
        #expect(out.proposals == [.monthlySavings(650)])
    }

    @Test func refusalsNeverLoop() async throws {
        let s = Script([call("get_stats", [("period", .str("year"))]), call("get_stats", [("period", .str("year"))]), .answer("Done.")])
        _ = try await Agent.loop(question: "Stats?", data: data(), route: "on-device", showStores: false, step: s.step)
        #expect(s.fed.first?.result["allowedValues"] != nil)
        #expect(s.lasts == [false, false, true]) // after the same refusal twice: the defaults ran, then answer now
        #expect(s.fed.last?.result["checkoutsPaused"] != nil)
    }

    @Test func theCloudRouteSeesTheReducedView() async throws {
        let s = Script([call("list_decisions", [("period", .str("month"))]), .answer("Done.")])
        _ = try await Agent.loop(question: "What did I check out?", data: data(), route: "cloud", showStores: false, step: s.step)
        let sent = s.fed.map(\.result.json).joined()
        #expect(!sent.contains("Wool socks") && !sent.contains("allbirds"))
    }

    @Test func readingOnDeviceSteps() {
        #expect(Agent.parseStep(#"{"kind":"tool","tool":"get_stats","period":"week","answer":""}"#) == call("get_stats", [("period", .str("week"))]))
        #expect(Agent.parseStep(#"{"kind":"answer","tool":"none","answer":"Hi."}"#) == .answer("Hi."))
        #expect(Agent.parseStep("not json") == nil)
        #expect(Agent.parseStep(#"{"kind":"tool","tool":"delete_all","answer":""}"#) == nil)
        #expect(Agent.parseStep(#"{"kind":"tool","tool":"propose_rule","ruleType":"ad_pause","seconds":20,"answer":""}"#)
                == call("propose_rule", [("type", .str("ad_pause")), ("params", .obj([("seconds", .int(20))]))]))
    }

    @Test func severalGoalsNoneNamedAsksWhich() {
        let two = [stocks, Goal(id: "g2", name: "Trip", type: "trip", target: 3000, current: 100)]
        #expect(Agent.clarifyGoal("Help me reach my goal sooner.", goals: two)?.choices.map(\.label) == ["Stocks", "Trip"])
        #expect(Agent.clarifyGoal("Help me reach my Trip goal sooner.", goals: two) == nil)
        #expect(Agent.clarifyGoal("Help me reach my goal sooner.", goals: [stocks]) == nil)
    }
}

struct ComposeTests {
    private var month: AgentData {
        var r: [Decision] = []
        for i in 0..<6 { r.append(rec("continued", 249.99, "Northwind Supply (demo)", at(10 + i, 9), confirmed: true, intent: "fomo")) }
        for i in 0..<9 { r.append(rec("continued", 249.99, "Northwind Supply (demo)", at(10 + i, 10))) }
        for i in 0..<18 { r.append(rec("saved", 313.26, "Northwind Supply (demo)", at(1 + i, 22), intent: "boredom")) }
        for i in 0..<17 { r.append(rec("saved", 10, "allbirds.com", at(1 + i, 8))) }
        return data(r)
    }

    @Test func moneyQuestionsAreFactsWrittenInCode() throws {
        let plan = try #require(Agent.plan("Where did my money go this month?", data: month))
        #expect(plan.kind == "money")
        #expect(plan.facts == [
            Agent.Fact(id: 1, text: "TradeOff paused 50 checkouts this month.", required: true),
            Agent.Fact(id: 2, text: "You spent $1,499.94 on 6 confirmed purchases.", required: false),
            Agent.Fact(id: 3, text: "9 checkouts worth $2,249.91 went ahead without a confirmed order.", required: false),
            Agent.Fact(id: 4, text: "You held back $5,808.68 by waiting on 35 checkouts.", required: false),
            Agent.Fact(id: 5, text: "At Northwind Supply (demo), you spent $1,499.94 on 6 confirmed purchases.", required: false),
        ])
        for q in ["what am i spending my money on", "Give me a spending breakdown", "wheres my money going", "What do I buy most?", "Show me my purchases"] {
            #expect(Agent.plan(q, data: month)?.kind == "money", "\(q)")
        }
        #expect(Agent.plan("What should I do about my rules?", data: data()) == nil)
    }

    @Test func factsVerbatimThenCheckedAdvice() throws {
        let plan = try #require(Agent.plan("Where did my money go this month?", data: month))
        let stores = Agent.storeNames(month)
        let good = Agent.finishCompose(plan, reply: ([4, 2], "Waiting gives you room to decide. Keep that habit going."), stores: stores)
        #expect(good.text == "TradeOff paused 50 checkouts this month. You spent $1,499.94 on 6 confirmed purchases. You held back $5,808.68 by waiting on 35 checkouts. Waiting gives you room to decide. Keep that habit going.")
        let merged = Agent.finishCompose(plan, reply: ([1, 4], "TradeOff paused 50 checkouts this month, saving you $5,638.71."), stores: stores)
        #expect(!merged.adviceFromModel)
        #expect(merged.text == "TradeOff paused 50 checkouts this month. You held back $5,808.68 by waiting on 35 checkouts. \(Agent.codeAdvice["money"]!)")
        #expect(Agent.finishCompose(plan, reply: nil, stores: stores).text == plan.facts.prefix(4).map(\.text).joined(separator: " ") + " " + Agent.codeAdvice["money"]!)
    }

    @Test func adviceIsChecked() {
        let stores = Agent.storeNames(month)
        let chosen = [Agent.Fact(id: 1, text: "At night (9 pm–12 am), you tagged Boredom 18 times.", required: false)]
        #expect(Agent.checkAdvice("A short pause at night could help you decide.", stores: stores, chosen: chosen) == nil)
        #expect(Agent.checkAdvice("When boredom shows up at night, try saving the link for later.", stores: stores, chosen: chosen) == nil)
        for (advice, why) in [("Try to cut back by twenty dollars.", "number"), ("Maybe skip allbirds for a while.", "store"), ("Would you like me to look at your goals?", "offer"),
                              ("You failed again, but try harder.", "shaming"), ("ok", "no advice")] {
            #expect(Agent.checkAdvice(advice, stores: stores, chosen: chosen)?.contains(why) == true, "\(advice)")
        }
    }

    @Test func cloudPromptHidesStoreFacts() throws {
        let plan = try #require(Agent.plan("what am i spending my money on", data: month))
        let stores = Agent.storeNames(month)
        #expect(Agent.composePrompt("q", plan: plan).contains("Northwind Supply (demo)"))
        #expect(!Agent.composePrompt("q", plan: plan, forCloud: true, stores: stores).contains("Northwind"))
        #expect(Agent.composePrompt("q", plan: plan, forCloud: true, showStores: true, stores: stores).contains("Northwind Supply (demo)"))
    }

    @Test func timeQuestionsStartWithThePremise() throws {
        let plan = try #require(Agent.plan("Why do I keep buying at night?", data: month))
        #expect(plan.kind == "time")
        #expect(plan.facts[0] == Agent.Fact(id: 1, text: "Most of your checkouts this month happen in the morning (5 am–12 pm); 18 were at night.", required: true))
        let out = Agent.finishCompose(plan, reply: ([5], "Knowing your pattern makes it easier to pause."), stores: Agent.storeNames(month))
        #expect(out.text == "Most of your checkouts this month happen in the morning (5 am–12 pm); 18 were at night. At night (9 pm–12 am), you tagged Boredom 18 times. Knowing your pattern makes it easier to pause.")
    }

    @Test func goalQuestionsGetTheGoalsFactsAndACard() throws {
        let plan = try #require(Agent.plan("Help me reach my Stocks goal sooner.", data: data()))
        #expect(plan.kind == "goal")
        #expect(plan.facts[0] == Agent.Fact(id: 1, text: "Stocks has $1,200.00 of $5,000.00, so it still needs $3,800.00.", required: true))
        #expect(plan.card == .monthlySavings(650))
    }

    @Test func storeAndTagPremises() {
        let mornings = data([
            rec("continued", 20, "Northwind Supply (demo)", at(20, 9), intent: "fomo"),
            rec("continued", 30, "Northwind Supply (demo)", at(21, 10), intent: "fomo"),
            rec("saved", 40, "Northwind Supply (demo)", at(22, 11), intent: "boredom"),
            rec("continued", 50, "allbirds.com", at(23, 22)),
        ])
        #expect(Agent.premise("Why do I keep buying at allbirds?", data: mornings) == "3 of your checkouts this month were at Northwind Supply (demo); 1 was at allbirds.com.")
        #expect(Agent.premise("Why do I keep shopping out of boredom?", data: mornings) == "You tagged FOMO most often this month (2 times); Boredom 1 time.")
        #expect(Agent.premise("Where did my money go?", data: mornings) == nil)
    }
}

struct ProposalTests {
    @Test func cardsDescribeTheChange() {
        #expect(Proposal.monthlySavings(650).detail == "Set your monthly savings to $650.00")
        #expect(Proposal.rule(CoachRule(id: "p", enabled: true, seconds: 30, kind: .nightPause(startHour: 23, endHour: 4))).detail == "+30 s on Buy anyway from 11 pm to 4 am")
        #expect(Proposal.goal(name: "Bike", type: "savings", target: 800).title == "New goal: Bike")
        #expect(Proposal.checkin(day: "sunday", time: "18:30").detail == "A reminder every Sunday at 18:30")
    }

    @Test func aRuleIsStoredWithExactlyItsFields() {
        let rule = CoachRule(id: "rabc", enabled: true, seconds: 20, kind: .siteCooldown(store: "allbirds.com", weekdaysOnly: true))
        #expect(Set(rule.firestoreData.keys) == ["id", "type", "enabled", "seconds", "store", "weekdaysOnly"])
        #expect(CoachRule.parse(rule.firestoreData) == rule) // it reads back the same, so firestore.rules' bounds hold
        #expect(CoachRule.newId().range(of: "^r[a-z0-9]{8}$", options: .regularExpression) != nil)
    }
}
