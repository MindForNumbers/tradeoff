import SwiftUI
import Testing
import UIKit
@testable import TradeOff

// What the system calls off the main thread. Each of these trapped (or could trap) with
// _dispatch_assert_queue_fail while it was isolated to the main actor; a regression crashes the
// test host here instead of the app in the user's hands.

struct ThreadSafetyTests {
    /// The crash: SwiftUI's async renderer resolved a Palette color on its own thread.
    @Test func paletteColorsResolveOffTheMainThread() async {
        // A background queue, as SwiftUI's renderer thread.
        let resolved: Int = await withCheckedContinuation { continuation in
            DispatchQueue.global().async {
                continuation.resume(returning: resolveAll())
            }
        }
        #expect(resolved == Palette.all.count * 2)
    }

    private nonisolated func resolveAll() -> Int {
        precondition(!Thread.isMainThread)
        var count = 0
        for color in Palette.all {
            for style in [UIUserInterfaceStyle.light, .dark] {
                _ = UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
                count += 1
            }
        }
        return count
    }

    @Test func lightAndDarkStillDiffer() {
        let page = UIColor(Palette.page)
        let light = page.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        let dark = page.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))
        #expect(light != dark)
    }

    /// The paste button's action, called from a background queue as SwiftUI does: it reaches the
    /// main actor with the link.
    @Test func pasteActionIsSafeFromAnyThread() async {
        let delivered: String = await withCheckedContinuation { continuation in
            let action = PasteInput.handler { link in
                #expect(Thread.isMainThread)
                continuation.resume(returning: link)
            }
            DispatchQueue.global().async { action(["Look at these! https://shop.com/p/123 so cute"]) }
        }
        #expect(delivered == "https://shop.com/p/123")
    }

    @Test func pastedText() {
        #expect(PasteInput.link(from: "  https://opportunity-cost-fe9d6.web.app/demo-store/product.html \n") == "https://opportunity-cost-fe9d6.web.app/demo-store/product.html")
        #expect(PasteInput.link(from: "not a link") == "not a link")
    }

    /// A write's answer and its time limit can race on different threads: the continuation is
    /// resumed exactly once (a second resume would crash).
    @Test func aWriteSettlesOnce() async {
        for _ in 0..<50 {
            let value: Int = await withCheckedContinuation { continuation in
                let once = ResumeOnce(continuation)
                DispatchQueue.concurrentPerform(iterations: 8) { i in once.resume(i) }
            }
            #expect((0..<8).contains(value))
        }
    }
}
