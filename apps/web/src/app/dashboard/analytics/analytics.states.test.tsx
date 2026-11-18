import '@/test-support/mocks'

import { screen } from '@testing-library/react'
import { expect } from 'vitest'

import { describePageStates } from '@/test-support'

import { AnalyticsView } from './analytics-view'

describePageStates('Analytics', {
    page: () => <AnalyticsView />,
    search: { range: '7d' },
    // The empty chart offers a wider range first; the widest range links out.
    empty: { action: /widen|deploy|project|service|create/i },
    populated: () => {
        // The range comes from the URL, not local state.
        expect(screen.getAllByText(/Last 7 days/).length).toBeGreaterThan(0)
        // Compare only says something when the payload carried a previous window.
        expect(screen.queryByText(/not available yet/i)).toBeNull()
        // Nothing probes health, so no uptime share may be printed as fact.
        expect(screen.queryByText(/uptime not reported/)).toBeNull()
        expect(screen.queryByText(/% over 24 h/)).toBeNull()
        // The health strip names the source and says when the last check was.
        expect(screen.getByText(/latest deployment outcome/i)).toBeTruthy()
    },
})
