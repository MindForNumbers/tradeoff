import AppIntents
import Foundation

/// The app a Shortcuts automation fired for. iPhone doesn't tell an action which app opened, so
/// the user picks it in the action (or leaves "Any shopping app" for one automation that covers
/// several apps; they then share one 30-minute quiet period).
nonisolated enum ShoppingApp: String, AppEnum, CaseIterable, Sendable {
    case any, amazon, instagram, tiktok, shop

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Shopping app"
    static let caseDisplayRepresentations: [ShoppingApp: DisplayRepresentation] = [
        .any: "Any shopping app",
        .amazon: "Amazon",
        .instagram: "Instagram",
        .tiktok: "TikTok",
        .shop: "Shop",
    ]

    /// The name in the card and the "Back to …" button, or nil for "Any shopping app".
    var name: String? {
        switch self {
        case .any: nil
        case .amazon: "Amazon"
        case .instagram: "Instagram"
        case .tiktok: "TikTok"
        case .shop: "Shop"
        }
    }

    /// The URL scheme that opens the app (from each app's registered schemes), for "Back to …".
    /// nil for "Any shopping app": TradeOff doesn't know which app to go back to.
    var openURL: URL? {
        switch self {
        case .any: nil
        case .amazon: URL(string: "com.amazon.mobile.shopping://")
        case .instagram: URL(string: "instagram://app")
        case .tiktok: URL(string: "snssdk1233://")
        case .shop: URL(string: "shopapp://")
        }
    }
}
