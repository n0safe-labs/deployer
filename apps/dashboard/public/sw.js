/* Deployer service worker: offline read, push receipt and tap routing.
 *
 * Served from /sw.js, outside the Next bundle, so it imports nothing. The dashboard
 * registers it in `components/pwa/pwa-runtime.tsx`; the push panel keeps its own
 * registration call for the permission prompt.
 *
 * ── WHAT IT CACHES, AND WHAT IT REFUSES ─────────────────────────────────────
 * Navigations and same-origin GET /api reads are network-first. A successful response
 * is copied into a versioned cache with `X-Deployer-Cached-At`; when the network fails
 * the cached copy answers and every window is told `{ type: 'offline-served', url,
 * cachedAt }` so the banner can name the data's age.
 *
 * Only the read-only routes below are cached. A settings or access page is never
 * served from cache: an operator must not read a stale permission page. Any uncached
 * navigation falls back to /offline.
 *
 * A non-GET while offline is refused with a typed JSON 503
 * `{ code: 'offline_read_only', message }`. It is never queued and never reported as
 * a success. Cross-origin and extension requests are not intercepted at all.
 *
 * ── VERSIONING ──────────────────────────────────────────────────────────────
 * Every cache name carries SW_VERSION. Activation deletes every `deployer-` cache
 * that is not in CURRENT_CACHES, so a new worker starts clean. An update waits
 * (`SKIP_WAITING` opts in) so an open tab is never swapped underneath the operator.
 */
const SW_VERSION = 'c10-1'
const STATIC_CACHE = `deployer-static-${SW_VERSION}`
const PAGES_CACHE = `deployer-pages-${SW_VERSION}`
const API_CACHE = `deployer-api-${SW_VERSION}`
const CURRENT_CACHES = [STATIC_CACHE, PAGES_CACHE, API_CACHE]

const OFFLINE_URL = '/offline'
const CACHED_AT_HEADER = 'X-Deployer-Cached-At'
const OFFLINE_SERVED_MESSAGE = 'offline-served'
const OFFLINE_READ_ONLY_CODE = 'offline_read_only'
const OFFLINE_READ_ONLY_MESSAGE =
    'This console is offline and read-only. The action was not sent. Reconnect, then try again.'

/* A cached API read is served for at most a day; a cached page for a week. Older than
 * that, the worker refuses rather than presenting a stale answer as current. */
const API_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000
const PAGE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const API_CACHE_MAX_ENTRIES = 100
const PAGE_CACHE_MAX_ENTRIES = 30

/* The static shell that makes /offline readable with no network at all. */
const PRECACHE = [
    OFFLINE_URL,
    '/icons/icon-192x192.png',
    '/icons/icon-512x512.png',
    '/icons/apple-touch-icon.png',
]

/* Keep in sync with OFFLINE_READ_ONLY_ROUTES in src/lib/offline/policy.ts.
 * policy.spec.ts fails when the two lists drift. */
// BEGIN:READ_ONLY_ROUTES
const READ_ONLY_ROUTES = [
    '/',
    '/approvals',
    '/assistant',
    '/inbox',
    '/inbox/incidents',
    '/releases',
]
// END:READ_ONLY_ROUTES

/* Auth, session and health endpoints never enter a cache, and the sign-in/out pages
 * are never a cached navigation. */
const NEVER_CACHE = [
    '/api/auth',
    '/api/session',
    '/api/health',
    '/health',
    '/signin',
    '/invite',
    '/org-invite',
    '/device',
    '/unavailable',
]

self.addEventListener('install', (event) => {
    event.waitUntil(
        (async () => {
            const cache = await caches.open(STATIC_CACHE)
            await Promise.all(
                PRECACHE.map(async (path) => {
                    try {
                        const response = await fetch(path, {
                            cache: 'reload',
                        })
                        if (response.ok) await cache.put(path, response)
                    } catch {
                        /* the offline page is also fetched lazily if this fails */
                    }
                })
            )
        })()
    )
})

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            const names = await caches.keys()
            await Promise.all(
                names
                    .filter(
                        (name) =>
                            name.startsWith('deployer-') &&
                            !CURRENT_CACHES.includes(name)
                    )
                    .map((name) => caches.delete(name))
            )
            await self.clients.claim()
        })()
    )
})

self.addEventListener('message', (event) => {
    const data = event.data
    if (
        data !== null &&
        typeof data === 'object' &&
        data.type === 'SKIP_WAITING'
    ) {
        void self.skipWaiting()
    }
})

function isHttpSameOrigin(url) {
    return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        url.origin === self.location.origin
    )
}

function underPrefix(pathname, prefix) {
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

function isNeverCached(pathname) {
    return NEVER_CACHE.some((prefix) => underPrefix(pathname, prefix))
}

function isReadOnlyPath(pathname) {
    return READ_ONLY_ROUTES.some(
        (route) =>
            pathname === route ||
            (route !== '/' && pathname.startsWith(`${route}/`))
    )
}

function isCacheableRequest(request) {
    if (request.method !== 'GET') return false
    if (request.cache === 'no-store') return false
    const cacheControl = request.headers.get('cache-control')
    if (cacheControl !== null && cacheControl.includes('no-store')) return false
    return true
}

function offlineRefusalResponse() {
    return new Response(
        JSON.stringify({
            code: OFFLINE_READ_ONLY_CODE,
            message: OFFLINE_READ_ONLY_MESSAGE,
        }),
        {
            status: 503,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Deployer-Offline': '1',
            },
        }
    )
}

async function trimCache(cache, maxEntries) {
    const keys = await cache.keys()
    if (keys.length <= maxEntries) return
    for (const key of keys.slice(0, keys.length - maxEntries)) {
        await cache.delete(key)
    }
}

/**
 * Put a successful response in a cache, stamped with the instant it was stored.
 * A failure to cache is never a failure to answer: the network response is returned
 * either way.
 */
async function putStamped(cacheName, request, response, maxEntries) {
    if (!response.ok) return
    const copy = response.clone()
    if ((copy.headers.get('cache-control') ?? '').includes('no-store')) return
    try {
        const body = await copy.arrayBuffer()
        const headers = new Headers(copy.headers)
        // The body read above is already decoded, so the wire encoding headers
        // must not travel with it; a cached response is served as plain bytes.
        headers.delete('content-encoding')
        headers.delete('content-length')
        headers.delete('transfer-encoding')
        headers.set(CACHED_AT_HEADER, new Date().toISOString())
        const stamped = new Response(body, {
            status: copy.status,
            statusText: copy.statusText,
            headers,
        })
        const cache = await caches.open(cacheName)
        await cache.put(request, stamped)
        await trimCache(cache, maxEntries)
    } catch {
        /* a response that cannot be copied is simply not cached */
    }
}

/** The cached response for a request, provided it is younger than `maxAgeMs`. */
async function readCached(request, cacheName, maxAgeMs) {
    const cache = await caches.open(cacheName)
    const cached = await cache.match(request)
    if (cached === undefined) return null
    const raw = cached.headers.get(CACHED_AT_HEADER)
    const storedAt = raw === null ? Number.NaN : Date.parse(raw)
    // An unstamped or unreadable entry has no provable age: refuse it rather
    // than serve it forever (the bound in the header comment above).
    if (Number.isNaN(storedAt) || Date.now() - storedAt > maxAgeMs) {
        await cache.delete(request)
        return null
    }
    return cached
}

async function notifyOfflineServed(request, response) {
    const cachedAt = response.headers.get(CACHED_AT_HEADER) ?? ''
    const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
    })
    for (const client of windows) {
        client.postMessage({
            type: OFFLINE_SERVED_MESSAGE,
            url: request.url,
            cachedAt,
        })
    }
}

async function serveCached(event, request, cached) {
    event.waitUntil(notifyOfflineServed(request, cached))
    return cached
}

async function offlinePageResponse() {
    const cache = await caches.open(STATIC_CACHE)
    const cached = await cache.match(OFFLINE_URL)
    if (cached !== undefined) return cached
    try {
        const response = await fetch(OFFLINE_URL, { cache: 'no-store' })
        if (response.ok) {
            await cache.put(OFFLINE_URL, response.clone())
            return response
        }
    } catch {
        /* fall through to the plain response */
    }
    return new Response(
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Offline</title><body><h1>Offline</h1><p>This console is offline and read-only. Reconnect, then reload.</p></body></html>',
        {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }
    )
}

async function handleNavigation(event, request, url) {
    if (!isCacheableRequest(request) || isNeverCached(url.pathname)) {
        try {
            return await fetch(request)
        } catch {
            return offlinePageResponse()
        }
    }
    try {
        const response = await fetch(request)
        if (response.ok && isReadOnlyPath(url.pathname)) {
            await putStamped(
                PAGES_CACHE,
                request,
                response,
                PAGE_CACHE_MAX_ENTRIES
            )
        }
        return response
    } catch {
        if (isReadOnlyPath(url.pathname)) {
            const cached = await readCached(
                request,
                PAGES_CACHE,
                PAGE_CACHE_MAX_AGE_MS
            )
            if (cached !== null) return serveCached(event, request, cached)
        }
        return offlinePageResponse()
    }
}

async function handleApiRead(event, request) {
    if (!isCacheableRequest(request)) {
        try {
            return await fetch(request)
        } catch {
            return offlineRefusalResponse()
        }
    }
    try {
        const response = await fetch(request)
        if (response.ok) {
            await putStamped(
                API_CACHE,
                request,
                response,
                API_CACHE_MAX_ENTRIES
            )
        }
        return response
    } catch {
        if (request.signal.aborted) throw new Error('request aborted')
        const cached = await readCached(
            request,
            API_CACHE,
            API_CACHE_MAX_AGE_MS
        )
        if (cached !== null) return serveCached(event, request, cached)
        return offlineRefusalResponse()
    }
}

/** A write is passed through online; offline it is refused, never queued. */
async function handleWrite(request) {
    if (self.navigator !== undefined && self.navigator.onLine === false) {
        return offlineRefusalResponse()
    }
    try {
        return await fetch(request)
    } catch {
        return offlineRefusalResponse()
    }
}

self.addEventListener('fetch', (event) => {
    const request = event.request
    let url
    try {
        url = new URL(request.url)
    } catch {
        return
    }
    if (!isHttpSameOrigin(url)) return

    if (request.method !== 'GET') {
        event.respondWith(handleWrite(request))
        return
    }
    if (request.mode === 'navigate') {
        event.respondWith(handleNavigation(event, request, url))
        return
    }
    if (url.pathname.startsWith('/api/') && !isNeverCached(url.pathname)) {
        event.respondWith(handleApiRead(event, request))
    }
})

// ── Push and tap routing ─────────────────────────────────────────────────────

/** The same-origin path a notification should open, or `/` for anything foreign. */
function pushTarget(payload) {
    if (typeof payload.url === 'string' && payload.url.length > 0) {
        try {
            const url = new URL(payload.url, self.location.origin)
            if (url.origin === self.location.origin) {
                return `${url.pathname}${url.search}${url.hash}`
            }
        } catch {
            /* fall through to the release link or root */
        }
    }
    if (typeof payload.releaseId === 'string' && payload.releaseId.length > 0) {
        return `/approvals?release=${encodeURIComponent(payload.releaseId)}`
    }
    return '/'
}

self.addEventListener('push', (event) => {
    if (event.data === null) return

    let payload = {}
    try {
        payload = event.data.json()
    } catch {
        payload = { title: 'Deployer', body: event.data.text() }
    }

    const title =
        typeof payload.title === 'string' && payload.title.length > 0
            ? payload.title
            : 'Deployer'
    const tag = typeof payload.tag === 'string' ? payload.tag : ''

    // A recovery carries `close`: the alert it resolves is removed rather than
    // replaced, so the phone matches the resolved incident.
    if (payload.close === true && tag.length > 0) {
        event.waitUntil(
            (async () => {
                const open = await self.registration.getNotifications({ tag })
                for (const notification of open) notification.close()
            })()
        )
        return
    }

    const options = {
        body: typeof payload.body === 'string' ? payload.body : '',
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        data: { url: pushTarget(payload) },
    }
    if (tag.length > 0) options.tag = tag

    event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
    event.notification.close()

    const data = event.notification.data
    const url =
        data !== null &&
        typeof data === 'object' &&
        typeof data.url === 'string' &&
        data.url.length > 0
            ? data.url
            : '/'

    event.waitUntil(
        (async () => {
            const windows = await self.clients.matchAll({
                type: 'window',
                includeUncontrolled: true,
            })
            for (const client of windows) {
                if ('focus' in client) {
                    await client.focus()
                    if ('navigate' in client) await client.navigate(url)
                    return
                }
            }
            await self.clients.openWindow(url)
        })()
    )
})
