import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import {
    PageError,
    PageErrorState,
    PageLoading,
    PartialBanner,
    StaleMarker,
} from '../PageStates'

describe('PageError', () => {
    it('keeps the caller header and draws no heading of its own', () => {
        const { container } = render(
            <main>
                <header>
                    <h1>Deployments</h1>
                </header>
                <PageError
                    title="Could not load deployments"
                    onRetry={() => {}}
                />
            </main>
        )
        expect(
            screen.getByRole('heading', { name: 'Deployments' })
        ).toBeTruthy()
        expect(container.querySelectorAll('h1, h2, h3')).toHaveLength(1)
    })

    it('owns exactly one alert on the page register and says filters survived', () => {
        const { container } = render(
            <PageError
                title="Could not load deployments"
                filters={['status=failed', 'page=3']}
                onRetry={() => {}}
            />
        )
        expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1)
        expect(screen.getByText(/status=failed/)).toBeTruthy()
    })

    it('blocked register is not a second alert', () => {
        const { container } = render(
            <PageError register="blocked" title="Could not load this card" />
        )
        expect(container.querySelector('[role="alert"]')).toBeNull()
    })

    it('keeps the legacy PageErrorState import working', () => {
        render(<PageErrorState title="Failed to load" />)
        expect(screen.getByText('Failed to load')).toBeTruthy()
    })
})

describe('degraded regions', () => {
    it('PageLoading reserves a shape without a live region', () => {
        const { container } = render(<PageLoading shape="table" rows={3} />)
        expect(container.querySelector('[role="status"]')).toBeNull()
        expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
    })

    it('PartialBanner and StaleMarker speak through the announcer, not alert', () => {
        const { container } = render(
            <div>
                <PartialBanner
                    message="Some sources did not answer."
                    sources={['Swarm', 'Metrics']}
                />
                <StaleMarker lastLoadedAt="12:04" onRetry={() => {}} />
            </div>
        )
        expect(container.querySelector('[role="alert"]')).toBeNull()
        expect(container.querySelector('[role="status"]')).toBeNull()
        expect(screen.getByText(/Swarm, Metrics/)).toBeTruthy()
        expect(screen.getByText(/Last loaded 12:04/)).toBeTruthy()
    })
})
