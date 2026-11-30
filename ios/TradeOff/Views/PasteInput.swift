import Foundation

/// What the Check tab's paste button hands over: the pasted link (or the first link in pasted
/// text), delivered on the main actor whichever thread SwiftUI called from.
nonisolated enum PasteInput {
    /// The link to put in the field: the text itself if it's a web link, else the first link in it,
    /// else the text as it is (so the field shows what was pasted).
    static func link(from text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let found = URL(string: trimmed).flatMap(CheckLink.productLink) ?? CheckLink.firstLink(in: text)
        return found?.absoluteString ?? trimmed
    }

    /// A paste action that is safe to call from any thread.
    static func handler(_ deliver: @escaping @MainActor (String) -> Void) -> @Sendable ([String]) -> Void {
        { strings in
            guard let text = strings.first else { return }
            let link = link(from: String(text.prefix(CheckLink.maxLength * 2)))
            Task { @MainActor in deliver(link) }
        }
    }
}
