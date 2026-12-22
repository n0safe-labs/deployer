'use client'

import { HotkeysProvider } from '@tanstack/react-hotkeys'
import {
    QueryCache,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import { ThemeProvider } from 'next-themes'
import { useState, type ReactNode } from 'react'
import { Toaster } from 'sonner'

import { OutboxStatusPanel } from '@/domains/offline/components/outbox-status-panel'
import { OutageTracker, gatewayStatusOf } from '@/lib/api/api-outage'
import { isUnauthorized } from '@/lib/errors/http-errors'
import { createQueryClient } from '@/lib/query/query-client/query-client'
import { NuqsProvider } from '@/lib/url-state/NuqsProvider'

import { PwaRuntime } from '../pwa/pwa-runtime'

/**
 * The devtools chunk is loaded only in development; keeping the plugin packages out of the
 * providers module keeps them out of the production entry chunk too.
 */
const DashboardDevtools = dynamic(
    () => import('./devtools').then((module) => module.DashboardDevtools),
    { ssr: false }
)

const SIGNIN_PATH = '/signin'
const UNAVAILABLE_PATH = '/unavailable'

/**
 * App-wide providers: theme, query cache, keyboard shortcuts, toasts, devtools.
 *
 * A 401 is not retried (it means "sign in", not "try again"); everything else
 * gets one quiet retry, because a flaky read should not flash an error state.
 *
 * A 401 anywhere also means the session this tab was built on no longer exists.
 * The query cache is cleared once and the tab goes to sign-in with the current
 * path as `next`, so stale user-scoped data is never shown to the next visitor.
 * The sign-in page itself is exempt: clearing there and redirecting again would
 * loop.
 *
 * Two gateway failures inside twenty seconds mean the API itself is not answering.
 * Retrying every route on the page cannot help, so the tab goes to the recovery page
 * once; that page polls the dashboard's own liveness endpoint and returns on its own.
 */
export function Providers({ children }: { children: ReactNode }) {
    const [client] = useState(createProvidersClient)

    return (
        <NuqsProvider>
            <ThemeProvider
                attribute="class"
                defaultTheme="system"
                enableSystem
                disableTransitionOnChange
            >
                <QueryClientProvider client={client}>
                    <HotkeysProvider>
                        {children}
                        <PwaRuntime />
                        <OutboxStatusPanel
                            hideWhenEmpty
                            className="pointer-events-auto fixed inset-x-3 bottom-24 z-40 mx-auto max-w-md"
                        />
                        <Toaster position="bottom-right" />
                        {process.env.NODE_ENV === 'production' ? null : (
                            <DashboardDevtools />
                        )}
                    </HotkeysProvider>
                </QueryClientProvider>
            </ThemeProvider>
        </NuqsProvider>
    )
}

/**
 * Option A wiring: this provider builds the watchdog `QueryCache` (its
 * onError needs the client through `holder`, plus navigation, which lives
 * here) and hands it to the factory in `@/lib/query-client`, which owns the
 * single production `QueryClient` construction and its exact defaults.
 */
function createProvidersClient(): QueryClient {
    let recovering = false
    const holder: { client?: QueryClient } = {}
    const outage = new OutageTracker()
    const queryCache = new QueryCache({
        onError: (error) => {
            if (recovering) return
            if (isUnauthorized(error)) {
                recovering = true
                holder.client?.clear()
                if (typeof window === 'undefined') return
                if (window.location.pathname.startsWith(SIGNIN_PATH)) return
                const next = `${window.location.pathname}${window.location.search}`
                window.location.assign(
                    `${SIGNIN_PATH}?next=${encodeURIComponent(next)}`
                )
                return
            }

            const status = gatewayStatusOf(error)
            if (status === undefined || !outage.record(status)) return
            if (typeof window === 'undefined') return
            if (window.location.pathname.startsWith(UNAVAILABLE_PATH)) return
            window.location.assign(UNAVAILABLE_PATH)
        },
    })
    const client = createQueryClient({ queryCache })
    holder.client = client
    return client
}
