'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { Toaster } from '@n0safe-labs/ui/components/shadcn/sonner'
import ThemeProvider from '@n0safe-labs/ui/components/theme-provider'

/**
 * App-wide providers: theme, query cache, toasts.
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
                {children}
                <Toaster position="bottom-right" />
            </QueryClientProvider>
        </ThemeProvider>
    )
}
