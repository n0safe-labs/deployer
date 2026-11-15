import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage, resetScenario, scenario } from '@/test-support'

import AdminLayout from './layout'

function mount() {
    return renderPage(
        <AdminLayout>
            <p>integrations content</p>
        </AdminLayout>
    )
}

describe('Admin layout role guard', () => {
    afterEach(() => {
        cleanup()
        resetScenario()
    })

    it('renders the page for a platform administrator', () => {
        scenario.role = 'admin'
        mount()
        expect(screen.getByText('integrations content')).toBeDefined()
    })

    it('shows the administrators-only state for a signed-in non-admin', () => {
        scenario.role = 'viewer'
        mount()
        expect(screen.queryByText('integrations content')).toBeNull()
        expect(screen.getByText('Administrators only')).toBeDefined()
    })

    it('shows the administrators-only state when signed out', () => {
        scenario.role = null
        mount()
        expect(screen.queryByText('integrations content')).toBeNull()
        expect(screen.getByText('Administrators only')).toBeDefined()
    })
})
