'use client'

import { useEffect, useState } from 'react'

import { Button } from '@deployer/ui/dashboard'

import { App } from '@/routes'

/**
 * The last-resort recovery page.
 *
 * It is a plain client page with no API queries: when every query is failing, a screen
 * built on queries cannot tell the operator anything. It asks the dashboard's own
 * `/health` (the listener, not the API) and returns to the Board once the API answers.
 */

const HEALTH_POLL_MS = 2_000

type ApiState = 'up' | 'down' | 'unknown'

const API_WORD: Record<ApiState, string> = {
    up: 'Up',
    down: 'Down',
    unknown: 'Unknown',
}

interface HealthAnswer {
    ok: boolean
    api: ApiState
    checkedAt: string | null
}

function readHealthAnswer(value: unknown): HealthAnswer {
    if (typeof value !== 'object' || value === null) {
        return { ok: false, api: 'unknown', checkedAt: null }
    }
    const { ok, api, checkedAt } = value as {
        ok?: unknown
        api?: unknown
        checkedAt?: unknown
    }
    return {
        ok: ok === true,
        api: api === 'up' || api === 'down' ? api : 'unknown',
        checkedAt: typeof checkedAt === 'string' ? checkedAt : null,
    }
}

function checkedLabel(value: string | null): string {
    if (value === null) return 'Waiting for the first check'
    const at = new Date(value)
    return Number.isNaN(at.getTime()) ? 'Unknown' : at.toLocaleTimeString()
}

export default function UnavailablePage() {
    const [api, setApi] = useState<ApiState>('unknown')
    const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null)

    useEffect(() => {
        let active = true
        let timer: ReturnType<typeof setTimeout> | undefined
        const controller = new AbortController()

        const check = async () => {
            try {
                const response = await fetch('/health', {
                    cache: 'no-store',
                    signal: controller.signal,
                })
                const answer = readHealthAnswer(await response.json())
                if (!active) return

                setApi(answer.api)
                setLastCheckedAt(answer.checkedAt ?? new Date().toISOString())

                if (response.ok && answer.ok && answer.api === 'up') {
                    window.location.replace(App())
                    return
                }
            } catch {
                if (!active) return
                setApi('unknown')
                setLastCheckedAt(new Date().toISOString())
            }

            timer = setTimeout(() => void check(), HEALTH_POLL_MS)
        }

        void check()

        return () => {
            active = false
            controller.abort()
            if (timer !== undefined) clearTimeout(timer)
        }
    }, [])

    return (
        <main className="bg-background grid min-h-dvh place-items-center p-4">
            <div
                role="status"
                aria-live="polite"
                className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6"
            >
                <div className="space-y-1">
                    <h1 className="font-display text-xl leading-[26px] font-semibold">
                        Dashboard unavailable
                    </h1>
                    <p className="text-muted-foreground">
                        The dashboard is running, but its API is not answering.
                        This page checks again every two seconds and returns to
                        the Board when the API is back. Your data is not
                        affected.
                    </p>
                </div>
                <dl className="border-border bg-muted/40 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm">
                    <dt className="text-muted-foreground">Last check</dt>
                    <dd>{checkedLabel(lastCheckedAt)}</dd>
                    <dt className="text-muted-foreground">API</dt>
                    <dd>{API_WORD[api]}</dd>
                </dl>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="primary"
                        onClick={() => {
                            window.location.reload()
                        }}
                    >
                        Retry now
                    </Button>
                </div>
            </div>
        </main>
    )
}
