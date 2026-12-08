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

import { OutageTracker, gatewayStatusOf } from '@/lib/api-outage'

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
    const [client] = useState(createQueryClient)

    return (
        <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
        >
            <QueryClientProvider client={client}>
                <HotkeysProvider>
                    {children}
                    <Toaster position="bottom-right" />
                    {process.env.NODE_ENV === 'production' ? null : (
                        <DashboardDevtools />
                    )}
                </HotkeysProvider>
            </QueryClientProvider>
        </ThemeProvider>
    )
}

function createQueryClient(): QueryClient {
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
    const client = new QueryClient({
        queryCache,
        defaultOptions: {
            queries: {
                staleTime: 10_000,
                refetchOnWindowFocus: true,
                retry: (failureCount, error) => {
                    if (isUnauthorized(error)) return false
                    return failureCount < 1
                },
            },
        },
    })
    holder.client = client
    return client
}

/**
 * True for the shapes a 401 arrives in: ORPC's `status`, a nested `data.status`,
 * or its `UNAUTHORIZED` code.
 */
function isUnauthorized(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const { code, status, data } = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown } | null
    }
    if (code === 'UNAUTHORIZED') return true
    if (status === 401 || status === '401') return true
    return (
        typeof data === 'object' &&
        data !== null &&
        (data.status === 401 || data.status === '401')
    )
}
