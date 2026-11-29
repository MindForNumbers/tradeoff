import FirebaseFirestore
import Foundation
import Observation

/// The signed-in user's data, live from Firestore, in the same structure as the web app:
///   users/{uid}             monthlySavings, theme ('system' | 'light' | 'dark')
///   users/{uid}/goals       goalName, goalType, goalTarget, goalCurrent, createdAt
///   users/{uid}/intercepts  the newest 500 checkout decisions (for the calm streak, as on the web)
/// Read only, except the theme (the same field the dashboard and the extension popup set).
@Observable
final class UserData {
    private(set) var monthlySavings: Double?
    private(set) var theme: ThemePreference?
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
            Task { @MainActor in
                guard let self else { return }
                if let message { self.errorMessage = message; return }
                self.monthlySavings = monthly
                self.theme = theme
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

    #if DEBUG
    /// Made-up data for screenshots and previews (launch argument -TradeOffDemo). Never in release.
    static let demoData = demo()

    static func demo() -> UserData {
        let data = UserData()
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
            decisions.append(Decision(decision: kind, confirmed: breaksStreak ? true : nil, impulseLevel: breaksStreak ? "high" : "low", createdAt: now.addingTimeInterval(-ago)))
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
        return Decision(
            decision: raw == "saved" || raw == "continued" ? raw! : "bought",
            confirmed: data["confirmed"] as? Bool,
            impulseLevel: ["low", "medium", "high"].contains(level ?? "") ? level : nil,
            createdAt: (data["createdAt"] as? Timestamp)?.dateValue()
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
