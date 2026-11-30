'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { Toaster } from '@n0safe-labs/ui/components/shadcn/sonner'
import ThemeProvider from '@n0safe-labs/ui/components/theme-provider'

/**
 * App-wide providers: theme, query cache, toasts.
 *
 * Reads are fresh by default and are NOT refetched on window focus (a tab someone leaves open
 * during an install must not hammer the orchestrator). Each hook sets its own polling. One quiet
 * retry, because a flaky read should not flash an error state.
 */
export function Providers({ children }: { children: ReactNode }) {
    const [client] = useState(
        () =>
            new QueryClient({
                defaultOptions: {
                    queries: {
                        staleTime: 10_000,
                        refetchOnWindowFocus: false,
                        retry: 1,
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
                {children}
                <Toaster position="bottom-right" />
            </QueryClientProvider>
        </ThemeProvider>
    )
}
