import Foundation

/// What the always-on check keeps on this iPhone, in the App Group TradeOff shares with its
/// extensions (a free Personal Team can use App Groups). Nothing here leaves the iPhone:
///   - the goal-runway card's text, written by the app whenever goals or monthly savings change,
///     so the card can show it instantly when a shopping app opens (no network, no sign-in wait);
///   - the launch passes: TradeOff is sending you back to a shopping app, so the trigger that
///     return causes is answered silently (otherwise the card would loop);
///   - when the card was last shown for each app: at most once per app per 30 minutes.
/// Pure apart from the UserDefaults it's given; tests pass their own.
nonisolated struct AlwaysOnStore: @unchecked Sendable {
    static let appGroup = "group.com.mindfornumbers.tradeoff"
    /// A launch pass covers the trigger caused by TradeOff opening the app, a few seconds later.
    static let passLifetime: TimeInterval = 60
    /// The card shows at most once per app in this time ("Just browsing" starts it again).
    static let quietPeriod: TimeInterval = 30 * 60

    private enum Key {
        static let runway = "alwaysOn.runway"
        static let passes = "alwaysOn.passes"
        static let shown = "alwaysOn.shown"
        static let browsing = "alwaysOn.browsing"
    }

    let defaults: UserDefaults

    /// The App Group's defaults; the app's own if the group isn't available (it still works,
    /// as the App Intent runs in the app's process).
    init(defaults: UserDefaults? = nil) {
        self.defaults = defaults ?? UserDefaults(suiteName: Self.appGroup) ?? .standard
    }

    // MARK: The trigger

    enum Verdict: Equatable, Sendable {
        /// Show the card (and remember that it was shown).
        case show
        /// TradeOff just sent the user here: stay silent (the pass is used up).
        case returning
        /// Shown for this app less than 30 minutes ago: stay silent.
        case shownRecently
    }

    /// Decides what one "app opened" trigger does, and remembers it.
    func admit(_ app: String, now: Date = Date()) -> Verdict {
        var passes = dates(Key.passes).filter { $0.value > now }
        if passes[app] != nil {
            passes[app] = nil
            save(passes, Key.passes)
            return .returning
        }
        save(passes, Key.passes)
        var shown = dates(Key.shown)
        if let last = shown[app], last <= now, now.timeIntervalSince(last) < Self.quietPeriod {
            return .shownRecently
        }
        shown[app] = now
        save(shown, Key.shown)
        return .show
    }

    /// TradeOff is about to open `app`: its next trigger, within a minute, returns silently.
    func grantPass(_ app: String, now: Date = Date()) {
        var passes = dates(Key.passes).filter { $0.value > now }
        passes[app] = now.addingTimeInterval(Self.passLifetime)
        save(passes, Key.passes)
    }

    /// "Just browsing": quiet for this app for the next 30 minutes, counted from now.
    func markBrowsing(_ app: String, now: Date = Date()) {
        var shown = dates(Key.shown)
        shown[app] = now
        save(shown, Key.shown)
        var browsing = dates(Key.browsing)
        browsing[app] = now
        save(browsing, Key.browsing)
    }

    /// True if "Just browsing" was tapped for this app within the quiet period (the card then
    /// says so instead of asking again).
    func isBrowsing(_ app: String, now: Date = Date()) -> Bool {
        guard let at = dates(Key.browsing)[app] else { return false }
        return at <= now && now.timeIntervalSince(at) < Self.quietPeriod
    }

    // MARK: The card's text

    func saveRunway(_ snapshot: RunwaySnapshot?) {
        if let snapshot, let data = try? JSONEncoder().encode(snapshot) {
            defaults.set(data, forKey: Key.runway)
        } else {
            defaults.removeObject(forKey: Key.runway)
        }
    }

    var runway: RunwaySnapshot? {
        defaults.data(forKey: Key.runway).flatMap { try? JSONDecoder().decode(RunwaySnapshot.self, from: $0) }
    }

    /// Forgets the launch passes and quiet periods (debug: -TradeOffResetAlwaysOn).
    func resetTriggers() {
        [Key.passes, Key.shown, Key.browsing].forEach(defaults.removeObject(forKey:))
    }

    /// Signing out: nothing about the user stays behind.
    func clearAll() {
        [Key.runway, Key.passes, Key.shown, Key.browsing].forEach(defaults.removeObject(forKey:))
    }

    // MARK: Storage

    private func dates(_ key: String) -> [String: Date] {
        (defaults.dictionary(forKey: key) as? [String: Double] ?? [:]).mapValues { Date(timeIntervalSince1970: $0) }
    }

    private func save(_ values: [String: Date], _ key: String) {
        defaults.set(values.mapValues(\.timeIntervalSince1970), forKey: key)
    }
}

/// The goal-runway card's text, computed in code by the app (the same goal as Home's runway
/// line: the unfinished goal closest to done at the monthly savings).
nonisolated struct RunwaySnapshot: Codable, Equatable, Sendable {
    /// "Your Stocks goal is about 6 weeks away"
    var headline: String
    /// "$1,600 to go at $500 a month"
    var detail: String?

    static func make(goals: [Goal], monthlySavings: Double?) -> RunwaySnapshot {
        let monthly = (monthlySavings ?? 0) > 0 ? monthlySavings! : Money.defaultMonthlySavings
        let list = goals.filter { $0.target > 0 }
        if list.isEmpty { return RunwaySnapshot(headline: "Add a goal to see how far away it is", detail: nil) }
        guard let nearest = nearestOpenGoal(list, monthly: monthly) else {
            return RunwaySnapshot(headline: list.count == 1 ? "\(yourGoal(list[0].name)) is fully funded" : "All \(list.count) of your goals are fully funded", detail: nil)
        }
        let suffix = (monthlySavings ?? 0) > 0 ? "" : " (the default until you set yours)"
        return RunwaySnapshot(
            headline: "\(yourGoal(nearest.goal.name)) is \(formatDuration(days: nearest.days)) away",
            detail: "\(Money.short(nearest.goal.needed)) to go at \(Money.short(monthly)) a month\(suffix)"
        )
    }

    /// Before the app has run (or after signing out).
    static let notSetUp = RunwaySnapshot(headline: "Open TradeOff once to see your goal here", detail: nil)
}
