import FirebaseAppCheck
import FirebaseCore
import GoogleSignIn

/// Starts Firebase once, before anything uses it (TradeOffApp.init).
enum FirebaseSetup {
    static func configure() {
        #if DEBUG
        // Development: App Check's debug provider. On first launch it prints a debug token to the
        // Xcode console ("Firebase App Check debug token: ..."); add it in the Firebase console
        // (App Check > Apps > the iOS app > Manage debug tokens). Never ship this provider.
        AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
        #endif
        // Reads GoogleService-Info.plist (gitignored; see GoogleService-Info.example.plist).
        FirebaseApp.configure()
        // Google sign-in uses the same OAuth client as Firebase (CLIENT_ID in the plist).
        if let clientID = FirebaseApp.app()?.options.clientID {
            GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientID)
        }
    }
}
