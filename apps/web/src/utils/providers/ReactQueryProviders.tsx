'use client'

import { QueryClientProvider } from '@tanstack/react-query'
import { useState, ReactNode } from 'react'

import { OfflineBanner } from './offline-banner'
import { createQueryClient } from './query-client'

export default function ReactQueryProviders({
    children,
}: Readonly<{ children: ReactNode }>) {
    // The initializer runs once; `createQueryClient` is also what the unit test mounts.
    const [queryClient] = useState(createQueryClient)
    return (
        <QueryClientProvider client={queryClient}>
            <OfflineBanner />
            {children}
        </QueryClientProvider>
    )
}
