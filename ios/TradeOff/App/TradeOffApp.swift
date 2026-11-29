import GoogleSignIn
import SwiftUI

@main
struct TradeOffApp: App {
    @State private var session: Session
    @State private var userData = UserData()

    init() {
        // Firebase must be set up before Session (Firebase Auth) is created.
        FirebaseSetup.configure()
        _session = State(initialValue: Session())
    }

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-TradeOffDemo") {
                // Screenshots without signing in: made-up data, nothing read or written.
                HomeView(name: "Ana Rivera", onTheme: { _ in })
                    .environment(session)
                    .environment(UserData.demoData)
            } else {
                root
            }
            #else
            root
            #endif
        }
    }

    private var root: some View {
        RootView()
            .environment(session)
            .environment(userData)
            // Google sign-in comes back to the app through its URL scheme (Info.plist).
            .onOpenURL { GIDSignIn.sharedInstance.handle($0) }
    }
}

/// Signed out: the sign-in screen. Signed in: Home. Applies the light / dark setting.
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
                HomeView(name: name, onTheme: chooseTheme)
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
