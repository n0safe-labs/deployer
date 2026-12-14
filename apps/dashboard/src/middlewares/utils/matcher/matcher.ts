/**
 * Path matching for the proxy stack, plus the public/static path decisions
 * every gate shares.
 *
 * ONE matcher shape (the archived compileMatchers/callback/record machinery
 * is dropped):
 *
 * - `string`    — EXACT pathname only. `'/settings'` matches `'/settings'`,
 *                 never `'/settings/x'`. This is deliberately different from
 *                 Next's own `config.matcher` path-to-regexp syntax, where a
 *                 bare string is anchored at the start but may continue.
 * - `RegExp`    — `pattern.test(pathname)` (the caller anchors it).
 * - `function`  — runtime predicate `(pathname) => boolean`.
 * - `boolean`   — itself.
 * - condition   — `{ and?, or?, not? }`:
 *     `and`  every entry must match (absent = true),
 *     `or`   some entry must match (absent = true, empty array = false),
 *     `not`  a single matcher is negated; an array is NAND — passes unless
 *            ALL entries match.
 * - an array of matchers at the top level is an OR.
 *
 * Conditions are evaluated against each listed matcher individually, so
 * `matcherHandler(p, { and: [/a/, /b/] })` is "matches /a/ AND matches /b/",
 * not the OR that a bare array would mean.
 */
export type MatcherPredicate = (pathname: string) => boolean

export interface MatcherCondition {
    and?: Matcher[]
    or?: Matcher[]
    not?: Matcher | Matcher[]
}

export type Matcher =
    string | RegExp | MatcherPredicate | boolean | MatcherCondition

function isCondition(value: Matcher): value is MatcherCondition {
    return (
        typeof value === 'object' &&
        value !== null &&
        !(value instanceof RegExp) &&
        !Array.isArray(value)
    )
}

/** Match one matcher, or an OR-array of matchers, against a pathname. */
function matchesOne(pathname: string, matcher: Matcher | Matcher[]): boolean {
    if (Array.isArray(matcher)) {
        return matcher.some((m) => matchesOne(pathname, m))
    }
    if (typeof matcher === 'string') return matcher === pathname
    if (typeof matcher === 'boolean') return matcher
    if (typeof matcher === 'function') return matcher(pathname)
    if (matcher instanceof RegExp) {
        // A /g or /y pattern is stateful via lastIndex; never leak that here.
        matcher.lastIndex = 0
        return matcher.test(pathname)
    }
    if (isCondition(matcher)) {
        const andPass =
            matcher.and === undefined
                ? true
                : matcher.and.every((m) => matchesOne(pathname, m))
        const orPass =
            matcher.or === undefined
                ? true
                : matcher.or.some((m) => matchesOne(pathname, m))
        let notPass = true
        if (matcher.not !== undefined) {
            notPass = Array.isArray(matcher.not)
                ? // NAND: pass unless ALL listed matchers match.
                  !matcher.not.every((m) => matchesOne(pathname, m))
                : !matchesOne(pathname, matcher.not)
        }
        return andPass && orPass && notPass
    }
    return false
}

/**
 * Pure matcher evaluation. Arrays are an OR (an empty array matches
 * nothing); see the file header for the condition semantics.
 */
export function matcherHandler(
    pathname: string,
    matcher: Matcher | Matcher[]
): boolean {
    return matchesOne(pathname, matcher)
}

/** Alias kept readable at call sites that hold a list of matchers. */
export function matchesAny(
    pathname: string,
    matchers: Matcher | Matcher[]
): boolean {
    return matcherHandler(pathname, matchers)
}

/** True when `pathname` is `prefix` itself or lives under `prefix/`. */
export function isAtOrUnder(pathname: string, prefix: string): boolean {
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** `/api` itself and everything under it — segment-aware, never `/apiserver`. */
export function isApiPath(pathname: string): boolean {
    return isAtOrUnder(pathname, '/api')
}

/**
 * Paths that must pass straight through the proxy untouched: the BFF door
 * (`/api/*`, SSE included — the proxy must never wrap or buffer it), Next's
 * own assets, and the metadata/public files the app shell serves.
 *
 * Deliberately NOT a generic file-extension test: dynamic route segments can
 * contain dots (ids, tokens), so an extension heuristic could reclassify a
 * protected page as static and skip the auth gate. Only known static names
 * and prefixes count.
 */
export function isStaticOrApiPath(pathname: string): boolean {
    if (isApiPath(pathname)) return true
    if (isAtOrUnder(pathname, '/_next')) return true
    if (isAtOrUnder(pathname, '/icons')) return true
    if (
        pathname === '/favicon.ico' ||
        pathname === '/icon.svg' ||
        pathname === '/apple-icon.png' ||
        pathname === '/sw.js' ||
        pathname === '/manifest.webmanifest' ||
        pathname === '/robots.txt' ||
        pathname === '/sitemap.xml'
    ) {
        return true
    }
    // Metadata-generated image routes: /opengraph-image, .png/.jpg variants.
    return (
        pathname === '/opengraph-image' ||
        pathname.startsWith('/opengraph-image.')
    )
}

/** Exact-match public pages (no sub-routes exist for these in the app tree). */
const PUBLIC_EXACT_PATHS: ReadonlySet<string> = new Set([
    '/signin',
    '/device',
    '/health',
    '/offline',
    '/unavailable',
])

/** Public prefixes: the base path and everything under it are public. */
const PUBLIC_PREFIXES: readonly string[] = ['/invite', '/org-invite', '/status']

/**
 * The single public-path decision every gate shares (Env exemptions are a
 * narrower subset — see WithEnv). Public means: reachable without a session
 * and without probing. Everything not matched here is protected, i.e. part
 * of the `(app)` route group whose URL paths are root-level (`/`, `/fleet`,
 * `/settings`, …).
 */
export function isPublicPath(pathname: string): boolean {
    if (isStaticOrApiPath(pathname)) return true
    if (PUBLIC_EXACT_PATHS.has(pathname)) return true
    return PUBLIC_PREFIXES.some((prefix) => isAtOrUnder(pathname, prefix))
}
