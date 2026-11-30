/* Deployer service worker: push receipt, tap routing, offline fallback.
 *
 * Registered by `domains/push/utils.ts` (ensurePushWorker). Deliberately plain
 * JS: it is served from /sw.js, outside the Next bundle, so it must not import.
 *
 * Payload contract (apps/api/tier/identity/.../push-channel.adapter.ts):
 *   { title, body, url?, tag? }
 *   url  the deep link to open on tap (33 §2.6: a notification with no link
 *        could not be acted on)
 *   tag  one incident = one notification; a repeat replaces it in place
 */
const OFFLINE_URL = '/offline'
const OFFLINE_CACHE = 'deployer-offline-v1'

self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim())
})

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
        data: {
            url:
                typeof payload.url === 'string' && payload.url.length > 0
                    ? payload.url
                    : '/dashboard/operations',
        },
    }
    if (tag.length > 0) {
        options.tag = tag
    }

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
            : '/dashboard/operations'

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

/* A navigation that cannot reach the network gets the one static page that can
 * explain it, instead of the browser's dinosaur. Nothing else is intercepted:
 * the console's data must never be served stale by accident. */
self.addEventListener('fetch', (event) => {
    if (event.request.mode !== 'navigate') return

    event.respondWith(
        fetch(event.request).catch(async () => {
            const cache = await caches.open(OFFLINE_CACHE)
            const cached = await cache.match(OFFLINE_URL)
            if (cached !== undefined) return cached

            try {
                const response = await fetch(OFFLINE_URL)
                if (response.ok) {
                    await cache.put(OFFLINE_URL, response.clone())
                    return response
                }
            } catch {
                /* fall through to the plain response */
            }
            return new Response('Deployer is offline.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
        })
    )
})
