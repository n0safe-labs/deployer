/**
 * Root loading boundary — a place for the router to suspend, NOT a screen.
 *
 * It used to render a full-page branded spinner. Under PPR that screen replaced
 * every shells' content and read as "the app is loading", when the route's own
 * shell was ready to paint. The boundary itself is load-bearing: it is what lets
 * a dynamic read above the page (URL data, cookies) bail out to a server-streamed
 * hole instead of failing the prerender. So it stays, and renders nothing — the
 * page's own frame is the first thing the operator sees.
 */
export default function Loading(): null {
    return null
}
