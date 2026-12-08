/**
 * The route-change progress model.
 *
 * A server-rendered route can take tens of seconds to arrive, and the old page stays on screen
 * until it does. `NavigationProgress` draws a thin bar for that gap, but the bar's state does not
 * live in React: it is a tiny external store, so any trigger (links, the rail, the palette, the
 * go-to keys) can start it without being inside the component tree.
 *
 * The transitions (`begin`, `finish`, `expire`) are pure and take `now`, so the timing rules are
 * unit-tested without timers. This module owns the real timers and the subscriber set; the React
 * layer only reads the snapshot and schedules nothing.
 */

/** How long the bar stays up after a navigation lands, even when it landed at once. */
export const PROGRESS_MIN_VISIBLE_MS = 250

/**
 * A navigation that never lands must not leave the bar up forever. Ten seconds is far longer
 * than a fast route and short enough that a failed prefetch does not look like a hung page.
 */
export const PROGRESS_GIVE_UP_MS = 10_000

export interface NavigationProgressSnapshot {
    readonly active: boolean
    readonly startedAt: number | null
}

/** The one idle snapshot: a stable identity, so an idle store never re-renders its subscribers. */
export const IDLE_NAVIGATION_PROGRESS: NavigationProgressSnapshot = {
    active: false,
    startedAt: null,
}

/**
 * Start a navigation. Calling it while one is already active restarts the minimum-visible
 * window: the newest click is the one the person is waiting on.
 */
export function begin(now: number): NavigationProgressSnapshot {
    return { active: true, startedAt: now }
}

/**
 * A navigation landed at `now`. If it landed before the minimum was visible the bar stays up —
 * the store releases it when the minimum elapses. Once the minimum has passed it hides at once.
 */
export function finish(
    state: NavigationProgressSnapshot,
    now: number
): NavigationProgressSnapshot {
    if (!state.active || state.startedAt === null) return state
    if (now - state.startedAt < PROGRESS_MIN_VISIBLE_MS) return state
    return IDLE_NAVIGATION_PROGRESS
}

/**
 * The give-up timer fired. The bar is released only after `PROGRESS_GIVE_UP_MS`, so a clock that
 * drifted or a timer that fired early cannot shorten a navigation that is still in flight.
 */
export function expire(
    state: NavigationProgressSnapshot,
    now: number
): NavigationProgressSnapshot {
    if (!state.active || state.startedAt === null) return state
    return now - state.startedAt >= PROGRESS_GIVE_UP_MS
        ? IDLE_NAVIGATION_PROGRESS
        : state
}

let snapshot: NavigationProgressSnapshot = IDLE_NAVIGATION_PROGRESS
const listeners = new Set<() => void>()

let giveUpTimer: ReturnType<typeof setTimeout> | null = null
let releaseTimer: ReturnType<typeof setTimeout> | null = null

function publish(next: NavigationProgressSnapshot): void {
    if (next === snapshot) return
    snapshot = next
    for (const listener of listeners) listener()
}

function clearTimers(): void {
    if (giveUpTimer !== null) {
        clearTimeout(giveUpTimer)
        giveUpTimer = null
    }
    if (releaseTimer !== null) {
        clearTimeout(releaseTimer)
        releaseTimer = null
    }
}

/** The current snapshot. Stable while idle, as `useSyncExternalStore` requires. */
export function getNavigationProgress(): NavigationProgressSnapshot {
    return snapshot
}

export function subscribeNavigation(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** Called on navigation intent: a plain internal link click, a palette pick, a go-to key. */
export function startNavigation(): void {
    clearTimers()
    publish(begin(Date.now()))

    giveUpTimer = setTimeout(() => {
        giveUpTimer = null
        const startedAt = snapshot.startedAt
        // The timer is the authority: force the give-up window even if wall time drifted back.
        const now =
            startedAt === null
                ? Date.now()
                : Math.max(Date.now(), startedAt + PROGRESS_GIVE_UP_MS)
        publish(expire(snapshot, now))
        if (!snapshot.active) clearTimers()
    }, PROGRESS_GIVE_UP_MS)
}

/**
 * Called when the pathname changed (or on mount). If the minimum-visible window is still open,
 * the bar stays up and this schedules the release at the end of that window.
 */
export function completeNavigation(): void {
    const now = Date.now()
    const next = finish(snapshot, now)

    if (next === snapshot) {
        if (!snapshot.active || snapshot.startedAt === null) return
        if (releaseTimer !== null) return

        // The navigation landed early: release the bar when the minimum has been visible.
        if (giveUpTimer !== null) {
            clearTimeout(giveUpTimer)
            giveUpTimer = null
        }
        const startedAt = snapshot.startedAt
        releaseTimer = setTimeout(
            () => {
                releaseTimer = null
                const releaseAt = Math.max(
                    Date.now(),
                    startedAt + PROGRESS_MIN_VISIBLE_MS
                )
                publish(finish(snapshot, releaseAt))
            },
            Math.max(0, startedAt + PROGRESS_MIN_VISIBLE_MS - now)
        )
        return
    }

    clearTimers()
    publish(next)
}
