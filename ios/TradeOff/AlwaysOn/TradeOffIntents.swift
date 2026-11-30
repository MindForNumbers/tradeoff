import AppIntents
import SwiftUI

// "TradeOff Check" for Shortcuts personal automations: "When Amazon is opened → TradeOff Check"
// (Run Immediately). It runs in the background, in TradeOff's own process, and shows a card over
// the shopping app with the goal runway and two buttons. Nothing is sent anywhere: the card's
// text was computed by the app and kept on this iPhone (AlwaysOnStore).

/// The action people add to their automation.
struct TradeOffCheckIntent: AppIntent {
    static let title: LocalizedStringResource = "TradeOff Check"
    static let description = IntentDescription(
        "Shows your goal runway over a shopping app, with Check a purchase and Just browsing. Add it to a “When an app is opened” automation.",
        categoryName: "Always on"
    )
    /// The card shows over the shopping app; TradeOff itself opens only from "Check a purchase".
    static let supportedModes: IntentModes = .background

    @Parameter(title: "Shopping app", description: "The app this automation is for. TradeOff shows the card at most once per app every 30 minutes.", default: .any)
    var app: ShoppingApp

    static var parameterSummary: some ParameterSummary {
        Summary("TradeOff Check for \(\.$app)")
    }

    init() {}

    init(app: ShoppingApp) { self.app = app }

    func perform() async throws -> some IntentResult & ShowsSnippetIntent {
        switch AlwaysOnStore().admit(app.rawValue) {
        case .show:
            return .result(snippetIntent: RunwayCardIntent(app: app))
        case .returning, .shownRecently:
            // TradeOff sent the user here, or the card was shown not long ago: stay out of the way.
            return .result(snippetIntent: EmptySnippetIntent())
        }
    }
}

/// The card itself (an interactive snippet). The system runs it again after a button's intent,
/// so after "Just browsing" it says so instead of asking again.
struct RunwayCardIntent: SnippetIntent {
    static let title: LocalizedStringResource = "TradeOff goal runway"
    static let isDiscoverable = false

    @Parameter(title: "Shopping app", default: .any)
    var app: ShoppingApp

    init() {}

    init(app: ShoppingApp) { self.app = app }

    func perform() async throws -> some IntentResult & ShowsSnippetView {
        let store = AlwaysOnStore()
        let card = RunwayCard(runway: store.runway ?? .notSetUp, app: app, browsing: store.isBrowsing(app.rawValue))
        return .result(view: card)
    }
}

/// "Check a purchase": brings TradeOff forward on the Check tab.
struct CheckPurchaseIntent: AppIntent {
    static let title: LocalizedStringResource = "Check a purchase"
    static let isDiscoverable = false
    /// Starts in the background (from the card), then continues in the foreground.
    static let supportedModes: IntentModes = [.background, .foreground(.dynamic)]

    @Parameter(title: "Shopping app", default: .any)
    var app: ShoppingApp

    init() {}

    init(app: ShoppingApp) { self.app = app }

    func perform() async throws -> some IntentResult {
        try await continueInForeground(alwaysConfirm: false)
        let app = app
        await MainActor.run { AppRouter.shared.openCheck(from: app) }
        return .result()
    }
}

/// "Just browsing": quiet for this app for 30 minutes.
struct JustBrowsingIntent: AppIntent {
    static let title: LocalizedStringResource = "Just browsing"
    static let isDiscoverable = false
    static let supportedModes: IntentModes = .background

    @Parameter(title: "Shopping app", default: .any)
    var app: ShoppingApp

    init() {}

    init(app: ShoppingApp) { self.app = app }

    func perform() async throws -> some IntentResult {
        AlwaysOnStore().markBrowsing(app.rawValue)
        return .result()
    }
}

/// Makes "TradeOff Check" easy to find: it's listed under TradeOff in Shortcuts and in the
/// action search, and Siri and Spotlight know it.
struct TradeOffShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: TradeOffCheckIntent(),
            phrases: ["\(.applicationName) Check", "Check my goal with \(.applicationName)"],
            shortTitle: "TradeOff Check",
            systemImageName: "checkmark.shield"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .teal
}

/// The card's view: the runway, then Check a purchase / Just browsing.
struct RunwayCard: View {
    let runway: RunwaySnapshot
    let app: ShoppingApp
    let browsing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.shield.fill").foregroundStyle(Palette.accent)
                Text(app.name.map { "TradeOff · \($0)" } ?? "TradeOff")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(runway.headline)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                if let detail = runway.detail {
                    Text(detail).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if browsing {
                Label("Enjoy browsing. TradeOff stays quiet\(app.name.map { " on \($0)" } ?? "") for 30 minutes.", systemImage: "leaf")
                    .font(.subheadline)
                    .foregroundStyle(Palette.accentText)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                // Stacked, full width: in a snippet, side-by-side buttons shrink to their text and
                // truncate it.
                VStack(spacing: 8) {
                    Button(intent: CheckPurchaseIntent(app: app)) {
                        Text("Check a purchase").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .frame(maxWidth: .infinity)
                    Button(intent: JustBrowsingIntent(app: app)) {
                        Text("Just browsing").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .frame(maxWidth: .infinity)
                }
                .font(.subheadline.weight(.semibold))
                .controlSize(.large)
                .tint(Palette.accent)
            }
        }
        .padding()
    }
}

#Preview("Card") {
    RunwayCard(runway: RunwaySnapshot(headline: "Your Stocks goal is about 6 weeks away", detail: "$1,600 to go at $500 a month"), app: .amazon, browsing: false)
}
