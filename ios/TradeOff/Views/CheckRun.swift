import Foundation
import Observation

/// One checkout check: the facts (in code), the impulse score and "Buy anyway" cooldown (on the
/// iPhone), the hybrid reality check, and the decision. The decision buttons never wait for
/// the reality check: choosing while it's still working records route 'pending', as the extension.
@Observable
final class CheckRun {
    enum Engine {
        /// No goal to compare with: no reality check.
        case none
        case loading
        case done(EngineResult)
        /// Both routes failed: the facts-only sentence is shown.
        case failed(String)
    }

    enum Saving: Equatable {
        case idle
        case saving
        case finished(UserData.WriteOutcome)
    }

    let amount: Double
    let item: String
    let store: String
    let link: URL?
    let goal: Goal?
    let facts: Facts?
    let monthlySavings: Double
    let monthlySavingsIsDefault: Bool
    let impulse: ImpulseScore
    let level: String
    let cooldownSeconds: Int
    let cooldownEndsAt: Date
    let rules: [RuleMatch]
    let context: PrivateContext

    private(set) var engine: Engine
    private(set) var choice: Choice?
    private(set) var saving: Saving = .idle
    /// "Still want it?" after Wait 24 hours: nil until the decision is saved.
    private(set) var reminder: RevisitScheduler.Outcome?
    /// The decision's document id, the same for every attempt and for its reminder.
    let decisionId = DecisionRecord.newId()
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var record: DecisionRecord?

    init(amount: Double, item: String, store: String, link: URL?, goal: Goal?, data: UserData, boss: BossConfig, now: Date = Date()) {
        self.amount = amount
        self.item = item
        self.store = store
        self.link = link
        self.goal = goal
        let monthly = (data.monthlySavings ?? 0) > 0 ? data.monthlySavings! : Money.defaultMonthlySavings
        monthlySavings = monthly
        monthlySavingsIsDefault = data.monthlySavings == nil
        facts = goal.map { computeFacts(cartTotal: amount, goal: $0, monthlySavings: monthly) }

        // The impulse score: what a shared link and the clock can tell. Stays on this iPhone.
        let arrival = ArrivalDetector.signals(for: link)
        let signals = ImpulseSignals(
            arrival: arrival,
            localHour: Calendar.current.component(.hour, from: now),
            sinceSaved: timeSinceSaved(data.decisions, store: store, itemName: item, amount: amount, now: now)
        )
        impulse = Impulse.score(signals)
        level = Impulse.level(impulse.score, config: boss)
        // Coach rules only ever add to the score's cooldown ("Wait 24 hours" is never locked).
        let matched = matchRules(data.rules, now: now, arrival: arrival, store: sanitizeText(store, max: 120),
                                 todayConfirmedTotal: data.decisionsLoaded ? todayConfirmedTotal(data.decisions, now: now) : nil)
        let applied = applyRules(baseSeconds: Impulse.cooldownSeconds(level, config: boss), matches: matched, maxSeconds: boss.maxCooldownSeconds)
        cooldownSeconds = applied.seconds
        cooldownEndsAt = now.addingTimeInterval(TimeInterval(applied.seconds))
        rules = applied.applied

        let time = now.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(Locale(identifier: "en_US")))
        context = PrivateContext(
            impulseScore: impulse.score,
            impulseLevel: level,
            impulseReasons: impulse.reasons.map(\.label),
            item: item.isEmpty ? "this item" : item,
            store: store.isEmpty ? "this store" : store,
            arrivedVia: ArrivalDetector.label(for: link),
            localTime: time
        )
        engine = facts == nil ? .none : .loading
    }

    /// Runs the reality check (again, for Retry).
    func start(remote: RemoteSettings, tone: Tone?) {
        guard let facts, choice == nil else { return }
        task?.cancel()
        engine = .loading
        let context = context
        task = Task {
            await remote.load()
            do {
                let result = try await RealityCheckEngine.run(facts: facts, context: context, settings: remote.engine, tone: tone)
                if !Task.isCancelled { engine = .done(result) }
            } catch {
                if !Task.isCancelled { engine = .failed(error.localizedDescription) }
            }
        }
    }

    /// What the reality check was at the moment of choosing (routeFor).
    var engineState: EngineState {
        switch engine {
        case .none, .loading: .pending
        case .done(let result): .done(route: result.route.rawValue, validated: result.validated)
        case .failed: .failed
        }
    }

    func decide(_ choice: Choice, data: UserData, revisitMinutes: Int = RevisitReminder.defaultMinutes) async {
        guard self.choice == nil else { return }
        self.choice = choice
        task?.cancel() // the answer no longer matters: the decision records what was showing
        record = DecisionRecord(choice: choice, amount: amount, store: store, itemName: item, goal: goal, facts: facts, engine: engineState, impulseLevel: level)
        await save(data: data, revisitMinutes: revisitMinutes)
    }

    /// Saves the decision (and again, for Retry after a failure).
    func save(data: UserData, revisitMinutes: Int = RevisitReminder.defaultMinutes) async {
        guard let record, saving != .saving else { return }
        saving = .saving
        let decidedAt = Date()
        let outcome = await data.recordDecision(record, id: decisionId, now: decidedAt)
        saving = .finished(outcome)
        // Saved, or queued (Firestore sends it when back online): remind once, on this iPhone.
        guard choice == .wait, outcome == .saved || outcome == .queued, reminder == nil else { return }
        reminder = await RevisitScheduler.schedule(RevisitReminder.Item(
            decisionId: decisionId, itemName: item, store: store, amount: amount, link: link,
            goalId: goal?.id, goalName: facts?.goalName, goalRemaining: facts?.remaining
        ), decidedAt: decidedAt, minutes: revisitMinutes)
    }
}
