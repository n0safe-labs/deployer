import '@/test-support/mocks'

import { screen } from '@testing-library/react'
import { expect } from 'vitest'

import { describePageStates } from '@/test-support'

import { AnalyticsView } from './analytics-view'

describePageStates('Analytics', {
    page: () => <AnalyticsView />,
    search: { range: '7d' },
    empty: { action: /deploy|project|service|create/i },
    populated: () => {
        // The range comes from the URL, not local state.
        expect(screen.getAllByText(/Last 7 days/).length).toBeGreaterThan(0)
        // Nothing probes health, so no uptime share may be printed as fact.
        expect(screen.queryByText(/uptime not reported/)).toBeNull()
        expect(screen.queryByText(/% over 24 h/)).toBeNull()
    },
})
