import FirebaseAuth
import FirebaseCore
import GoogleSignIn
import Observation
import UIKit

/// Who's signed in: Google sign-in, then Firebase Auth with the same project as the dashboard,
/// so the app sees the same account and the same users/{uid} data.
@Observable
final class Session {
    nonisolated enum State: Equatable, Sendable {
        case loading
        case signedOut
        case signedIn(uid: String, name: String?)
    }

    private(set) var state: State = .loading
    private(set) var signingIn = false
    var errorMessage: String?

    @ObservationIgnored private var handle: AuthStateDidChangeListenerHandle?

    init() {
        handle = Auth.auth().addStateDidChangeListener { @Sendable [weak self] _, user in
            let next: State = user.map { .signedIn(uid: $0.uid, name: $0.displayName) } ?? .signedOut
            Task { @MainActor in self?.state = next }
        }
    }

    func signIn() async {
        errorMessage = nil
        guard let presenter = Self.topViewController() else {
            errorMessage = "Couldn’t open Google sign-in. Try again."
            return
        }
        signingIn = true
        defer { signingIn = false }
        do {
            let result = try await GIDSignIn.sharedInstance.signIn(withPresenting: presenter)
            guard let idToken = result.user.idToken?.tokenString else {
                errorMessage = "Google didn’t return a sign-in token. Try again."
                return
            }
            let credential = GoogleAuthProvider.credential(withIDToken: idToken, accessToken: result.user.accessToken.tokenString)
            try await Auth.auth().signIn(with: credential)
        } catch let error as GIDSignInError where error.code == .canceled {
            // closed the Google sheet: nothing to say
        } catch {
            #if DEBUG
            print("[TradeOff] sign-in failed:", error)
            #endif
            errorMessage = Self.friendly(error)
        }
    }

    func signOut() {
        GIDSignIn.sharedInstance.signOut()
        do {
            try Auth.auth().signOut()
        } catch {
            errorMessage = "Couldn’t sign out. Try again."
        }
    }

    private static func friendly(_ error: Error) -> String {
        let code = AuthErrorCode(rawValue: (error as NSError).code)
        switch code {
        case .networkError: return "Network error. Check your connection and try again."
        case .operationNotAllowed: return "Google sign-in isn’t turned on for this Firebase project."
        case .userDisabled: return "This account has been turned off."
        default: return "Sign-in didn’t work. Try again."
        }
    }

    private static func topViewController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
            ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.keyWindow?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}
