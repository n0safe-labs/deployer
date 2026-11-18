'use client'

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from 'react'

/**
 * An announcement describes a *transition*, not a value: "Deployment started",
 * never "running". Values are already on screen; only changes are spoken.
 */
export interface AnnouncementIntent {
    message: string
    /**
     * When the transition began. Work that lands inside 400 ms is not spoken —
     * it was never a state.
     */
    since?: number
}

export type Announce = (intent: string | AnnouncementIntent) => void

const SILENT_MS = 400
const THROTTLE_MS = 2000

/**
 * Announcer — the queue behind the one app-level live region. Pure logic with
 * an injected clock so the throttle is testable; `PageAnnouncer` owns the DOM.
 */
export class Announcer {
    static readonly silentMs = SILENT_MS
    static readonly throttleMs = THROTTLE_MS

    private lastAt = Number.NEGATIVE_INFINITY
    private last = ''
    private queued: string | null = null
    private timer: ReturnType<typeof setTimeout> | null = null

    constructor(
        private readonly emit: (message: string) => void,
        private readonly now: () => number = () => Date.now()
    ) {}

    announce(intent: string | AnnouncementIntent): void {
        const message = (
            typeof intent === 'string' ? intent : intent.message
        ).trim()
        if (!message) return

        const at = this.now()
        const since = typeof intent === 'string' ? undefined : intent.since
        if (since !== undefined && at - since < SILENT_MS) return
        if (message === this.last && at - this.lastAt < THROTTLE_MS) return

        const wait = this.lastAt + THROTTLE_MS - at
        if (wait <= 0) {
            this.flush(message, at)
            return
        }

        // Inside the window: keep only the newest intent; a stale one is noise.
        this.queued = message
        this.timer ??= setTimeout(() => {
            this.timer = null
            const next = this.queued
            this.queued = null
            if (next !== null) this.flush(next, this.now())
        }, wait)
    }

    dispose(): void {
        if (this.timer !== null) clearTimeout(this.timer)
        this.timer = null
        this.queued = null
    }

    private flush(message: string, at: number): void {
        this.last = message
        this.lastAt = at
        this.emit(message)
    }
}

const AnnouncerContext = createContext<Announce | null>(null)

/** Outside the provider an intent is dropped: no surface owns a second region. */
const drop: Announce = () => {
    // no provider: nothing to speak through, and no fallback live region
}

/**
 * PageAnnouncer — the single live region for the app. Mount it once in the
 * dashboard shell, above every primitive; nothing below may own another.
 */
export function PageAnnouncer({ children }: { children?: ReactNode }) {
    const [spoken, setSpoken] = useState<{ text: string; id: number } | null>(
        null
    )
    const channel = useMemo(
        () =>
            new Announcer((text) => {
                setSpoken((previous) => ({
                    text,
                    id: (previous?.id ?? 0) + 1,
                }))
            }),
        []
    )
    useEffect(
        () => () => {
            channel.dispose()
        },
        [channel]
    )
    const announce = useCallback<Announce>(
        (intent) => {
            channel.announce(intent)
        },
        [channel]
    )

    return (
        <AnnouncerContext.Provider value={announce}>
            {children}
            <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="sr-only"
            >
                {spoken ? <span key={spoken.id}>{spoken.text}</span> : null}
            </div>
        </AnnouncerContext.Provider>
    )
}

/** Speak one transition through the app's live region. */
export function useAnnounce(): Announce {
    return useContext(AnnouncerContext) ?? drop
}
