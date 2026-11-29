import Foundation
import Testing
@testable import TradeOff

// Reading a product page (structured data first) and the Share to TradeOff hand-off.

struct ProductPageTests {
    @Test func theDemoStorePage() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../public/demo-store/product.html")
        let html = try String(contentsOf: file, encoding: .utf8)
        #expect(ProductPage.read(html: html) == ProductInfo(name: "Aurora Wireless Earbuds", price: 249.99, currency: "USD", source: .structuredData))
    }

    @Test func jsonLDInAGraphWithAnOfferList() {
        let html = """
        <html><head><title>Ignore me</title>
        <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},
          {"@type":["Product"],"name":"Trail Runner &amp; Co","offers":[{"@type":"Offer","price":135,"priceCurrency":"usd"}]}]}</script>
        </head></html>
        """
        #expect(ProductPage.read(html: html) == ProductInfo(name: "Trail Runner & Co", price: 135, currency: "USD", source: .structuredData))
    }

    @Test func aggregateOfferAndPriceSpecification() {
        let aggregate = #"<script type='application/ld+json'>{"@type":"Product","name":"Lamp","offers":{"@type":"AggregateOffer","lowPrice":"42.50","priceCurrency":"USD"}}</script>"#
        #expect(ProductPage.read(html: aggregate)?.price == 42.5)
        let spec = #"<script type="application/ld+json">{"@type":"Product","name":"Mug","offers":{"@type":"Offer","priceSpecification":{"price":"18.00","priceCurrency":"EUR"}}}</script>"#
        #expect(ProductPage.read(html: spec) == ProductInfo(name: "Mug", price: 18, currency: "EUR", source: .structuredData))
    }

    @Test func metaTagsWhenThereIsNoJSONLD() {
        let og = """
        <meta property="og:title" content="Linen Overshirt" /><meta property="og:price:amount" content="88.00">
        <meta property="og:price:currency" content="USD">
        """
        #expect(ProductPage.read(html: og) == ProductInfo(name: "Linen Overshirt", price: 88, currency: "USD", source: .structuredData))
        let micro = #"<title>Desk Lamp | Shop</title><span itemprop="price" content="42.50">$42.50</span>"#
        #expect(ProductPage.read(html: micro) == ProductInfo(name: "Desk Lamp", price: 42.5, currency: nil, source: .structuredData))
    }

    @Test func noPriceGivesTheTitleOnly() {
        #expect(ProductPage.read(html: "<title>Cool Jacket · Store</title><p>Sold out</p>") == ProductInfo(name: "Cool Jacket", price: nil, currency: nil, source: .titleOnly))
        #expect(ProductPage.read(html: "<p>nothing here</p>") == nil)
        // Broken JSON-LD is skipped, not trusted.
        #expect(ProductPage.read(html: #"<script type="application/ld+json">{"@type":"Product", price: </script>"#) == nil)
    }

    @Test func prices() {
        #expect(ProductPage.parsePrice("249.99") == 249.99)
        #expect(ProductPage.parsePrice("$1,299.00") == 1299)
        #expect(ProductPage.parsePrice("1.299,00 €") == 1299)
        #expect(ProductPage.parsePrice("45,00") == 45)
        #expect(ProductPage.parsePrice("USD 45") == 45)
        #expect(ProductPage.parsePrice("free") == nil)
        #expect(ProductPage.parsePrice("0") == nil)
    }

    @Test func snippetsForTheOnDeviceModel() {
        let html = "<title>Aurora Earbuds · Shop</title><script>var price = 1;</script><div>Now only <b>$249.99</b> with free delivery</div><p>Was $299.00</p>"
        let snippets = ProductPage.snippets(html: html)
        #expect(snippets.first == "Title: Aurora Earbuds")
        #expect(snippets.contains { $0.contains("$249.99") })
        #expect(!snippets.joined().contains("var price"))
        // The model may only pick an amount that's written in the snippets.
        #expect(ProductPage.amounts(in: snippets).isSuperset(of: [24999, 29900]))
        #expect(!ProductPage.amounts(in: snippets).contains(19999))
    }
}

struct CheckLinkTests {
    @Test func roundTrip() throws {
        let link = try #require(URL(string: "https://www.amazon.com/dp/B0?utm_source=instagram&x=1"))
        let app = try #require(CheckLink.appURL(for: link))
        #expect(app.scheme == "tradeoff" && app.host() == "check")
        #expect(CheckLink.link(from: app) == link)
    }

    @Test func onlyWebLinksGetThrough() throws {
        for bad in ["javascript:alert(1)", "file:///etc/hosts", "ftp://x.com/a", "https://"] {
            if let url = URL(string: bad) { #expect(CheckLink.appURL(for: url) == nil, "\(bad)") }
        }
        let long = try #require(URL(string: "https://shop.com/?q=" + String(repeating: "a", count: 2100)))
        #expect(CheckLink.productLink(long) == nil)
        for bad in ["tradeoff://other?url=https://a.com", "tradeoff://check?url=javascript:alert(1)", "tradeoff://check?url=https://a.com&url=https://b.com", "evil://check?url=https://a.com"] {
            #expect(CheckLink.link(from: URL(string: bad)!) == nil, "\(bad)")
        }
    }

    @Test func firstLinkInSharedText() {
        #expect(CheckLink.firstLink(in: "Look at these! https://shop.com/p/123?ref=tt so cute")?.absoluteString == "https://shop.com/p/123?ref=tt")
        #expect(CheckLink.firstLink(in: "no link here") == nil)
    }
}
