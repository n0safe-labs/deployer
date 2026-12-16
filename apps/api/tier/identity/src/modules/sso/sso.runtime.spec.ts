import { describe, expect, it } from 'vitest'

import { deriveSsoRuntimeStatus } from './sso.runtime'

const runtime = (
    overrides: Partial<
        Parameters<typeof deriveSsoRuntimeStatus>[0]['runtimes'][number]
    > = {}
) => ({
    id: 'rt-1',
    runtimeId: 'identity',
    service: 'identity',
    nodeId: null,
    loadedRevision: 3,
    loadedProviderIds: ['acme'],
    status: 'loaded' as const,
    lastError: null,
    loadedAt: new Date('2026-12-15T12:00:00Z'),
    updatedAt: new Date('2026-12-15T12:00:00Z'),
    ...overrides,
})

describe('deriveSsoRuntimeStatus', () => {
    it('is current when revision and enabled ids match the runtime', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 3,
            enabledProviderIds: ['acme'],
            runtimes: [runtime()],
        })
        expect(status.status).toBe('current')
        expect(status.restartRequired).toBe(false)
        expect(status.pendingProviderIds).toEqual([])
    })

    it('flags a changed revision and names unloaded provider ids', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 4,
            enabledProviderIds: ['acme', 'new-idp'],
            runtimes: [runtime()],
        })
        expect(status.status).toBe('pending_restart')
        expect(status.restartRequired).toBe(true)
        expect(status.pendingProviderIds).toEqual(['new-idp'])
    })

    it('flags a deleted provider even when loaded ids are longer', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 4,
            enabledProviderIds: [],
            runtimes: [runtime({ loadedRevision: 3 })],
        })
        expect(status.status).toBe('pending_restart')
        expect(status.pendingProviderIds).toEqual(['acme'])
        expect(status.restartRequired).toBe(true)
    })

    it('reports reload_failed with lastError when a runtime failed', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 4,
            enabledProviderIds: ['acme'],
            runtimes: [
                runtime({
                    status: 'failed',
                    lastError: 'certificate invalid',
                    loadedRevision: 3,
                }),
            ],
        })
        expect(status.status).toBe('reload_failed')
        expect(status.lastError).toBe('certificate invalid')
        expect(status.restartRequired).toBe(true)
    })

    it('is pending when no runtime has recorded a load and revision moved', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 2,
            enabledProviderIds: ['acme'],
            runtimes: [],
        })
        expect(status.status).toBe('pending_restart')
        expect(status.loadedRevision).toBe(0)
        expect(status.pendingProviderIds).toEqual(['acme'])
    })

    it('treats a pending_restart runtime row as pending even at the same revision', () => {
        const status = deriveSsoRuntimeStatus({
            revision: 1,
            enabledProviderIds: ['acme'],
            runtimes: [
                runtime({
                    loadedRevision: 1,
                    loadedProviderIds: ['acme'],
                    status: 'pending_restart',
                    lastError:
                        'restart_required: the auth runtime builds its static Better Auth handler at boot',
                }),
            ],
        })
        expect(status.status).toBe('pending_restart')
        expect(status.restartRequired).toBe(true)
        expect(status.lastError).toContain('restart_required')
    })
})
