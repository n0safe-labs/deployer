import { vi } from 'vitest'

import '@/test-support/mocks'
import { asComponent, describePageStates } from '@/test-support'

import IntegrationsPageRaw from './page'

vi.mock('./_hooks/use-registries', async () => {
    const { domainHooks } = await import('@/test-support')
    return domainHooks({
        useRegistries: () => ({
            data: { registries: [] },
            isLoading: false,
            isError: false,
            error: null,
            isRefetching: false,
            refetch: () => undefined,
        }),
    })
})

const IntegrationsPage = asComponent(IntegrationsPageRaw)

describePageStates('Admin providers hub', {
    page: () => <IntegrationsPage />,
    empty: { action: /connect/i },
})
