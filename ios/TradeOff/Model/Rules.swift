import Foundation

// The same rules as the web dashboard, ported to Swift (pure, no Firebase), so the iPhone app
// and the dashboard always agree:
//   - goal runway and durations: src/lib/runway.js, src/lib/opportunityMath.js
//   - decision status and the calm streak: src/lib/decisionStatus.js, src/lib/wrappedStats.js
// TradeOffTests checks them against the web app's own test cases.

nonisolated enum Money {
    /// The default monthly savings until the user sets theirs (DEFAULT_MONTHLY_SAVINGS).
    static let defaultMonthlySavings: Double = 500
    static let daysPerMonth = 30.44

    private static let style = FloatingPointFormatStyle<Double>.Currency(code: "USD").locale(Locale(identifier: "en_US"))

    /// "$1,234.56"
    static func format(_ amount: Double) -> String { amount.formatted(style) }

    /// "$600", "$612.50": whole amounts without ".00".
    static func short(_ amount: Double) -> String {
        let text = format(amount)
        return text.hasSuffix(".00") ? String(text.dropLast(3)) : text
    }
}

/// "1 day", "6 days", "about 2 weeks" (under 3 months), else "about 6.3 months".
nonisolated func formatDuration(days: Double) -> String {
    if days < 7 {
        let n = max(1, Int(days.rounded()))
        return "\(n) \(Int(days.rounded()) == 1 ? "day" : "days")"
    }
    let months = days / Money.daysPerMonth
    if months < 3 {
        let weeks = max(1, Int((days / 7).rounded()))
        return "about \(weeks) \(weeks == 1 ? "week" : "weeks")"
    }
    return "about \(String(format: "%.1f", (months * 10).rounded() / 10)) months"
}

nonisolated struct Goal: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var type: String
    var target: Double
    var current: Double
    var createdAt: Date?

    var needed: Double { max(0, target - current) }
    /// 0...1
    var progress: Double { target > 0 ? min(1, max(0, current / target)) : 0 }
}

/// "Your trip goal" ("Your Emergency goal" when the name already ends in goal).
nonisolated func yourGoal(_ name: String) -> String {
    let trimmed = name.trimmingCharacters(in: .whitespaces)
    return "Your \(trimmed)\(trimmed.lowercased().hasSuffix(" goal") || trimmed.lowercased() == "goal" ? "" : " goal")"
}

/// The unfinished goal closest to done at `monthly` savings, and how many days away it is.
nonisolated func nearestOpenGoal(_ goals: [Goal], monthly: Double) -> (goal: Goal, days: Double)? {
    goals
        .filter { $0.target > 0 && $0.target - $0.current > 0 }
        .map { (goal: $0, days: ($0.target - $0.current) / monthly * Money.daysPerMonth) }
        .min { $0.days < $1.days }
}

/// The goal-runway line: the unfinished goal closest to done at the monthly savings.
nonisolated func goalRunway(goals: [Goal], monthlySavings: Double?) -> String {
    let monthly = (monthlySavings ?? 0) > 0 ? monthlySavings! : Money.defaultMonthlySavings
    let list = goals.filter { $0.target > 0 }
    if list.isEmpty { return "Add a goal to see how far away it is." }
    guard let nearest = nearestOpenGoal(list, monthly: monthly) else {
        return list.count == 1 ? "\(yourGoal(list[0].name)) is fully funded." : "All \(list.count) of your goals are fully funded."
    }
    let suffix = (monthlySavings ?? 0) > 0 ? "" : " (the default until you set yours)"
    return "\(yourGoal(nearest.goal.name)) is \(formatDuration(days: nearest.days)) away at \(Money.short(monthly)) a month\(suffix)."
}

/// A checkout decision (users/{uid}/intercepts): what the streak and the Activity list need.
nonisolated struct Decision: Equatable, Sendable, Identifiable {
    /// 'saved', 'continued', or 'bought' (records from before R2)
    var decision: String
    var confirmed: Bool?
    /// 'low', 'medium', 'high', or nil
    var impulseLevel: String?
    var createdAt: Date?
    var id: String = UUID().uuidString
    var amount: Double = 0
    var store: String = ""
    var itemName: String = ""
    var goalName: String?
    /// 'on-device' | 'cloud' | 'pending' | 'fallback' (anything unknown reads as 'fallback', as on the web)
    var route: String = "fallback"
    /// The overlay's "What's behind this one?" tag: planned, upgrade, stress, boredom, fomo, or nil
    var intent: String?
}

nonisolated enum DecisionStatus: Equatable, Sendable {
    case saved, bought, continued, didntBuy
}

/// Orders are confirmed within this window after "Buy anyway"; after it, "Changed your mind".
nonisolated let confirmWindow: TimeInterval = 24 * 60 * 60

nonisolated func decisionStatus(_ d: Decision, now: Date) -> DecisionStatus {
    if d.decision == "saved" { return .saved }
    if d.decision != "continued" { return .bought }
    if d.confirmed == true { return .bought }
    if d.confirmed == false { return .didntBuy }
    guard let at = d.createdAt, now.timeIntervalSince(at) >= confirmWindow else { return .continued }
    return .didntBuy
}

nonisolated struct Streak: Equatable, Sendable {
    var current: Int
    var best: Int
    var started: Bool

    static let none = Streak(current: 0, best: 0, started: false)

    /// Positive, never-shaming copy (streakCopy): the title, and "Best: N days" or "".
    var title: String {
        if !started { return "Your calm streak starts with your first checkout" }
        return current == 0 ? "A fresh start today" : current == 1 ? "1 calm day" : "\(current) calm days in a row"
    }

    var bestText: String { started && best > 0 ? "Best: \(best) \(best == 1 ? "day" : "days")" : "" }
}

/// A local calendar day as a whole number (DST-safe), for counting days in a row.
nonisolated func dayNumber(_ date: Date, calendar: Calendar = .current) -> Int {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = TimeZone(identifier: "UTC")!
    let midnight = utc.date(from: DateComponents(year: c.year, month: c.month, day: c.day))!
    return Int((midnight.timeIntervalSince1970 / 86_400).rounded())
}

/// Calm-day streak: consecutive days, up to today, with no confirmed purchase made at a high
/// impulse level. Counting starts on the first day TradeOff recorded a decision.
nonisolated func computeStreak(_ records: [Decision], now: Date = Date(), calendar: Calendar = .current) -> Streak {
    let dated = records.filter { $0.createdAt != nil }
    guard !dated.isEmpty else { return .none }
    let today = dayNumber(now, calendar: calendar)
    let first = dated.map { dayNumber($0.createdAt!, calendar: calendar) }.min()!
    let breaks = Set(
        dated
            .filter { $0.impulseLevel == "high" && decisionStatus($0, now: now) == .bought }
            .map { dayNumber($0.createdAt!, calendar: calendar) }
    )
    var run = 0
    var best = 0
    var day = max(first, today - 3650)
    while day <= today {
        run = breaks.contains(day) ? 0 : run + 1
        best = max(best, run)
        day += 1
    }
    return Streak(current: run, best: best, started: first <= today)
}
