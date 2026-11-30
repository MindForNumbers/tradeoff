import GoogleSignIn
import Observation
import SwiftUI
import UserNotifications

@main
struct TradeOffApp: App {
    @State private var session: Session
    @State private var userData = UserData()
    @State private var router = AppRouter.shared
    @State private var remote = RemoteSettings()

    init() {
        // Firebase must be set up before Session (Firebase Auth) is created.
        FirebaseSetup.configure()
        _session = State(initialValue: Session())
        // "Still want it?" reminders: the delegate must be set before launch finishes, so a tap
        // on a notification that launched the app is delivered.
        UNUserNotificationCenter.current().delegate = NotificationHandler.shared
        RevisitScheduler.registerCategory()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                #if DEBUG
                if ProcessInfo.processInfo.arguments.contains("-TradeOffDemo") {
                    // Screenshots without signing in: made-up data; decisions aren't written.
                    MainTabs(name: "Ana Rivera", onTheme: { _ in })
                        .environment(UserData.demoData)
                } else {
                    RootView().environment(userData)
                }
                #else
                RootView().environment(userData)
                #endif
            }
            .environment(session)
            .environment(router)
            .environment(remote)
            .task { await remote.load() }
            #if DEBUG
            // Screenshots: -TradeOffOpen tradeoff://check?url=… goes through the same router.open.
            .task {
                let args = ProcessInfo.processInfo.arguments
                if let i = args.firstIndex(of: "-TradeOffOpen"), i + 1 < args.count, let url = URL(string: args[i + 1]) {
                    _ = router.open(url)
                }
                if args.contains("-TradeOffActivity") { router.tab = .activity }
                if args.contains("-TradeOffAsk") { router.tab = .ask }
                if args.contains("-TradeOffCheck") { router.tab = .check }
                if args.contains("-TradeOffAlwaysOn") { router.showAlwaysOn = true }
                // -TradeOffResetAlwaysOn: the card shows again on the next trigger.
                if args.contains("-TradeOffResetAlwaysOn") { AlwaysOnStore().resetTriggers() }
                // -TradeOffFromApp amazon: as if "Check a purchase" was tapped on the card.
                if let i = args.firstIndex(of: "-TradeOffFromApp"), i + 1 < args.count, let app = ShoppingApp(rawValue: args[i + 1]) {
                    router.openCheck(from: app)
                }
            }
            #endif
            // tradeoff://check?url=… (Share to TradeOff) opens the Check tab; anything else is
            // Google sign-in coming back.
            .onOpenURL { url in
                if !router.open(url) { GIDSignIn.sharedInstance.handle(url) }
            }
        }
    }
}

/// Which tab is showing, and what's waiting for the Check tab. One shared instance: the App
/// Intents ("Check a purchase") and the notification buttons run in this process and use it too.
@Observable
final class AppRouter {
    enum Tab: Hashable { case home, check, ask, activity }

    static let shared = AppRouter()

    var tab: Tab = .home
    /// Set by Share to TradeOff; the Check tab reads it once and clears it.
    var incomingLink: URL?
    /// Set by a "Still want it?" reminder; the Check tab reads it once and clears it.
    var prefill: CheckPrefill?
    /// The shopping app whose card opened TradeOff ("Check a purchase"), for "Back to Amazon".
    var cameFrom: ShoppingApp?
    /// The "Make TradeOff always on" screen.
    var showAlwaysOn = false

    /// "Check a purchase" on the card.
    func openCheck(from app: ShoppingApp) {
        cameFrom = app
        showAlwaysOn = false
        tab = .check
    }

    /// "Still want it" on a reminder.
    func openCheck(prefill: CheckPrefill) {
        self.prefill = prefill
        showAlwaysOn = false
        tab = .check
    }

    /// Handles tradeoff://check?url=…: true if it was one (checked by CheckLink).
    func open(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == CheckLink.scheme else { return false }
        if let link = CheckLink.link(from: url) {
            incomingLink = link
            tab = .check
        }
        return true
    }
}

/// Signed out: the sign-in screen. Signed in: the tabs. Applies the light / dark setting.
struct RootView: View {
    @Environment(Session.self) private var session
    @Environment(UserData.self) private var userData
    /// The setting on this device, so it applies before sign-in (same values as the web app).
    @AppStorage("theme") private var storedTheme = ThemePreference.system.rawValue

    private var theme: ThemePreference { ThemePreference(rawValue: storedTheme) ?? .system }

    var body: some View {
        Group {
            switch session.state {
            case .loading:
                ZStack {
                    Backdrop()
                    ProgressView().tint(Palette.accent)
                }
            case .signedOut:
                SignInView()
            case .signedIn(let uid, let name):
                MainTabs(name: name, onTheme: chooseTheme)
                    .task(id: uid) { userData.start(uid: uid) }
            }
        }
        .preferredColorScheme(theme.colorScheme)
        .onChange(of: session.state) { _, state in
            if state == .signedOut { userData.stop() }
        }
        // The synced setting (the dashboard or the extension popup) wins over this device's copy.
        .onChange(of: userData.theme) { _, synced in
            if let synced, synced != theme { storedTheme = synced.rawValue }
        }
    }

    private func chooseTheme(_ next: ThemePreference) {
        storedTheme = next.rawValue
        userData.saveTheme(next)
    }
}

/// Home, Check and Activity.
struct MainTabs: View {
    @Environment(AppRouter.self) private var router
    let name: String?
    let onTheme: (ThemePreference) -> Void

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.tab) {
            Tab("Home", systemImage: "house", value: AppRouter.Tab.home) {
                HomeView(name: name, onTheme: onTheme)
            }
            Tab("Check", systemImage: "checkmark.shield", value: AppRouter.Tab.check) {
                CheckView()
            }
            Tab("Ask", systemImage: "bubble.left.and.text.bubble.right", value: AppRouter.Tab.ask) {
                AskView()
            }
            Tab("Activity", systemImage: "list.bullet.rectangle", value: AppRouter.Tab.activity) {
                ActivityView()
            }
        }
        .tint(Palette.accent)
        .sheet(isPresented: $router.showAlwaysOn) { AlwaysOnView() }
    }
}
