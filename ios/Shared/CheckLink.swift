import Foundation

/// The hand-off from the Share Extension to the app: tradeoff://check?url=<the product link>.
/// Compiled into both targets. The link travels inside the URL that opens the app, so no App
/// Group (shared container) is needed. Anything can open a custom URL scheme, so the app checks
/// what arrives: only tradeoff://check with one http(s) link of at most 2,048 characters.
nonisolated enum CheckLink {
    static let scheme = "tradeoff"
    static let host = "check"
    static let maxLength = 2048

    /// tradeoff://check?url=… for a shared web link, or nil if it isn't an http(s) link.
    static func appURL(for link: URL) -> URL? {
        guard let clean = productLink(link) else { return nil }
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = host
        parts.queryItems = [URLQueryItem(name: "url", value: clean.absoluteString)]
        return parts.url
    }

    /// The product link inside tradeoff://check?url=…, or nil for anything else.
    static func link(from appURL: URL) -> URL? {
        guard appURL.scheme?.lowercased() == scheme, appURL.host()?.lowercased() == host,
              let items = URLComponents(url: appURL, resolvingAgainstBaseURL: false)?.queryItems,
              items.count == 1, items[0].name == "url", let value = items[0].value,
              let link = URL(string: value)
        else { return nil }
        return productLink(link)
    }

    /// The link if it's an http(s) web address with a host and no more than maxLength characters.
    static func productLink(_ url: URL) -> URL? {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = url.host(), !host.isEmpty,
              url.absoluteString.count <= maxLength
        else { return nil }
        return url
    }

    /// The first web link in shared text ("Look at this! https://…"), as TikTok and others share.
    static func firstLink(in text: String) -> URL? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        for match in detector.matches(in: text, range: range) {
            if let url = match.url, let link = productLink(url) { return link }
        }
        return nil
    }
}
