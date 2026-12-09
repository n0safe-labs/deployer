import { describe, expect, it } from 'vitest'

import {
    overviewStatus,
    probeInScope,
    releaseInScope,
    type OverviewProbeEnvironment,
    type OverviewRelease,
} from './overview-status'

function release(
    patch: Partial<OverviewRelease> & { id: string }
): OverviewRelease {
    return {
        name: patch.id,
        environment: 'production',
        status: 'success',
        createdAt: '2026-12-01T00:00:00.000Z',
        ...patch,
    }
}

const PROBE = { status: 'healthy' as const, checkedAt: '2026-12-01T00:00:00Z' }

describe('overviewStatus', () => {
    it('keeps the previous success serving when the newest attempt failed', () => {
        const success = release({
            id: 'success',
            createdAt: '2026-12-01T10:00:00.000Z',
        })
        const failed = release({
            id: 'failed',
            status: 'failed',
            createdAt: '2026-12-02T10:00:00.000Z',
        })

        const status = overviewStatus({
            releases: [failed, success],
            releasesTotal: 2,
            releasesUnread: false,
            environment: null,
            probe: PROBE,
            probeChecked: true,
        })

        expect(status.running).toEqual({ state: 'found', release: success })
        expect(status.attempt).toEqual({ state: 'found', release: failed })
        expect(status.probe).toEqual({ state: 'found', probe: PROBE })
    })

    it('reports a successful attempt separately from a failing probe', () => {
        const success = release({
            id: 'success',
            createdAt: '2026-12-02T10:00:00.000Z',
        })
        const unhealthy = {
            status: 'unhealthy' as const,
            checkedAt: '2026-12-02T10:05:00Z',
        }

        const status = overviewStatus({
            releases: [success],
            releasesTotal: 1,
            releasesUnread: false,
            environment: 'production',
            probe: unhealthy,
            probeChecked: true,
        })

        expect(status.running).toEqual({ state: 'found', release: success })
        expect(status.attempt).toEqual({ state: 'found', release: success })
        expect(status.probe).toEqual({ state: 'found', probe: unhealthy })
    })

    it('reports an unknown probe without inventing a status', () => {
        const status = overviewStatus({
            releases: [release({ id: 'success' })],
            releasesTotal: 1,
            releasesUnread: false,
            environment: null,
            probe: { status: 'unknown', checkedAt: '2026-12-02T10:05:00Z' },
            probeChecked: true,
        })

        expect(status.probe).toEqual({
            state: 'found',
            probe: { status: 'unknown', checkedAt: '2026-12-02T10:05:00Z' },
        })
    })

    it('says releases are not checked when the deployment read failed', () => {
        const status = overviewStatus({
            releases: [
                release({ id: 'success' }),
                release({ id: 'failed', status: 'failed' }),
            ],
            releasesTotal: 2,
            releasesUnread: true,
            environment: null,
            probe: null,
            probeChecked: false,
        })

        expect(status.running).toEqual({ state: 'not-checked' })
        expect(status.attempt).toEqual({ state: 'not-checked' })
        expect(status.probe).toEqual({ state: 'not-checked' })
    })

    it('says no success in a truncated window and keeps the newest attempt', () => {
        const window = Array.from({ length: 10 }, (_, index) =>
            release({
                id: `failed-${String(index)}`,
                status: 'failed',
                createdAt: `2026-12-0${String(9 - index)}T10:00:00.000Z`,
            })
        )

        const status = overviewStatus({
            releases: window,
            releasesTotal: 25,
            releasesUnread: false,
            environment: null,
            probe: null,
            probeChecked: true,
        })

        expect(status.running).toEqual({
            state: 'none',
            loaded: 10,
            truncated: true,
        })
        expect(status.attempt).toEqual({
            state: 'found',
            release: window[0],
        })
    })

    it('distinguishes no stored probe from an unread probe store', () => {
        const noProbe = overviewStatus({
            releases: [],
            releasesTotal: 0,
            releasesUnread: false,
            environment: null,
            probe: null,
            probeChecked: true,
        })
        const unreadProbe = overviewStatus({
            releases: [],
            releasesTotal: 0,
            releasesUnread: false,
            environment: null,
            probe: null,
            probeChecked: false,
        })

        expect(noProbe.probe).toEqual({ state: 'none' })
        expect(unreadProbe.probe).toEqual({ state: 'not-checked' })
    })

    it('only counts releases of the selected instance', () => {
        const production = release({
            id: 'production',
            environment: 'production',
            createdAt: '2026-12-01T00:00:00.000Z',
        })
        const preview = release({
            id: 'preview',
            environment: 'Preview',
            createdAt: '2026-12-02T00:00:00.000Z',
        })

        const status = overviewStatus({
            releases: [preview, production],
            releasesTotal: 2,
            releasesUnread: false,
            environment: 'production',
            probe: PROBE,
            probeChecked: true,
        })

        expect(status.running).toEqual({
            state: 'found',
            release: production,
        })
        expect(status.attempt).toEqual({
            state: 'found',
            release: production,
        })
    })
})

describe('probeInScope', () => {
    const environments: OverviewProbeEnvironment[] = [
        {
            environmentId: 'env-production',
            environment: 'production',
            lastProbe: {
                status: 'unhealthy',
                observedAt: '2026-12-02T10:00:00Z',
            },
        },
        {
            environmentId: 'env-preview',
            environment: 'Preview',
            lastProbe: {
                status: 'healthy',
                observedAt: '2026-12-02T11:00:00Z',
            },
        },
    ]

    it('uses the service-wide probe when no instance is selected', () => {
        expect(
            probeInScope(
                {
                    lastProbe: {
                        status: 'starting',
                        observedAt: '2026-12-02T12:00:00Z',
                    },
                    environments,
                },
                { environment: null, environmentId: null }
            )
        ).toEqual({ status: 'starting', checkedAt: '2026-12-02T12:00:00Z' })
    })

    it('prefers the environment id, then the name', () => {
        expect(
            probeInScope(
                { lastProbe: null, environments },
                { environment: 'preview', environmentId: 'env-preview' }
            )
        ).toEqual({ status: 'healthy', checkedAt: '2026-12-02T11:00:00Z' })

        expect(
            probeInScope(
                { lastProbe: null, environments },
                { environment: 'PREVIEW', environmentId: null }
            )
        ).toEqual({ status: 'healthy', checkedAt: '2026-12-02T11:00:00Z' })
    })

    it('returns no probe for an instance the store never probed', () => {
        expect(
            probeInScope(
                { lastProbe: null, environments },
                { environment: 'staging', environmentId: null }
            )
        ).toBeNull()
    })

    it('returns null when the health read did not answer', () => {
        expect(
            probeInScope(undefined, {
                environment: 'production',
                environmentId: null,
            })
        ).toBeNull()
    })
})

describe('releaseInScope', () => {
    it('matches environment names without case or surrounding spaces', () => {
        expect(releaseInScope({ environment: ' Preview ' }, 'preview')).toBe(
            true
        )
        expect(releaseInScope({ environment: 'preview' }, 'production')).toBe(
            false
        )
        expect(releaseInScope({ environment: 'production' }, null)).toBe(true)
    })
})
