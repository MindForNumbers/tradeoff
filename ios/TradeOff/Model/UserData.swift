import FirebaseFirestore
import Foundation
import Observation

/// The signed-in user's data, live from Firestore, in the same structure as the web app:
///   users/{uid}             monthlySavings, theme ('system' | 'light' | 'dark'), tone, rules
///   users/{uid}/goals       goalName, goalType, goalTarget, goalCurrent, createdAt
///   users/{uid}/intercepts  the newest 500 checkout decisions (for the calm streak, as on the web)
/// Writes only the theme (the same field the dashboard and the extension popup set) and new
/// checkout decisions (recordDecision, exactly like the extension).
@Observable
final class UserData {
    private(set) var monthlySavings: Double?
    private(set) var theme: ThemePreference?
    /// The user's own tone (set in the extension popup), or nil for the Remote Config default.
    private(set) var tone: Tone?
    /// The Coach rules (users/{uid}.rules), validated like the extension's parseRules.
    private(set) var rules: [CoachRule] = []
    /// The weekly check-in reminder (users/{uid}.checkin), or nil.
    private(set) var checkin: Checkin?
    /// "Let the cloud coach see store names" (users/{uid}.agentCloudStores), off by default.
    private(set) var agentCloudStores = false
    private(set) var goals: [Goal] = []
    private(set) var goalsLoaded = false
    private(set) var decisions: [Decision] = []
    private(set) var decisionsLoaded = false
    private(set) var errorMessage: String?

    var streak: Streak { decisionsLoaded ? computeStreak(decisions) : .none }

    @ObservationIgnored private var listeners: [ListenerRegistration] = []
    @ObservationIgnored private var uid: String?

    static let historyLimit = 500

    func start(uid: String) {
        guard uid != self.uid else { return }
        stop()
        self.uid = uid
        let db = Firestore.firestore()
        let user = db.collection("users").document(uid)

        listeners.append(user.addSnapshotListener { @Sendable [weak self] snap, error in
            let message = error.map(Self.friendly)
            let data = snap?.data() ?? [:]
            let monthly = Self.positiveNumber(data["monthlySavings"])
            let theme = (data["theme"] as? String).flatMap(ThemePreference.init(rawValue:))
            let tone = (data["tone"] as? String).flatMap(Tone.init(rawValue:))
            let rules = CoachRule.parseList(data["rules"])
            let checkin = Checkin.parse(data["checkin"])
            let stores = (data["agentCloudStores"] as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() && $0.boolValue } ?? false
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.monthlySavings = monthly
                self.theme = theme
                self.tone = tone
                self.rules = rules
                self.checkin = checkin
                self.agentCloudStores = stores
                self.shareRunway()
            }
        })

        listeners.append(user.collection("goals").order(by: "createdAt", descending: true).addSnapshotListener { @Sendable [weak self] snap, error in
            let message = error.map(Self.friendly)
            let goals = snap?.documents.map(Self.goal(from:)) ?? []
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.goals = goals
                self.goalsLoaded = true
                self.shareRunway()
            }
        })

        listeners.append(user.collection("intercepts").order(by: "createdAt", descending: true).limit(to: Self.historyLimit).addSnapshotListener { @Sendable [weak self] snap, error in
            let message = error.map(Self.friendly)
            let decisions = snap?.documents.map(Self.decision(from:)) ?? []
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.decisions = decisions
                self.decisionsLoaded = true
                // A waited decision deleted or decided again elsewhere: cancel its reminder.
                Task { await RevisitScheduler.reconcile(with: decisions) }
            }
        })
    }

    func stop() {
        let wasSignedIn = uid != nil
        listeners.forEach { $0.remove() }
        listeners = []
        if wasSignedIn {
            // Nothing about this account stays behind: the card's text, the reminders.
            AlwaysOnStore().clearAll()
            Task { await RevisitScheduler.cancelAll() }
        }
        uid = nil
        monthlySavings = nil
        theme = nil
        tone = nil
        rules = []
        checkin = nil
        agentCloudStores = false
        goals = []
        goalsLoaded = false
        decisions = []
        decisionsLoaded = false
        errorMessage = nil
    }

    /// The always-on card's text (AlwaysOnStore), kept current on this iPhone as goals and
    /// monthly savings change, so the card never waits for the network.
    private func shareRunway() {
        guard goalsLoaded else { return }
        AlwaysOnStore().saveRunway(RunwaySnapshot.make(goals: goals, monthlySavings: monthlySavings))
    }

    /// Saves the theme to users/{uid}.theme, which the dashboard and the extension follow too.
    func saveTheme(_ theme: ThemePreference) {
        guard let uid else { return }
        Firestore.firestore().collection("users").document(uid).setData(
            ["theme": theme.rawValue, "updatedAt": FieldValue.serverTimestamp()],
            merge: true
        ) { @Sendable error in
            #if DEBUG
            if let error { print("[TradeOff] saving the theme failed:", error) }
            #endif
        }
    }

    enum WriteOutcome: Equatable {
        /// Firestore has it.
        case saved
        /// No answer yet (offline): Firestore keeps it and sends it when the connection is back.
        case queued
        case signedOut
        case failed(String)
    }

    /// Saves one decision to users/{uid}/intercepts/{new id}: the extension's fields
    /// (DecisionRecord) with createdAt in server time and, for "Wait 24 hours", revisitAfter.
    /// One document id (`id`, chosen by the caller so a reminder can refer to it) for every
    /// attempt, so a retry never makes a second record. Rejected: retried once after a second.
    /// No answer in 15 s: queued (as the extension's writeWithOneRetry).
    func recordDecision(_ record: DecisionRecord, id: String, now: Date = Date()) async -> WriteOutcome {
        guard let uid else { return .signedOut }
        #if DEBUG
        if uid == Self.demoUID { return .saved }
        #endif
        var data = record.fields
        data["createdAt"] = FieldValue.serverTimestamp()
        if let revisit = record.revisitAfter(now: now) { data["revisitAfter"] = Timestamp(date: revisit) }
        let ref = Firestore.firestore().collection("users").document(uid).collection("intercepts").document(id)
        for attempt in 1...2 {
            switch await Self.settle({ ref.setData($0, completion: $1) }, data) {
            case .saved: return .saved
            case .queued: return .queued
            case .signedOut: return .signedOut
            case .failed(let message):
                #if DEBUG
                print("[TradeOff] saving the decision failed (attempt \(attempt)):", message)
                #endif
                if attempt == 2 { return .failed(message) }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        return .failed("Couldn’t save the decision.")
    }

    // MARK: - Confirming a purchase ("I bought it" / "I didn't buy it")

    /// Marks a "Went ahead" decision as bought (confirmed: true) or as changed your mind
    /// (confirmed: false), once: the only update firestore.rules allows on a decision
    /// (validConfirmation: confirmed and confirmedAt, once, confirmed: true within a day).
    func confirmDecision(_ decision: Decision, bought: Bool) async -> WriteOutcome {
        guard let uid else { return .signedOut }
        guard decision.decision == "continued", decision.confirmed == nil else { return .failed("This decision is already settled.") }
        #if DEBUG
        if uid == Self.demoUID {
            if let i = decisions.firstIndex(where: { $0.id == decision.id }) { decisions[i].confirmed = bought }
            return .saved
        }
        #endif
        let ref = Firestore.firestore().collection("users").document(uid).collection("intercepts").document(decision.id)
        return await Self.settle({ ref.updateData($0, completion: $1) }, ["confirmed": bought, "confirmedAt": FieldValue.serverTimestamp()])
    }

    // MARK: - Apply on an action card (the same writers as the dashboard's agentApply.js)

    /// Applies a proposal after checking it again; Firestore's rules check it once more.
    func apply(_ proposal: Proposal) async -> WriteOutcome {
        guard let uid else { return .signedOut }
        #if DEBUG
        if uid == Self.demoUID { return .saved }
        #endif
        let user = Firestore.firestore().collection("users").document(uid)
        switch proposal {
        case .rule(let proposed):
            var raw = proposed.firestoreData
            raw["id"] = CoachRule.newId()
            raw["enabled"] = true
            guard let rule = CoachRule.parse(raw), rules.count < CoachRule.maxRules else { return .failed("That suggestion isn’t valid any more.") }
            let all = (rules + [rule]).map(\.firestoreData)
            return await Self.settle({ user.setData($0, merge: true, completion: $1) }, ["rules": all, "updatedAt": FieldValue.serverTimestamp()])
        case .monthlySavings(let amount):
            guard amount >= 1, amount <= 1_000_000 else { return .failed("That suggestion isn’t valid any more.") }
            return await Self.settle({ user.setData($0, merge: true, completion: $1) }, ["monthlySavings": (amount * 100).rounded() / 100, "updatedAt": FieldValue.serverTimestamp()])
        case .goal(let name, let type, let target):
            let clean = sanitizeText(name, max: 80)
            guard !clean.isEmpty, AgentTools.goalTypes.contains(type), target > 0, target <= 1e9 else { return .failed("That suggestion isn’t valid any more.") }
            let ref = user.collection("goals").document()
            return await Self.settle({ ref.setData($0, completion: $1) }, [
                "goalName": clean, "goalType": type, "goalTarget": (target * 100).rounded() / 100, "goalCurrent": 0,
                "createdAt": FieldValue.serverTimestamp(), "updatedAt": FieldValue.serverTimestamp(),
            ])
        case .checkin(let day, let time):
            guard Checkin.parse(["day": day, "time": time, "enabled": true]) != nil else { return .failed("That suggestion isn’t valid any more.") }
            return await Self.settle({ user.setData($0, merge: true, completion: $1) }, ["checkin": ["day": day, "time": time, "enabled": true], "updatedAt": FieldValue.serverTimestamp()])
        }
    }

    /// A write with a 15 s limit: saved, queued (no answer yet: Firestore keeps the write and sends
    /// it when back online) or failed. Safe whichever thread Firestore calls back on.
    private static func settle(_ write: ([String: Any], @escaping @Sendable ((any Error)?) -> Void) -> Void, _ data: [String: Any]) async -> WriteOutcome {
        await withCheckedContinuation { (continuation: CheckedContinuation<WriteOutcome, Never>) in
            let once = ResumeOnce(continuation)
            write(data) { @Sendable error in once.resume(error.map { .failed(friendly($0)) } ?? .saved) }
            DispatchQueue.global().asyncAfter(deadline: .now() + 15) { once.resume(.queued) }
        }
    }

    #if DEBUG
    static let demoUID = "demo"

    /// Made-up data for screenshots and previews (launch argument -TradeOffDemo). Never in release.
    static let demoData = demo()

    static func demo() -> UserData {
        let data = UserData()
        data.uid = demoUID
        let day: TimeInterval = 86_400
        let now = Date()
        data.monthlySavings = 600
        data.theme = nil
        data.goals = [
            Goal(id: "g1", name: "Lisbon trip", type: "trip", target: 3000, current: 1200, createdAt: now),
            Goal(id: "g2", name: "Emergency fund", type: "savings", target: 10000, current: 4300, createdAt: now - day),
            Goal(id: "g3", name: "Index fund", type: "investment", target: 5000, current: 550, createdAt: now - 2 * day),
        ]
        data.goalsLoaded = true
        var decisions: [Decision] = []
        for i in 0..<20 {
            let ago = Double(i) * day
            let kind = i % 3 == 0 ? "continued" : "saved"
            let breaksStreak = i == 15 // a confirmed high-impulse purchase 15 days ago
            let items = [("Aurora Wireless Earbuds", "Northwind Supply (demo)", 249.99), ("Linen overshirt", "everlane.com", 88), ("Trail runners", "allbirds.com", 135), ("Desk lamp", "amazon.com", 42.5)]
            let (item, store, amount) = items[i % items.count]
            decisions.append(Decision(
                decision: kind, confirmed: breaksStreak ? true : nil, impulseLevel: breaksStreak ? "high" : "low",
                createdAt: now.addingTimeInterval(-ago - 3600), id: "d\(i)", amount: amount, store: store, itemName: item,
                goalName: i % 2 == 0 ? "Lisbon trip" : "Emergency fund", route: ["on-device", "cloud", "pending", "fallback"][i % 4]
            ))
        }
        data.decisions = decisions
        data.decisionsLoaded = true
        data.shareRunway()
        return data
    }
    #endif

    // MARK: - Reading documents (nonisolated: runs in Firestore's callback)

    nonisolated private static func positiveNumber(_ value: Any?) -> Double? {
        guard let n = (value as? NSNumber)?.doubleValue, n.isFinite, n > 0 else { return nil }
        return n
    }

    nonisolated private static func number(_ value: Any?) -> Double {
        guard let n = (value as? NSNumber)?.doubleValue, n.isFinite else { return 0 }
        return n
    }

    nonisolated private static func goal(from doc: QueryDocumentSnapshot) -> Goal {
        let data = doc.data(with: .estimate)
        return Goal(
            id: doc.documentID,
            name: (data["goalName"] as? String) ?? "Goal",
            type: (data["goalType"] as? String) ?? "savings",
            target: number(data["goalTarget"]),
            current: number(data["goalCurrent"]),
            createdAt: (data["createdAt"] as? Timestamp)?.dateValue()
        )
    }

    nonisolated private static func decision(from doc: QueryDocumentSnapshot) -> Decision {
        let data = doc.data(with: .estimate)
        let raw = data["decision"] as? String
        let level = data["impulseLevel"] as? String
        let route = data["route"] as? String
        return Decision(
            decision: raw == "saved" || raw == "continued" ? raw! : "bought",
            confirmed: data["confirmed"] as? Bool,
            impulseLevel: ["low", "medium", "high"].contains(level ?? "") ? level : nil,
            createdAt: (data["createdAt"] as? Timestamp)?.dateValue(),
            id: doc.documentID,
            amount: number(data["amount"]),
            store: (data["store"] as? String) ?? "",
            itemName: (data["itemName"] as? String) ?? "",
            goalName: data["goalName"] as? String,
            route: ["on-device", "cloud", "pending", "fallback"].contains(route ?? "") ? route! : "fallback",
            intent: Intents.all.contains(data["intent"] as? String ?? "") ? data["intent"] as? String : nil
        )
    }

    nonisolated private static func friendly(_ error: Error) -> String {
        let code = FirestoreErrorCode.Code(rawValue: (error as NSError).code)
        switch code {
        case .permissionDenied: return "TradeOff couldn’t read your data (permission denied). Try signing out and in again."
        case .unavailable: return "You’re offline. Your data will appear when you reconnect."
        default: return "Couldn’t load your data. Try again in a moment."
        }
    }
}

/// Resumes a continuation once, from any thread (a write's answer or its time limit, whichever
/// comes first).
nonisolated final class ResumeOnce<T: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<T, Never>?

    init(_ continuation: CheckedContinuation<T, Never>) { self.continuation = continuation }

    func resume(_ value: T) {
        lock.lock()
        let c = continuation
        continuation = nil
        lock.unlock()
        c?.resume(returning: value)
    }
}
