import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Share to TradeOff": takes the shared product link (Safari, Instagram, TikTok, …) and opens
/// the app's Check tab with it: tradeoff://check?url=… (CheckLink). Nothing is stored or sent:
/// the link goes straight to the app on this iPhone.
///
/// Opening the app: iOS has no supported API for a Share Extension to open its app
/// (NSExtensionContext.open works only for widgets), so this asks the responder chain's
/// UIApplication to open the URL, the way many share extensions do. If that ever stops working,
/// the link is copied instead, and the Check tab offers a Paste button for it.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let host = UIHostingController(rootView: ShareView(model: model, onDone: { [weak self] in self?.finish() }))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handOff() }
    }

    private func handOff() async {
        guard let link = await sharedLink() else {
            model.state = .noLink
            return
        }
        guard let appURL = CheckLink.appURL(for: link) else {
            model.state = .noLink
            return
        }
        if await open(appURL) {
            finish()
        } else {
            UIPasteboard.general.url = link
            model.state = .copied
        }
    }

    /// The first web link among the shared items: a URL, or the first link in shared text.
    private func sharedLink() async -> URL? {
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
               let link = CheckLink.productLink(url) {
                return link
            }
        }
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
               let link = CheckLink.firstLink(in: String(text.prefix(10_000))) {
                return link
            }
        }
        return nil
    }

    /// Opens the app through the responder chain's UIApplication (see the note above).
    private func open(_ url: URL) async -> Bool {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if let app = current as? UIApplication, app.responds(to: selector) {
                typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
                let open = unsafeBitCast(app.method(for: selector), to: Open.self)
                return await withCheckedContinuation { continuation in
                    open(app, selector, url as NSURL, NSDictionary(), { @Sendable ok in continuation.resume(returning: ok) })
                }
            }
            responder = current.next
        }
        return false
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}

@Observable
final class ShareModel {
    enum State { case opening, copied, noLink }
    var state: State = .opening
}

private struct ShareView: View {
    let model: ShareModel
    let onDone: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            switch model.state {
            case .opening:
                ProgressView()
                Text("Opening TradeOff…").font(.headline)
            case .copied:
                Image(systemName: "doc.on.clipboard").font(.largeTitle).foregroundStyle(.tint)
                Text("Link copied").font(.headline)
                Text("Open TradeOff and tap Paste on the Check tab.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                Button("Done", action: onDone).buttonStyle(.borderedProminent)
            case .noLink:
                Image(systemName: "link.badge.plus").font(.largeTitle).foregroundStyle(.secondary)
                Text("No product link here").font(.headline)
                Text("Share a link to a product page, from Safari, Instagram or TikTok.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                Button("Done", action: onDone).buttonStyle(.borderedProminent)
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
        .tint(Color(red: 0.016, green: 0.47, blue: 0.341))
    }
}
