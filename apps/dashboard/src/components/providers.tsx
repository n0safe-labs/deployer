'use client'

import { HotkeysProvider } from '@tanstack/react-hotkeys'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import { ThemeProvider } from 'next-themes'
import { useState, type ReactNode } from 'react'
import { Toaster } from 'sonner'

/**
 * The devtools chunk is loaded only in development; keeping the plugin packages out of the
 * providers module keeps them out of the production entry chunk too.
 */
const DashboardDevtools = dynamic(
    () => import('./devtools').then((module) => module.DashboardDevtools),
    { ssr: false }
)

/**
 * App-wide providers: theme, query cache, keyboard shortcuts, toasts, devtools.
 *
 * A 401 is not retried (it means "sign in", not "try again"); everything else
 * gets one quiet retry, because a flaky read should not flash an error state.
 */
export function Providers({ children }: { children: ReactNode }) {
    const [client] = useState(
        () =>
            new QueryClient({
                defaultOptions: {
                    queries: {
                        staleTime: 10_000,
                        refetchOnWindowFocus: true,
                        retry: (failureCount, error) => {
                            const code = (error as { code?: string }).code
                            if (code === 'UNAUTHORIZED') return false
                            return failureCount < 1
                        },
                    },
                },
            })
    )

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
