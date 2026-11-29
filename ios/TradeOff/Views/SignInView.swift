import SwiftUI

/// The sign-in screen, as on the dashboard: the logo, the promise, and "Continue with Google".
struct SignInView: View {
    @Environment(Session.self) private var session

    var body: some View {
        ZStack {
            Backdrop()
            VStack(spacing: 32) {
                HStack(spacing: 10) {
                    LogoMark()
                    Text("TradeOff").font(.title3.weight(.semibold)).foregroundStyle(Palette.text)
                }
                VStack(alignment: .leading, spacing: 12) {
                    Text("Calculate your true opportunity cost.")
                        .font(.title2.weight(.semibold))
                        .foregroundStyle(Palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Set the goals that matter to you. Right before you check out, TradeOff shows what that impulse buy really costs: in days, dollars and plans delayed.")
                        .font(.subheadline)
                        .foregroundStyle(Palette.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Button {
                        Task { await session.signIn() }
                    } label: {
                        HStack(spacing: 10) {
                            if session.signingIn {
                                ProgressView().tint(Palette.buttonText)
                            } else {
                                Image(systemName: "arrow.right.circle").imageScale(.medium)
                            }
                            Text(session.signingIn ? "Opening Google…" : "Continue with Google").font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .foregroundStyle(Palette.buttonText)
                        .background(Palette.buttonFill, in: .rect(cornerRadius: 14))
                    }
                    .disabled(session.signingIn)
                    .padding(.top, 16)
                    if let message = session.errorMessage {
                        Text(message)
                            .font(.footnote)
                            .foregroundStyle(Palette.danger)
                            .accessibilityAddTraits(.isStaticText)
                    }
                    Text("Use the Google account you use in the TradeOff dashboard and the Chrome extension.")
                        .font(.footnote)
                        .foregroundStyle(Palette.tertiary)
                        .padding(.top, 4)
                }
                .padding(24)
                .card(radius: 24)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: 480)
        }
    }
}

#Preview("Sign in") {
    SignInView().environment(PreviewSupport.session)
}
