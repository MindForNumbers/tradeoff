import Foundation

// The TradeOff agent's tools, ported from src/lib/agentTools.js. Every tool runs here in code, on
// the user's own data, after its arguments are validated. Read tools return facts; propose_ tools
// only PROPOSE (an action card): nothing is written unless the user presses Apply.
// runTool's full results (store and item names) are seen only by Apple's on-device model;
// cloudView() is what the cloud model gets: totals, counts and labels.

/// What the agent reads: the same data as the dashboard's agent.
nonisolated struct AgentData: Sendable {
    var records: [Decision]
    var goals: [Goal]
    var rules: [CoachRule]
    var monthlySavings: Double?
    var checkin: Checkin?
    var now: Date
    var calendar: Calendar = .current

    var monthly: Double { (monthlySavings ?? 0) > 0 ? monthlySavings! : Money.defaultMonthlySavings }
}

/// The weekly check-in reminder (users/{uid}.checkin), as parseCheckin.
nonisolated struct Checkin: Equatable, Sendable {
    var day: String
    var time: String
    var enabled: Bool

    static let days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]

    static func parse(_ raw: Any?) -> Checkin? {
        guard let r = raw as? [String: Any], Set(r.keys).isSubset(of: ["day", "time", "enabled"]),
              let day = r["day"] as? String, days.contains(day),
              let time = r["time"] as? String, time.range(of: "^([01]\\d|2[0-3]):[0-5]\\d$", options: .regularExpression) != nil,
              let n = r["enabled"] as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID()
        else { return nil }
        return Checkin(day: day, time: time, enabled: n.boolValue)
    }
}

/// An action card: nothing changes unless the user presses Apply.
nonisolated enum Proposal: Equatable, Sendable {
    case rule(CoachRule)
    case monthlySavings(Double)
    case goal(name: String, type: String, target: Double)
    case checkin(day: String, time: String)

    /// describeProposal
    var title: String {
        switch self {
        case .rule(let r): r.name
        case .monthlySavings: "Monthly savings"
        case .goal(let name, _, _): "New goal: \(name)"
        case .checkin: "Weekly check-in"
        }
    }

    var detail: String {
        switch self {
        case .rule(let r): r.describe
        case .monthlySavings(let amount): "Set your monthly savings to \(Money.format(amount))"
        case .goal(_, let type, let target): "A \(type) goal of \(Money.format(target))"
        case .checkin(let day, let time): "A reminder every \(day.prefix(1).uppercased())\(day.dropFirst()) at \(time)"
        }
    }

    /// The proposal as the model sees it in a tool result.
    var json: J {
        switch self {
        case .rule(let r):
            var rule: [(String, J)] = [("type", .str(r.typeName)), ("seconds", .int(r.seconds))]
            switch r.kind {
            case .nightPause(let s, let e): rule += [("startHour", .int(s)), ("endHour", .int(e))]
            case .adPause: break
            case .siteCooldown(let store, let w): rule += [("store", .str(store)), ("weekdaysOnly", .bool(w))]
            case .dailyCap(let a): rule.append(("amount", .num(a)))
            }
            return .obj([("kind", .str("rule")), ("rule", .obj(rule))])
        case .monthlySavings(let a): return .obj([("kind", .str("monthly_savings")), ("amount", .num(a))])
        case .goal(let n, let t, let target): return .obj([("kind", .str("goal")), ("name", .str(n)), ("type", .str(t)), ("target", .num(target))])
        case .checkin(let d, let t): return .obj([("kind", .str("checkin")), ("day", .str(d)), ("time", .str(t))])
        }
    }
}

nonisolated enum AgentTools {
    static let readTools = ["get_stats", "list_decisions", "get_goals", "get_rules"]
    static let actionTools = ["propose_rule", "propose_monthly_savings", "propose_goal", "propose_checkin"]
    static let names = readTools + actionTools
    static let statuses = ["saved", "continued", "bought", "didnt-buy"]
    static let goalTypes = ["savings", "trip", "investment"]
    static let checkinDays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    static let ruleTypes = ["night_pause", "ad_pause", "site_cooldown", "daily_cap"]

    /// The enum values of each tool argument (told to the model after a refusal).
    static func allowedValues(_ name: String) -> J {
        switch name {
        case "get_stats": .obj([("period", .arr(["week", "month"].map(J.str)))])
        case "list_decisions": .obj([
            ("intent", .arr(Intents.all.map(J.str))), ("decision", .arr(statuses.map(J.str))),
            ("hourBand", .arr(HourBand.all.map { .str($0.id) })), ("period", .arr(["week", "month", "all"].map(J.str))),
        ])
        case "propose_rule": .obj([("type", .arr(ruleTypes.map(J.str)))])
        case "propose_goal": .obj([("type", .arr(goalTypes.map(J.str)))])
        case "propose_checkin": .obj([("day", .arr(checkinDays.map(J.str)))])
        default: .obj([])
        }
    }

    // MARK: validation

    /// "this month", "monthly", "last 30 days" → month; "this week", "last 7 days" → week;
    /// "all time" → all (list_decisions only). Missing: month.
    static func normalizePeriod(_ v: J?, allowAll: Bool = false) -> String? {
        guard let v, v != .null else { return "month" }
        guard let raw = v.string else { return nil }
        if raw.isEmpty { return "month" }
        let t = raw.lowercased().replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        func m(_ p: String) -> Bool { t.range(of: p, options: .regularExpression) != nil }
        if m("^(this |current |past |last )?(month|monthly)$|^(last |past )?30 days$|^m$") { return "month" }
        if m("^(this |current |past |last )?(week|weekly)$|^(last |past )?7 days$|^w$") { return "week" }
        if allowAll && m("^(all|all time|ever|everything|any time)$") { return "all" }
        return nil
    }

    enum Validated: Equatable {
        case ok(J)
        case bad(String)
    }

    /// validateToolCall: a clean copy of the arguments, or why they were refused. Never throws.
    static func validate(_ name: String, _ rawArgs: J?) -> Validated {
        guard names.contains(name) else { return .bad("unknown tool \(name.prefix(40))") }
        let args = rawArgs == nil || rawArgs == .null ? J.obj([]) : rawArgs!
        guard let fields = args.object else { return .bad("arguments must be an object") }
        func extra(_ allowed: [String]) -> String? { fields.map(\.0).first { !allowed.contains($0) } }
        switch name {
        case "get_stats":
            if let e = extra(["period"]) { return .bad("unknown argument \(e)") }
            guard let period = normalizePeriod(args["period"]) else { return .bad("period must be \"week\" or \"month\"") }
            return .ok(.obj([("period", .str(period))]))
        case "list_decisions":
            if let e = extra(["store", "intent", "decision", "hourBand", "period", "limit"]) { return .bad("unknown argument \(e)") }
            var out: [(String, J)] = []
            if let v = args["store"] {
                guard let s = v.string, !s.trimmingCharacters(in: .whitespaces).isEmpty, s.count <= 120 else { return .bad("store must be a store name") }
                out.append(("store", .str(s.trimmingCharacters(in: .whitespaces))))
            }
            if let v = args["intent"] {
                guard let s = v.string, Intents.all.contains(s) else { return .bad("intent must be one of \(Intents.all.joined(separator: ", "))") }
                out.append(("intent", .str(s)))
            }
            if let v = args["decision"] {
                guard let s = v.string, statuses.contains(s) else { return .bad("decision must be one of \(statuses.joined(separator: ", "))") }
                out.append(("decision", .str(s)))
            }
            if let v = args["hourBand"] {
                guard let s = v.string, HourBand.all.contains(where: { $0.id == s }) else { return .bad("hourBand must be one of \(HourBand.all.map(\.id).joined(separator: ", "))") }
                out.append(("hourBand", .str(s)))
            }
            guard let period = normalizePeriod(args["period"], allowAll: true) else { return .bad("period must be \"week\", \"month\" or \"all\"") }
            out.append(("period", .str(period)))
            if let v = args["limit"] {
                guard let n = v.int, (1...20).contains(n) else { return .bad("limit must be a whole number from 1 to 20") }
                out.append(("limit", .int(n)))
            } else {
                out.append(("limit", .int(10)))
            }
            return .ok(.obj(out))
        case "get_goals", "get_rules":
            if let e = extra([]) { return .bad("unknown argument \(e)") }
            return .ok(.obj([]))
        case "propose_rule":
            if let e = extra(["type", "params"]) { return .bad("unknown argument \(e)") }
            guard let params = args["params"]?.object else { return .bad("params must be an object") }
            var raw: [String: Any] = ["id": "proposal", "enabled": true]
            if let t = args["type"] { raw["type"] = foundation(t) }
            for (k, v) in params { raw[k] = foundation(v) }
            guard let rule = CoachRule.parse(raw) else { return .bad("not a valid rule: check the type and its parameters (seconds 10 to 60)") }
            guard case .obj(let o) = Proposal.rule(rule).json, let r = o.first(where: { $0.0 == "rule" })?.1 else { return .bad("not a valid rule") }
            return .ok(r)
        case "propose_monthly_savings":
            if let e = extra(["amount"]) { return .bad("unknown argument \(e)") }
            guard let a = args["amount"]?.double, a.isFinite, a >= 1, a <= 1_000_000 else { return .bad("amount must be from 1 to 1000000 dollars") }
            return .ok(.obj([("amount", .num((a * 100).rounded() / 100))]))
        case "propose_goal":
            if let e = extra(["name", "type", "target"]) { return .bad("unknown argument \(e)") }
            let goalName = sanitizeText(args["name"]?.string ?? args["name"].map { $0.json } ?? "", max: 80)
            if goalName.isEmpty { return .bad("name must be a short label") }
            guard let type = args["type"]?.string, goalTypes.contains(type) else { return .bad("type must be one of \(goalTypes.joined(separator: ", "))") }
            guard let t = args["target"]?.double, t.isFinite, t > 0, t <= 1e9 else { return .bad("target must be more than 0 dollars") }
            return .ok(.obj([("name", .str(goalName)), ("type", .str(type)), ("target", .num((t * 100).rounded() / 100))]))
        case "propose_checkin":
            if let e = extra(["day", "time"]) { return .bad("unknown argument \(e)") }
            guard let day = args["day"]?.string, checkinDays.contains(day) else { return .bad("day must be one of \(checkinDays.joined(separator: ", "))") }
            guard let time = args["time"]?.string, time.range(of: "^([01]\\d|2[0-3]):[0-5]\\d$", options: .regularExpression) != nil else { return .bad("time must be HH:MM, 24-hour") }
            return .ok(.obj([("day", .str(day)), ("time", .str(time))]))
        default:
            return .bad("unknown tool")
        }
    }

    /// A J value as Foundation (for CoachRule.parse, which reads Firestore-style values).
    static func foundation(_ v: J) -> Any {
        switch v {
        case .null: NSNull()
        case .bool(let b): b
        case .int(let i): i
        case .num(let d): d
        case .str(let s): s
        case .arr(let a): a.map(foundation)
        case .obj(let o): Dictionary(o.map { ($0.0, foundation($0.1)) }, uniquingKeysWith: { a, _ in a })
        }
    }

    /// The proposal a validated propose_ call makes.
    static func proposal(_ name: String, _ args: J) -> Proposal? {
        switch name {
        case "propose_rule":
            var raw: [String: Any] = ["id": "proposal", "enabled": true]
            for (k, v) in args.object ?? [] { raw[k] = foundation(v) }
            return CoachRule.parse(raw).map(Proposal.rule)
        case "propose_monthly_savings": return args["amount"]?.double.map(Proposal.monthlySavings)
        case "propose_goal":
            guard let n = args["name"]?.string, let t = args["type"]?.string, let target = args["target"]?.double else { return nil }
            return .goal(name: n, type: t, target: target)
        case "propose_checkin":
            guard let d = args["day"]?.string, let t = args["time"]?.string else { return nil }
            return .checkin(day: d, time: t)
        default: return nil
        }
    }

    // MARK: money facts

    enum Outcome { case waited, confirmed, waiting, changedMind, olderBought }

    static func outcome(_ r: Decision, now: Date) -> Outcome {
        if r.decision == "saved" { return .waited }
        switch decisionStatus(r, now: now) {
        case .bought: return r.decision == "continued" && r.confirmed == true ? .confirmed : .olderBought
        case .didntBuy: return .changedMind
        default: return .waiting
        }
    }

    static let outcomeLabels: [Outcome: String] = [
        .waited: "waiting (Wait 24 hours): money held back",
        .confirmed: "bought (confirmed purchase)",
        .waiting: "went ahead (Buy anyway), no order confirmed yet",
        .changedMind: "went ahead, then changed their mind (no order)",
        .olderBought: "marked bought (older record)",
    ]

    static func sum(_ list: [Decision]) -> Double {
        Double(list.reduce(0) { $0 + Int(($1.amount * 100).rounded()) }) / 100
    }

    struct MoneyFacts {
        var paused: Int
        var spent: Double, confirmed: Int
        var wentAhead: Double, wentAheadCount: Int, changedMind: Int
        var heldBack: Double, waited: Int
        var older: Double, olderCount: Int

        var json: [(String, J)] {
            var out: [(String, J)] = [
                ("checkoutsPaused", .int(paused)),
                ("moneySpent", .obj([("amount", .str(Money.format(spent))), ("confirmedPurchases", .int(confirmed))])),
                ("wentAheadNoOrder", .obj([("amount", .str(Money.format(wentAhead))), ("checkouts", .int(wentAheadCount)), ("ofWhichChangedMind", .int(changedMind))])),
                ("moneyHeldBack", .obj([("amount", .str(Money.format(heldBack))), ("waitedCheckouts", .int(waited))])),
            ]
            if olderCount > 0 { out.append(("olderRecordsMarkedBought", .obj([("amount", .str(Money.format(older))), ("checkouts", .int(olderCount))]))) }
            return out
        }
    }

    static func moneyFacts(_ list: [Decision], now: Date) -> MoneyFacts {
        var by: [Outcome: [Decision]] = [:]
        for r in list { by[outcome(r, now: now), default: []].append(r) }
        let continued = (by[.waiting] ?? []) + (by[.changedMind] ?? [])
        return MoneyFacts(
            paused: list.count,
            spent: sum(by[.confirmed] ?? []), confirmed: (by[.confirmed] ?? []).count,
            wentAhead: sum(continued), wentAheadCount: continued.count, changedMind: (by[.changedMind] ?? []).count,
            heldBack: sum(by[.waited] ?? []), waited: (by[.waited] ?? []).count,
            older: sum(by[.olderBought] ?? []), olderCount: (by[.olderBought] ?? []).count
        )
    }

    /// moneySentences: the money facts as sentences written in code.
    static func moneySentences(_ f: MoneyFacts, when: String) -> [String] {
        var lines = ["TradeOff paused \(plural(f.paused, "checkout")) \(when)."]
        lines.append(f.confirmed > 0 ? "You spent \(Money.format(f.spent)) on \(plural(f.confirmed, "confirmed purchase"))." : "No purchases were confirmed \(when).")
        if f.wentAheadCount > 0 { lines.append("\(plural(f.wentAheadCount, "checkout")) worth \(Money.format(f.wentAhead)) went ahead without a confirmed order.") }
        if f.waited > 0 { lines.append("You held back \(Money.format(f.heldBack)) by waiting on \(plural(f.waited, "checkout")).") }
        return lines
    }

    static let bandPhrases = ["late-night": "late at night", "night": "at night", "evening": "in the evening", "morning": "in the morning", "afternoon": "in the afternoon"]

    /// Counts per key, sorted by count (stable: first seen first).
    private static func tally(_ keys: [String]) -> [(String, Int)] {
        var order: [String] = []
        var counts: [String: Int] = [:]
        for k in keys {
            if counts[k] == nil { order.append(k) }
            counts[k, default: 0] += 1
        }
        return order.enumerated().sorted { counts[$0.element]! != counts[$1.element]! ? counts[$0.element]! > counts[$1.element]! : $0.offset < $1.offset }.map { ($0.element, counts[$0.element]!) }
    }

    /// timeSentences: checkouts per time of day, busiest first, and (where tagged) what was behind them.
    static func timeSentences(_ list: [Decision], when: String, calendar: Calendar) -> [String] {
        var lines: [String] = []
        let bands = HourBand.all.map { b in (b, list.filter { HourBand.of($0.createdAt!, calendar: calendar).id == b.id }) }
            .filter { !$0.1.isEmpty }
            .enumerated().sorted { $0.element.1.count != $1.element.1.count ? $0.element.1.count > $1.element.1.count : $0.offset < $1.offset }
            .map(\.element)
        for (b, items) in bands {
            let phrase = bandPhrases[b.id]!
            lines.append("\(plural(items.count, "checkout")) \(when) \(items.count == 1 ? "was" : "were") \(phrase) (\(b.hours)).")
            let parts = tally(items.compactMap { $0.intent.map(Intents.label) }).map { "\($0.0) \($0.1) \($0.1 == 1 ? "time" : "times")" }
            if !parts.isEmpty { lines.append("\(phrase.prefix(1).uppercased())\(phrase.dropFirst()) (\(b.hours)), you tagged \(parts.joined(separator: " and ")).") }
        }
        return lines
    }

    // MARK: goal maths

    static let extraSteps: [Double] = [25, 50, 75, 100, 150, 200, 250, 300, 400, 500]
    static let minDaysSavedByExtra: Double = 14

    static func daysToSave(_ needed: Double, _ monthly: Double) -> Double { needed > 0 ? needed / monthly * Money.daysPerMonth : 0 }

    /// suggestExtra: the smallest extra a month (from $25, at most doubling, never over $500) that
    /// reaches the goal 2+ weeks sooner.
    static func suggestExtra(needed: Double, monthly: Double) -> (extra: Double, monthly: Double, daysSaved: Double, days: Double)? {
        guard needed > 0, monthly > 0 else { return nil }
        let base = daysToSave(needed, monthly)
        let cap = min(500, monthly)
        for extra in extraSteps where extra <= cap {
            let saved = base - daysToSave(needed, monthly + extra)
            if saved >= minDaysSavedByExtra { return (extra, monthly + extra, saved, base - saved) }
        }
        return nil
    }

    /// goalFacts: one goal's facts as finished sentences.
    static func goalFacts(_ g: Goal, monthly: Double, spent: Double, heldBack: (amount: Double, count: Int)?) -> (name: String, stillNeeded: String, facts: [String], suggested: Double?) {
        let needed = max(0, ((g.target - g.current) * 100).rounded() / 100)
        var facts: [String] = []
        let extra = suggestExtra(needed: needed, monthly: monthly)
        if needed == 0 {
            facts.append("\(g.name) is fully funded: \(Money.format(g.current)) of \(Money.format(g.target)).")
        } else {
            facts.append("\(g.name) has \(Money.format(g.current)) of \(Money.format(g.target)), so it still needs \(Money.format(needed)).")
            facts.append("At \(Money.format(monthly)) a month, that's \(formatDuration(days: daysToSave(needed, monthly))).")
            if let extra {
                facts.append("Saving \(Money.format(extra.extra)) more a month (\(Money.format(extra.monthly))) would get you there in \(formatDuration(days: extra.days)), \(formatDuration(days: extra.daysSaved)) sooner.")
            }
            if spent > 0 {
                let sooner = min(daysToSave(needed, monthly), spent / monthly * Money.daysPerMonth)
                facts.append("If this month's \(Money.format(spent)) in purchases had gone to \(g.name), you'd reach it \(formatDuration(days: sooner)) sooner.")
            }
        }
        if let heldBack, heldBack.count > 0 {
            facts.append("This month you held back \(Money.format(heldBack.amount)) by waiting on \(heldBack.count) \(heldBack.count == 1 ? "checkout" : "checkouts") instead of buying right away.")
        }
        return (g.name, Money.format(needed), facts, extra?.monthly)
    }

    // MARK: running the tools

    private static let shortDate: Date.FormatStyle = Date.FormatStyle(date: .omitted, time: .omitted).month(.abbreviated).day().locale(Locale(identifier: "en_US"))

    /// runTool: a validated tool on the user's data. `compact`: shorter results for the on-device model.
    static func run(_ name: String, _ args: J, data: AgentData, compact: Bool = false) -> J {
        let now = data.now
        let cal = data.calendar
        let records = data.records.map(\.normalized)
        switch name {
        case "get_stats":
            let period = Period(rawValue: args["period"]?.string ?? "month") ?? .month
            let s = computeStats(records, period: period, now: now, calendar: cal)
            let range = periodRange(period, now: now, calendar: cal)
            let inPeriod = records.filter { $0.createdAt.map { $0 >= range.start && $0 < range.end } ?? false }
            var stores: [(String, [Decision])] = []
            for r in inPeriod where !r.store.isEmpty {
                if let i = stores.firstIndex(where: { $0.0 == r.store }) { stores[i].1.append(r) } else { stores.append((r.store, [r])) }
            }
            let byStore = stores.sorted { $0.1.count != $1.1.count ? $0.1.count > $1.1.count : $0.0.localizedCompare($1.0) == .orderedAscending }
                .prefix(compact ? 3 : 5)
                .map { (store, list) -> J in
                    let f = moneyFacts(list, now: now)
                    return .obj([
                        ("store", .str(store)), ("checkoutsPaused", .int(f.paused)), ("moneySpent", .str(Money.format(f.spent))),
                        ("confirmedPurchases", .int(f.confirmed)), ("moneyHeldBack", .str(Money.format(f.heldBack))),
                        ("waitedCheckouts", .int(f.waited)), ("wentAheadNoOrder", .str(Money.format(f.wentAhead))),
                    ])
                }
            let totals = moneyFacts(inPeriod, now: now)
            let when = "this \(period.rawValue)"
            var bandCounts: [(String, Int)] = []
            for b in HourBand.all {
                let n = inPeriod.filter { (r: Decision) -> Bool in HourBand.of(r.createdAt!, calendar: cal).id == b.id }.count
                if n > 0 { bandCounts.append((b.label, n)) }
            }
            let byBand = busiestFirst(bandCounts)
            var tagsByBand: [(String, [(String, Int)])] = []
            for r in inPeriod {
                guard let intent = r.intent else { continue }
                let band = HourBand.of(r.createdAt!, calendar: cal).label
                let label = Intents.label(intent)
                if let i = tagsByBand.firstIndex(where: { $0.0 == band }) {
                    if let j = tagsByBand[i].1.firstIndex(where: { $0.0 == label }) { tagsByBand[i].1[j].1 += 1 } else { tagsByBand[i].1.append((label, 1)) }
                } else {
                    tagsByBand.append((band, [(label, 1)]))
                }
            }
            var out: [(String, J)] = [("period", .str(when)), ("facts", .arr(moneySentences(totals, when: when).map(J.str)))]
            out += totals.json
            let behind: [(String, J)] = Intents.all.filter { (s.intentCounts[$0] ?? 0) > 0 }.map { (id: String) -> (String, J) in (Intents.label(id), J.int(s.intentCounts[id]!)) }
            let byTime: [(String, J)] = byBand.map { (pair: (String, Int)) -> (String, J) in (pair.0, J.int(pair.1)) }
            let tags: [(String, J)] = tagsByBand.map { (band: (String, [(String, Int)])) -> (String, J) in
                (band.0, J.obj(band.1.map { (tag: (String, Int)) -> (String, J) in (tag.0, J.int(tag.1)) }))
            }
            out.append(("byStore", .arr(Array(byStore))))
            out.append(("whatWasBehindCheckouts", .obj(behind)))
            out.append(("checkoutsByTimeOfDay", .obj(byTime)))
            out.append(("tagsByTimeOfDay", .obj(tags)))
            out += [
                ("timeFacts", .arr(timeSentences(inPeriod, when: when, calendar: cal).map(J.str))),
                ("riskiestTimeOfDay", .str(HourBand.label(s.riskBand) ?? "none")),
                ("riskiestDay", .str(s.riskDay ?? "none")),
                ("averageImpulseLevel", .str(s.impulseAverage ?? "none")),
                ("calmDaysInARow", .int(s.streak.current)),
                ("bestCalmStreak", .int(s.streak.best)),
            ]
            if !compact { out.append(("realityChecksOnThisDevice", .str(s.onDeviceShare.map { "\($0)%" } ?? "none"))) }
            return .obj(out)

        case "list_decisions":
            let period = args["period"]?.string ?? "month"
            let since = period == "all" ? nil : periodRange(Period(rawValue: period) ?? .month, now: now, calendar: cal).start
            let store = args["store"]?.string?.lowercased()
            let matched = records
                .filter { r in r.createdAt != nil && (since == nil || r.createdAt! >= since!) }
                .filter { store == nil || $0.store.lowercased() == store }
                .filter { args["intent"]?.string == nil || $0.intent == args["intent"]?.string }
                .filter { r in args["decision"]?.string.map { statusName(decisionStatus(r, now: now)) == $0 } ?? true }
                .filter { r in args["hourBand"]?.string.map { HourBand.of(r.createdAt!, calendar: cal).id == $0 } ?? true }
                .sorted { $0.createdAt! > $1.createdAt! }
            let limit = compact ? min(args["limit"]?.int ?? 10, 5) : (args["limit"]?.int ?? 10)
            let totals = moneyFacts(matched, now: now)
            let when = period == "all" ? "in all" : "this \(period)"
            var out: [(String, J)] = [("period", .str(period == "all" ? "all time" : "this \(period)")), ("facts", .arr(moneySentences(totals, when: "\(when) for these filters").map(J.str)))]
            out += totals.json
            out.append(("checkouts", .arr(matched.prefix(limit).map { r -> J in
                var row: [(String, J)] = [
                    ("date", .str(r.createdAt!.formatted(shortDate))),
                    ("day", .str(weekdayNames[cal.component(.weekday, from: r.createdAt!) - 1])),
                    ("timeOfDay", .str(HourBand.of(r.createdAt!, calendar: cal).label)),
                    ("store", .str(r.store)), ("item", .str(r.itemName)),
                    ("amount", .str(Money.format(r.amount))),
                    ("outcome", .str(outcomeLabels[outcome(r, now: now)]!)),
                ]
                if let i = r.intent { row.append(("behindIt", .str(Intents.label(i)))) }
                if !compact { row.append(("impulseLevel", .str(r.impulseLevel ?? "unknown"))) }
                return .obj(row)
            })))
            return .obj(out)

        case "get_goals":
            let monthly = data.monthly
            let start = periodRange(.month, now: now, calendar: cal).start
            let thisMonth = moneyFacts(records.filter { $0.createdAt.map { $0 >= start } ?? false }, now: now)
            var out: [(String, J)] = [("monthlySavings", .str(Money.format(monthly)))]
            if !((data.monthlySavings ?? 0) > 0) { out.append(("monthlySavingsIsAnEstimate", .bool(true))) }
            out.append(("howToUse", .str("Use the goal facts as written: keep each fact’s meaning and numbers. You may choose, order and connect them.")))
            out.append(("goals", .arr(data.goals.map { g in
                let f = goalFacts(g, monthly: monthly, spent: thisMonth.spent, heldBack: (thisMonth.heldBack, thisMonth.waited))
                return .obj([("name", .str(f.name)), ("stillNeeded", .str(f.stillNeeded)), ("facts", .arr(f.facts.map(J.str))), ("suggestedMonthlySavings", f.suggested.map(J.num) ?? .null)])
            })))
            return .obj(out)

        case "get_rules":
            let checkin: J = data.checkin.map { .obj([("day", .str($0.day)), ("time", .str($0.time)), ("on", .bool($0.enabled))]) } ?? .str("none")
            return .obj([
                ("rules", .arr(data.rules.map { r in
                    var row: [(String, J)] = [("name", .str(r.name)), ("does", .str(r.describe)), ("on", .bool(r.enabled)), ("type", .str(r.typeName))]
                    if case .siteCooldown(let store, let w) = r.kind { row += [("store", .str(store)), ("seconds", .int(r.seconds)), ("weekdaysOnly", .bool(w))] }
                    return .obj(row)
                })),
                ("weeklyCheckin", checkin),
            ])

        case "propose_rule":
            if args["type"]?.string == "site_cooldown" {
                let known = Set(records.map(\.store).filter { !$0.isEmpty })
                if !known.contains(args["store"]?.string ?? "") { return .obj([("error", .str("site_cooldown needs one of the user’s stores (see get_stats topStores)"))]) }
            }
            return proposalResult(.obj([("kind", .str("rule")), ("rule", args)]))
        case "propose_monthly_savings":
            return proposalResult(.obj([("kind", .str("monthly_savings")), ("amount", args["amount"] ?? .null)]))
        case "propose_goal":
            return proposalResult(.obj([("kind", .str("goal"))] + (args.object ?? [])))
        case "propose_checkin":
            return proposalResult(.obj([("kind", .str("checkin"))] + (args.object ?? [])))
        default:
            return .obj([("error", .str("unknown tool"))])
        }
    }

    /// Busiest first; ties keep their order (a stable sort, as Array.prototype.sort).
    static func busiestFirst(_ list: [(String, Int)]) -> [(String, Int)] {
        let indexed: [(offset: Int, element: (String, Int))] = Array(list.enumerated())
        let sorted = indexed.sorted { (a, b) -> Bool in
            if a.element.1 != b.element.1 { return a.element.1 > b.element.1 }
            return a.offset < b.offset
        }
        return sorted.map { $0.element }
    }

    private static func proposalResult(_ proposal: J) -> J {
        .obj([("proposal", proposal), ("note", .str("Shown to the user as a card. Nothing changes unless they press Apply."))])
    }

    static func statusName(_ s: DecisionStatus) -> String {
        switch s {
        case .saved: "saved"
        case .bought: "bought"
        case .continued: "continued"
        case .didntBuy: "didnt-buy"
        }
    }

    // MARK: what the cloud model may see

    /// cloudView: totals, counts and labels. Store names only when `showStores`; items, dates, days never.
    static func cloudView(_ name: String, _ result: J, showStores: Bool) -> J {
        if result["error"] != nil { return result }
        switch name {
        case "get_stats":
            var rest = result.removing(["riskiestDay"])
            let stores = result["byStore"]?.array ?? []
            rest = rest.setting("byStore", .arr(showStores ? stores : stores.enumerated().map { i, s in .obj([("rank", .int(i + 1))] + (s.removing(["store"]).object ?? [])) }))
            return rest
        case "list_decisions":
            let rows = result["checkouts"]?.array ?? []
            func tally(_ key: String) -> J {
                var out: [(String, J)] = []
                for r in rows {
                    guard let v = r[key]?.string else { continue }
                    if let i = out.firstIndex(where: { $0.0 == v }) { out[i].1 = .int((out[i].1.int ?? 0) + 1) } else { out.append((v, .int(1))) }
                }
                return .obj(out)
            }
            var out = result.removing(["checkouts"]).object ?? []
            out += [("shownCheckouts", .int(rows.count)), ("byOutcome", tally("outcome")), ("byWhatWasBehindIt", tally("behindIt")), ("byTimeOfDay", tally("timeOfDay"))]
            if showStores { out.append(("byStore", tally("store"))) }
            return .obj(out)
        case "get_rules":
            let rules = (result["rules"]?.array ?? []).map { r -> J in
                if r["type"]?.string != "site_cooldown" || showStores { return .obj([("name", r["name"] ?? .null), ("does", r["does"] ?? .null), ("on", r["on"] ?? .null)]) }
                let hidden = CoachRule(id: "x", enabled: true, seconds: r["seconds"]?.int ?? 20, kind: .siteCooldown(store: "one of your stores", weekdaysOnly: r["weekdaysOnly"] == .bool(true)))
                return .obj([("name", .str("Your store pause")), ("does", .str(hidden.describe)), ("on", r["on"] ?? .null)])
            }
            return .obj([("rules", .arr(rules)), ("weeklyCheckin", result["weeklyCheckin"] ?? .null)])
        case "propose_rule":
            guard let rule = result["proposal"]?["rule"], rule["type"]?.string == "site_cooldown", !showStores else { return result }
            let proposal = (result["proposal"] ?? .obj([])).setting("rule", rule.removing(["store"]).setting("store", .str("one of their stores")))
            return result.setting("proposal", proposal)
        default:
            return result
        }
    }

    // MARK: budget facts

    static let budgetWeeks = 8

    struct Budget {
        var facts: [String]
        var weeklyAverage: Double
        var monthlyAverage: Double?
        var weeklyCap: Double?
        var dailyCap: Double?
        var weeks: Int
    }

    private static func roundTo(_ n: Double, _ step: Double) -> Double { max(step, (n / step).rounded() * step) }

    /// budgetFacts: the last 8 weeks' confirmed spending, and a gentle cap 20% below it.
    static func budgetFacts(_ data: AgentData) -> Budget {
        let now = data.now
        let records = data.records.map(\.normalized).filter { $0.createdAt.map { $0 <= now } ?? false }
        let since = now.addingTimeInterval(-Double(budgetWeeks) * 7 * 86_400)
        let inWindow = records.filter { $0.createdAt! >= since }
        let first = inWindow.map { $0.createdAt! }.min() ?? now
        let weeks = min(budgetWeeks, max(1, Int((now.timeIntervalSince(first) / (7 * 86_400)).rounded(.up))))
        let confirmed = inWindow.filter { outcome($0, now: now) == .confirmed }
        let spent = sum(confirmed)
        let weeklyAverage = (spent / Double(weeks) * 100).rounded() / 100
        let monthlyAverage = (weeklyAverage * 52 / 12 * 100).rounded() / 100
        let continued = inWindow.filter { $0.decision == "continued" }
        let notConfirmed = continued.filter { outcome($0, now: now) != .confirmed }.count
        let span = weeks == 1 ? "Over the last week" : "Over the last \(weeks) weeks"
        let short = weeks < 4
        var facts: [String] = []
        if weeklyAverage > 0 && short {
            facts.append("Based on only \(plural(weeks, "week")) of checkouts, you spent about \(Money.format(weeklyAverage)) a week on confirmed purchases.")
        } else if weeklyAverage > 0 {
            facts.append("\(span), you spent about \(Money.format(weeklyAverage)) a week on confirmed purchases (about \(Money.format(monthlyAverage)) a month).")
        } else {
            facts.append("\(span), you had no confirmed purchases, so there's nothing to cap yet.")
        }
        if !continued.isEmpty {
            facts.append("Of your \(plural(continued.count, "“Buy anyway” checkout")), \(notConfirmed) (\(Int((Double(notConfirmed) / Double(continued.count) * 100).rounded()))%) didn't end in a confirmed order.")
        }
        var weeklyCap: Double?
        var dailyCap: Double?
        if weeklyAverage > 0 {
            let cap = roundTo(weeklyAverage * 0.8, weeklyAverage * 0.8 > 100 ? 10 : 5)
            weeklyCap = cap
            dailyCap = roundTo(cap / 7, 5)
            facts.append("A weekly cap of \(Money.format(cap)), about 20% below your average, would be a gentle place to start.")
            facts.append("That's about \(Money.format(dailyCap!)) a day.")
        }
        return Budget(facts: facts, weeklyAverage: weeklyAverage, monthlyAverage: short ? nil : monthlyAverage, weeklyCap: weeklyCap, dailyCap: dailyCap, weeks: weeks)
    }
}
