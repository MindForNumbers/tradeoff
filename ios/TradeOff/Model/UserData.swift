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

        listeners.append(user.addSnapshotListener { [weak self] snap, error in
            let message = error.map(Self.friendly)
            let data = snap?.data() ?? [:]
            let monthly = Self.positiveNumber(data["monthlySavings"])
            let theme = (data["theme"] as? String).flatMap(ThemePreference.init(rawValue:))
            let tone = (data["tone"] as? String).flatMap(Tone.init(rawValue:))
            let rules = CoachRule.parseList(data["rules"])
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.monthlySavings = monthly
                self.theme = theme
                self.tone = tone
                self.rules = rules
            }
        })

        listeners.append(user.collection("goals").order(by: "createdAt", descending: true).addSnapshotListener { [weak self] snap, error in
            let message = error.map(Self.friendly)
            let goals = snap?.documents.map(Self.goal(from:)) ?? []
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.goals = goals
                self.goalsLoaded = true
            }
        })

        listeners.append(user.collection("intercepts").order(by: "createdAt", descending: true).limit(to: Self.historyLimit).addSnapshotListener { [weak self] snap, error in
            let message = error.map(Self.friendly)
            let decisions = snap?.documents.map(Self.decision(from:)) ?? []
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.decisions = decisions
                self.decisionsLoaded = true
            }
        })
    }

    func stop() {
        listeners.forEach { $0.remove() }
        listeners = []
        uid = nil
        monthlySavings = nil
        theme = nil
        tone = nil
        rules = []
        goals = []
        goalsLoaded = false
        decisions = []
        decisionsLoaded = false
        errorMessage = nil
    }

    /// Saves the theme to users/{uid}.theme, which the dashboard and the extension follow too.
    func saveTheme(_ theme: ThemePreference) {
        guard let uid else { return }
        Firestore.firestore().collection("users").document(uid).setData(
            ["theme": theme.rawValue, "updatedAt": FieldValue.serverTimestamp()],
            merge: true
        ) { error in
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
    /// One document id for both attempts, so a retry never makes a second record. Rejected:
    /// retried once after a second. No answer in 15 s: queued (as the extension's writeWithOneRetry).
    func recordDecision(_ record: DecisionRecord, now: Date = Date()) async -> WriteOutcome {
        guard let uid else { return .signedOut }
        #if DEBUG
        if uid == Self.demoUID { return .saved }
        #endif
        var data = record.fields
        data["createdAt"] = FieldValue.serverTimestamp()
        if let revisit = record.revisitAfter(now: now) { data["revisitAfter"] = Timestamp(date: revisit) }
        let ref = Firestore.firestore().collection("users").document(uid).collection("intercepts").document()
        for attempt in 1...2 {
            switch await Self.write(ref, data, timeout: 15) {
            case .none:
                return .queued
            case .some(nil):
                return .saved
            case .some(let error?):
                #if DEBUG
                print("[TradeOff] saving the decision failed (attempt \(attempt)):", error)
                #endif
                if attempt == 2 { return .failed(Self.friendly(error)) }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        return .failed("Couldn’t save the decision.")
    }

    /// setData with a time limit: nil if Firestore hasn't answered in time (the write stays
    /// queued), else the error or nil. Firestore calls back on the main queue.
    private static func write(_ ref: DocumentReference, _ data: [String: Any], timeout: TimeInterval) async -> Error?? {
        await withCheckedContinuation { (continuation: CheckedContinuation<Error??, Never>) in
            var finished = false
            ref.setData(data) { error in
                MainActor.assumeIsolated {
                    guard !finished else { return }
                    finished = true
                    continuation.resume(returning: .some(error))
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
                guard !finished else { return }
                finished = true
                continuation.resume(returning: .none)
            }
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
            route: ["on-device", "cloud", "pending", "fallback"].contains(route ?? "") ? route! : "fallback"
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
