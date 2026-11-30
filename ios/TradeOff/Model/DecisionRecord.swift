import Foundation

/// What the reality check had become when the user chose (routeFor in the extension).
nonisolated enum EngineState: Equatable, Sendable {
    /// Still working, or never ran (no goal to compare with).
    case pending
    /// A model answered: "on-device" or "cloud", and whether its sentence passed the fact check.
    case done(route: String, validated: Bool)
    /// Both routes failed: the facts-only sentence was shown.
    case failed
}

nonisolated enum Choice: Sendable {
    /// "Wait 24 hours"
    case wait
    /// "Buy anyway"
    case buy
}

/// One decision, as users/{uid}/intercepts/{id} stores it: the same fields and values as the
/// extension's recordDecision (extension/offscreen/userData.js), plus source 'ios'. Pure:
/// the writer (UserData.recordDecision) adds createdAt (server time) and revisitAfter.
nonisolated struct DecisionRecord: Sendable {
    var decision: String
    var amount: Double
    var goalId: String?
    var goalName: String?
    var store: String
    var itemName: String
    var route: String
    var validated: Bool
    var daysDelayed: Int?
    var percentOfRemaining: Int?
    var impulseLevel: String?

    static let source = "ios"

    /// A new document id, chosen before the first write (Firestore's own form: 20 letters and
    /// digits), so every retry and the "Still want it?" reminder refer to the same decision.
    static func newId() -> String {
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
        var rng = SystemRandomNumberGenerator()
        return String((0..<20).map { _ in chars.randomElement(using: &rng)! })
    }
    /// "Wait 24 hours": when to check back. No money moved, so the goal's amount is unchanged.
    static let revisitAfter: TimeInterval = 24 * 60 * 60

    init(choice: Choice, amount: Double, store: String, itemName: String, goal: Goal?, facts: Facts?, engine: EngineState, impulseLevel: String?) {
        decision = choice == .wait ? "saved" : "continued" // stored values, unchanged since R2
        self.amount = (amount * 100).rounded() / 100
        let compared = goal != nil && facts != nil
        goalId = compared ? goal!.id : nil
        goalName = compared ? { let name = sanitizeText(facts!.goalName, max: 200); return name.isEmpty ? "your goal" : name }() : nil
        self.store = sanitizeText(store, max: 120)
        self.itemName = sanitizeText(itemName, max: 200)
        switch engine {
        case .done(let route, let ok):
            self.route = route
            validated = ok
        case .failed:
            route = "fallback"
            validated = false
        case .pending:
            route = "pending"
            validated = false
        }
        daysDelayed = compared ? facts!.daysDelayed : nil
        percentOfRemaining = compared ? facts!.percentOfRemaining : nil
        self.impulseLevel = ["low", "medium", "high"].contains(impulseLevel ?? "") ? impulseLevel : nil
    }

    /// The document's fields except createdAt and revisitAfter (null as NSNull, as Firestore wants).
    var fields: [String: Any] {
        [
            "decision": decision,
            "amount": amount,
            "goalId": goalId ?? NSNull(),
            "goalName": goalName ?? NSNull(),
            "store": store,
            "itemName": itemName,
            "route": route,
            "validated": validated,
            "daysDelayed": daysDelayed.map { $0 as Any } ?? NSNull(),
            "percentOfRemaining": percentOfRemaining.map { $0 as Any } ?? NSNull(),
            "intent": NSNull(),
            "impulseLevel": impulseLevel ?? NSNull(),
            "source": Self.source,
        ]
    }

    /// revisitAfter for "Wait 24 hours" (24 hours from `now`); nil for "Buy anyway".
    func revisitAfter(now: Date) -> Date? {
        decision == "saved" ? now.addingTimeInterval(Self.revisitAfter) : nil
    }
}

/// The same "Wait 24 hours" purchase seen again: time since it was last held back (within 7
/// days), for the impulse score ("Back within 24 hours" / "Waited 24 hours"). The extension keys
/// it by store, total and item; so does this.
nonisolated func timeSinceSaved(_ decisions: [Decision], store: String, itemName: String, amount: Double, now: Date) -> TimeInterval? {
    let cents = Int((amount * 100).rounded())
    let store = sanitizeText(store, max: 120)
    let item = sanitizeText(itemName, max: 200)
    let match = decisions
        .filter { $0.decision == "saved" && $0.store == store && $0.itemName == item && Int(($0.amount * 100).rounded()) == cents }
        .compactMap(\.createdAt)
        .filter { $0 <= now && now.timeIntervalSince($0) < Impulse.waitedWindow }
        .max()
    return match.map { now.timeIntervalSince($0) }
}

/// Today's confirmed purchases in dollars (the daily cap rule), summed in cents.
nonisolated func todayConfirmedTotal(_ decisions: [Decision], now: Date, calendar: Calendar = .current) -> Double {
    let start = calendar.startOfDay(for: now)
    let cents = decisions
        .filter { $0.decision == "continued" && $0.confirmed == true && ($0.createdAt.map { $0 >= start } ?? false) }
        .reduce(0) { $0 + Int(($1.amount * 100).rounded()) }
    return Double(cents) / 100
}
