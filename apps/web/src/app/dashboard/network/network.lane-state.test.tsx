import '@/test-support/mocks'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { renderPage, resetScenario, scenario } from '@/test-support'
import { populatedIngress } from '@/test-support/fixtures/platform'

import {
    deriveLaneState,
    laneNeverConfigured,
    laneProbeLabel,
    LaneStateWord,
} from './_components/network-copy'
import { NetworkOverviewView } from './network-view'

const PUBLIC_DOMAIN = 'apps.example.com'

function publicLane(enabled: boolean): NonNullable<IngressState['lanes']['public']> {
    return {
        enabled,
        provider: 'cloudflare-tunnel',
        domain: PUBLIC_DOMAIN,
        acknowledgedInboundPorts: false,
        options: {},
    }
}

/** The API keeps `domains.public` while the lane is paused — the bug this derivation must not repeat. */
const pausedIngress: IngressState = {
    ...populatedIngress,
    lanes: { ...populatedIngress.lanes, public: publicLane(false) },
    domains: { ...populatedIngress.domains, public: PUBLIC_DOMAIN },
    consoleUrls: {
        ...populatedIngress.consoleUrls,
        public: `https://web.${PUBLIC_DOMAIN}`,
    },
    edge: {
        providers: [],
        active: {
            providerId: 'cloudflare-tunnel',
            provider: null,
            status: {
                provisioned: true,
                health: 'healthy',
                detail: null,
                facts: [],
                resources: [],
            },
            serving: false,
        },
    },
}

const servingIngress: IngressState = {
    ...pausedIngress,
    lanes: { ...pausedIngress.lanes, public: publicLane(true) },
    edge: {
        providers: [],
        active: pausedIngress.edge.active
            ? { ...pausedIngress.edge.active, serving: true }
            : null,
    },
}

const unknownIngress: IngressState = {
    ...servingIngress,
    // The lanes say "serving" but the API reports no edge to corroborate it.
    edge: { providers: [], active: null },
}

afterEach(() => {
    cleanup()
    resetScenario()
})

describe('deriveLaneState', () => {
    it('reads a paused public lane as paused although its domain is still set', () => {
        expect(pausedIngress.domains.public).toBe(PUBLIC_DOMAIN)
        expect(deriveLaneState(pausedIngress, 'public')).toBe('paused')
    })

    it('reads a serving public lane as serving', () => {
        expect(deriveLaneState(servingIngress, 'public')).toBe('serving')
    })

    it('reads an unreported edge as unknown, never as paused', () => {
        expect(deriveLaneState(unknownIngress, 'public')).toBe('unknown')
    })

    it('reads the private lane from its switch and local as always on', () => {
        expect(deriveLaneState(populatedIngress, 'private')).toBe('serving')
        expect(
            deriveLaneState(
                {
                    ...populatedIngress,
                    lanes: {
                        ...populatedIngress.lanes,
                        private: {
                            ...populatedIngress.lanes.private,
                            enabled: false,
                        },
                    },
                },
                'private'
            )
        ).toBe('paused')
        expect(deriveLaneState(pausedIngress, 'local')).toBe('serving')
    })

    it('distinguishes never configured from paused', () => {
        const lanes = { ...populatedIngress.lanes, public: null }
        expect(laneNeverConfigured(lanes, 'public')).toBe(true)
        expect(laneNeverConfigured(lanes, 'private')).toBe(false)
    })
})

describe('lane probe words', () => {
    it('renders an absent or impossible check as not checked, never as no', () => {
        expect(laneProbeLabel(undefined)).toBe('Not checked')
        expect(
            laneProbeLabel({
                state: 'unchecked',
                reason: 'this lane has no console URL to probe',
            })
        ).toBe('Not checked — this lane has no console URL to probe')
    })

    it('renders a completed probe with code and latency', () => {
        expect(
            laneProbeLabel({
                state: 'reachable',
                statusCode: 200,
                latencyMs: 84.4,
            })
        ).toBe('200 · 84 ms')
    })

    it('renders unknown as "Not checked"', () => {
        render(<LaneStateWord state="unknown" />)
        expect(screen.getByText('Not checked')).toBeTruthy()
        expect(screen.queryByText('No')).toBeNull()
    })

    it('renders paused as "Paused"', () => {
        render(<LaneStateWord state="paused" />)
        expect(screen.getByText('Paused')).toBeTruthy()
    })
})

describe('network lane register', () => {
    function mount(ingress: IngressState) {
        scenario.state = 'populated'
        scenario.data.useIngress = ingress
        const view = renderPage(<NetworkOverviewView />)
        return view
    }

    it('renders a paused lane as paused and the internet as no — paused', async () => {
        const { container } = mount(pausedIngress)
        await act(async () => {
            await Promise.resolve()
        })

        const paused = container.querySelector('[data-lane-state="paused"]')
        expect(paused?.textContent).toBe('Paused')
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
            'Lanes'
        )
        expect(screen.getByText(`*.${PUBLIC_DOMAIN}`)).toBeTruthy()
        expect(screen.getByText('no — paused')).toBeTruthy()
        expect(
            container.querySelector('[data-lane-state="serving"]')
        ).not.toBeNull()
    })

    it('renders an unreported edge as not checked, not as paused', async () => {
        const { container } = mount(unknownIngress)
        await act(async () => {
            await Promise.resolve()
        })

        const unknown = container.querySelector('[data-lane-state="unknown"]')
        expect(unknown?.textContent).toBe('Not checked')
        expect(container.querySelector('[data-lane-state="paused"]')).toBeNull()
    })

    it('says a serving lane has no door when the agent reports the door absent', async () => {
        const { container } = mount({
            ...populatedIngress,
            mesh: {
                ...populatedIngress.mesh,
                doors: [
                    {
                        lane: 'local',
                        container: 'door-local',
                        bindAddress: '127.0.0.1',
                        port: 80,
                        state: 'absent',
                        detail: 'container removed',
                    },
                ],
            },
        })
        await act(async () => {
            await Promise.resolve()
        })

        const serving = container.querySelector('[data-lane-state="serving"]')
        expect(serving?.textContent).toBe('Serving (door absent)')
        expect(
            screen.getAllByText('127.0.0.1:80 absent').length
        ).toBeGreaterThan(0)
    })
})
