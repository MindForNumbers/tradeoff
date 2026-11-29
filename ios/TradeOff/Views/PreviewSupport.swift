#if DEBUG
import FirebaseCore

/// For SwiftUI previews: Firebase set up once (Session uses Firebase Auth).
enum PreviewSupport {
    static let session: Session = {
        if FirebaseApp.app() == nil { FirebaseSetup.configure() }
        return Session()
    }()
}
#endif
