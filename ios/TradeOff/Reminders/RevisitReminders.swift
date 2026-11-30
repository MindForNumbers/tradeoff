import Foundation
import UserNotifications

/// "Still want it?": after Wait 24 hours, one local notification at revisitAfter (Remote Config
/// ios_revisit_minutes, 1440 by default, can bring it forward for a demo). Local only: scheduled
/// and shown by this iPhone, no server and no push. Its text is built here, in code.
///   Still want it   opens the Check tab with the item, store, price and goal filled in
///   Skip it         nothing to change: the decision is already Waiting (held back), and
///                   firestore.rules allow no update to it; the notification just goes away
/// Cancelled when the decision changes sooner (deleted, or decided again from the dashboard, the
/// extension or this iPhone) and when signing out.
nonisolated enum RevisitReminder {
    static let category = "tradeoff.revisit"
    static let stillWantAction = "tradeoff.revisit.still-want"
    static let skipAction = "tradeoff.revisit.skip"
    static let idPrefix = "revisit."

    static let defaultMinutes = 1440
    /// Remote Config can set 1 minute to 7 days.
    static func clampMinutes(_ value: Int?) -> Int {
        guard let value else { return defaultMinutes }
        return min(10_080, max(1, value))
    }

    /// What the notification needs (all from the decision just made on this iPhone).
    struct Item: Equatable, Sendable {
        var decisionId: String
        var itemName: String
        var store: String
        var amount: Double
        var link: URL?
        var goalId: String?
        var goalName: String?
        var goalRemaining: Double?
    }

    struct Content: Equatable, Sendable {
        var title: String
        var body: String
        var userInfo: [String: String]
    }

    static func identifier(_ decisionId: String) -> String { idPrefix + decisionId }

    static func decisionId(fromIdentifier id: String) -> String? {
        id.hasPrefix(idPrefix) ? String(id.dropFirst(idPrefix.count)) : nil
    }

    /// "Still want the Aurora Wireless Earbuds?" / "Your Stocks goal is $1,600 away."
    static func content(_ item: Item) -> Content {
        let name = sanitizeText(item.itemName, max: 60)
        let title = name.isEmpty ? "Still want it?" : "Still want the \(name)?"
        let body: String
        if let goal = item.goalName.map({ sanitizeLabel($0) }), let remaining = item.goalRemaining, remaining > 0 {
            body = "\(yourGoal(goal)) is \(Money.short(remaining)) away."
        } else {
            body = "You held back \(Money.format(item.amount)). Decide now, calmly."
        }
        var info = [
            "decisionId": item.decisionId,
            "itemName": sanitizeText(item.itemName, max: 200),
            "store": sanitizeText(item.store, max: 120),
            "amount": String(format: "%.2f", item.amount),
        ]
        if let link = item.link.flatMap(CheckLink.productLink) { info["link"] = link.absoluteString }
        if let goalId = item.goalId { info["goalId"] = goalId }
        return Content(title: title, body: body, userInfo: info)
    }

    static func fireDate(decidedAt: Date, minutes: Int) -> Date {
        decidedAt.addingTimeInterval(TimeInterval(clampMinutes(minutes) * 60))
    }

    /// The pending reminders to cancel: their decision is gone (deleted on the dashboard), or the
    /// same item (store, item and price) was decided again after it.
    static func stale(pendingIds: [String], decisions: [Decision]) -> [String] {
        let byId = Dictionary(decisions.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return pendingIds.filter { id in
            guard let decisionId = decisionId(fromIdentifier: id) else { return false }
            guard let waited = byId[decisionId] else { return true }
            guard waited.decision == "saved" else { return true }
            let cents = Int((waited.amount * 100).rounded())
            return decisions.contains { other in
                other.id != waited.id && other.store == waited.store && other.itemName == waited.itemName
                    && Int((other.amount * 100).rounded()) == cents
                    && (other.createdAt ?? .distantPast) > (waited.createdAt ?? .distantFuture)
            }
        }
    }

    /// "Still want it": what the Check tab fills in, read back from a notification.
    static func prefill(from info: [AnyHashable: Any]) -> CheckPrefill? {
        guard let amount = (info["amount"] as? String).flatMap(Double.init), amount > 0 else { return nil }
        return CheckPrefill(
            itemName: sanitizeText(info["itemName"] as? String, max: 200),
            store: sanitizeText(info["store"] as? String, max: 120),
            amount: amount,
            link: (info["link"] as? String).flatMap(URL.init(string:)).flatMap(CheckLink.productLink),
            goalId: info["goalId"] as? String
        )
    }
}

/// The Check tab, filled in from a "Still want it?" reminder.
nonisolated struct CheckPrefill: Equatable, Sendable {
    var itemName: String
    var store: String
    var amount: Double
    var link: URL?
    var goalId: String?
}

/// Schedules and cancels the reminders (UNUserNotificationCenter is thread-safe; these run on
/// the main actor because their callers do).
enum RevisitScheduler {
    enum Outcome: Equatable {
        case scheduled(Date)
        /// Notifications are off for TradeOff (or the request failed).
        case notAllowed
    }

    static var center: UNUserNotificationCenter { .current() }

    /// Registers the two buttons. Called once at launch.
    static func registerCategory() {
        let stillWant = UNNotificationAction(identifier: RevisitReminder.stillWantAction, title: "Still want it", options: [.foreground])
        let skip = UNNotificationAction(identifier: RevisitReminder.skipAction, title: "Skip it", options: [])
        let category = UNNotificationCategory(identifier: RevisitReminder.category, actions: [stillWant, skip], intentIdentifiers: [], options: [])
        center.setNotificationCategories([category])
    }

    /// Asks for permission the first time (right after Wait 24 hours, when it makes sense), then
    /// schedules the reminder.
    static func schedule(_ item: RevisitReminder.Item, decidedAt: Date = Date(), minutes: Int) async -> Outcome {
        let settings = await center.notificationSettings()
        var allowed = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
        if settings.authorizationStatus == .notDetermined {
            allowed = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        }
        guard allowed else { return .notAllowed }
        let text = RevisitReminder.content(item)
        let content = UNMutableNotificationContent()
        content.title = text.title
        content.body = text.body
        content.sound = .default
        content.categoryIdentifier = RevisitReminder.category
        content.userInfo = text.userInfo
        let date = RevisitReminder.fireDate(decidedAt: decidedAt, minutes: minutes)
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)
        let request = UNNotificationRequest(identifier: RevisitReminder.identifier(item.decisionId), content: content, trigger: trigger)
        do {
            try await center.add(request)
            return .scheduled(date)
        } catch {
            #if DEBUG
            print("[TradeOff] scheduling the reminder failed:", error)
            #endif
            return .notAllowed
        }
    }

    /// Cancels reminders whose decision changed (see RevisitReminder.stale).
    static func reconcile(with decisions: [Decision]) async {
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(RevisitReminder.idPrefix) }
        guard !pending.isEmpty else { return }
        let stale = RevisitReminder.stale(pendingIds: pending, decisions: decisions)
        if !stale.isEmpty { center.removePendingNotificationRequests(withIdentifiers: stale) }
    }

    /// Signing out: no reminder about this account stays on the iPhone.
    static func cancelAll() async {
        let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(RevisitReminder.idPrefix) }
        center.removePendingNotificationRequests(withIdentifiers: ids)
        let shown = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix(RevisitReminder.idPrefix) }
        center.removeDeliveredNotifications(withIdentifiers: shown)
    }
}

/// Answers the notification's buttons. On the main actor (an isolated conformance): the async
/// delegate methods then finish on the main thread, where UIKit requires the system's completion
/// to run. A nonisolated version finished on a background thread and UIKit aborted the app
/// (NSAssertionHandler in _performBlockAfterCATransactionCommitSynchronizes).
final class NotificationHandler: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationHandler()

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard response.notification.request.content.categoryIdentifier == RevisitReminder.category else { return }
        switch response.actionIdentifier {
        case RevisitReminder.stillWantAction, UNNotificationDefaultActionIdentifier:
            guard let prefill = RevisitReminder.prefill(from: response.notification.request.content.userInfo) else { return }
            AppRouter.shared.openCheck(prefill: prefill)
        default:
            // Skip it (or dismissed): the decision already says Waiting, held back. Nothing to write.
            break
        }
    }
}
