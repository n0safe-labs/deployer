import { describe, expect, it } from 'vitest'

import {
    fingerprintOf,
    snapshotOfCompose,
    type ComposeSource,
} from './compose-source'
import {
    composeGateBlocks,
    composeGateStatusOf,
    composeReviewSourcePayload,
    composeSourceFromServer,
    composeSourceIdentityFromService,
    provisionalComposeSource,
} from './compose-review-server'

const snapshot = snapshotOfCompose('deploy/compose.yml', [
    {
        name: 'web',
        image: 'nginx:1.27',
        build: null,
        dockerfile: null,
        command: null,
        replicas: 1,
        ports: [{ container: 80, published: null, protocol: 'tcp' }],
        expose: [],
        dependsOn: [],
        environment: {},
        volumes: [],
        labels: {},
        healthcheck: null,
        healthcheckConfig: null,
        profiles: [],
        restart: null,
    },
])

const source: ComposeSource = {
    provider: 'github',
    appId: 'app-1',
    owner: 'acme',
    repo: 'api',
    branch: 'main',
    path: 'deploy/compose.yml',
    snapshot,
    fingerprint: fingerprintOf(snapshot),
    reviewedFingerprint: fingerprintOf(snapshot),
    reviewedAt: '2026-12-01T00:00:00.000Z',
    checkedAt: '2026-12-01T00:00:00.000Z',
    pending: null,
}

const view = {
    serviceId: '11111111-1111-4111-8111-111111111111',
    status: 'reviewed' as const,
    provider: 'github',
    appId: 'app-1',
    owner: 'acme',
    repo: 'api',
    branch: 'main',
    path: 'deploy/compose.yml',
    fingerprint: fingerprintOf(snapshot),
    reviewedFingerprint: fingerprintOf(snapshot),
    serviceConfigHash: 'd093a2f9',
    baselineSnapshot: snapshot,
    pending: null,
    version: 2,
    checkedAt: '2026-12-02T00:00:00.000Z',
    reviewedAt: '2026-12-01T00:00:00.000Z',
    reviewedBy: 'Ada',
}

describe('compose server gate', () => {
    it('blocks a compose service unless the server says reviewed', () => {
        expect(composeGateBlocks('reviewed', true)).toBe(false)
        expect(composeGateBlocks('pending', true)).toBe(true)
        expect(composeGateBlocks('missing', true)).toBe(true)
        expect(composeGateBlocks('unavailable', true)).toBe(true)
    })

    it('never blocks a service that has no compose source', () => {
        for (const status of [
            'reviewed',
            'pending',
            'missing',
            'unavailable',
        ] as const) {
            expect(composeGateBlocks(status, false)).toBe(false)
        }
    })

    it('treats a failed read as unavailable, which blocks a compose service', () => {
        expect(composeGateStatusOf(undefined)).toBe('unavailable')
        expect(composeGateStatusOf(view)).toBe('reviewed')
    })
})

describe('compose server cache mapping', () => {
    it('folds the server baseline and pending plan into the local source', () => {
        const mapped = composeSourceFromServer(
            {
                ...view,
                status: 'pending',
                fingerprint: 'bbbbbbbb',
                pending: {
                    snapshot,
                    diff: {
                        sourceChanged: false,
                        pathChanged: false,
                        volumesChanged: false,
                        networksChanged: false,
                        added: ['worker'],
                        removed: [],
                        changed: [],
                        hasChanges: true,
                    },
                    fingerprint: 'bbbbbbbb',
                    at: '2026-12-02T00:00:00.000Z',
                },
            },
            source
        )
        expect(mapped?.fingerprint).toBe('bbbbbbbb')
        expect(mapped?.pending?.diff.added).toEqual(['worker'])
        expect(mapped?.snapshot).toEqual(snapshot)
    })

    it('leaves the local source alone when the server has no baseline', () => {
        expect(
            composeSourceFromServer(
                { ...view, status: 'missing', baselineSnapshot: null },
                source
            )
        ).toBeNull()
    })
})

describe('legacy compose identity', () => {
    it('reconstructs the source from the saved provider and builder config', () => {
        expect(
            composeSourceIdentityFromService({
                providerConfig: {
                    sourceUrl: 'https://github.com/acme/api.git',
                    branch: 'main',
                    connectionId: 'app-1',
                },
                builderConfig: { composeFile: 'deploy/compose.yml' },
            })
        ).toEqual({
            appId: 'app-1',
            owner: 'acme',
            repo: 'api',
            branch: 'main',
            path: 'deploy/compose.yml',
        })
    })

    it('refuses to invent an identity without a repository or compose file', () => {
        expect(
            composeSourceIdentityFromService({
                providerConfig: { branch: 'main' },
                builderConfig: { composeFile: 'deploy/compose.yml' },
            })
        ).toBeNull()
        expect(
            composeSourceIdentityFromService({
                providerConfig: { sourceUrl: 'https://github.com/acme/api' },
                builderConfig: {},
            })
        ).toBeNull()
    })

    it('builds a provisional source the panel can render', () => {
        const identity = composeSourceIdentityFromService({
            providerConfig: { sourceUrl: 'https://github.com/acme/api' },
            builderConfig: { composeFile: 'deploy/compose.yml' },
        })
        if (identity === null) throw new Error('fixture must reconstruct')
        const provisional = provisionalComposeSource(identity)
        expect(provisional.path).toBe('deploy/compose.yml')
        expect(provisional.owner).toBe('acme')
        expect(provisional.snapshot.services).toEqual([])
    })

    it('sends the snapshot path as the source path', () => {
        expect(composeReviewSourcePayload(source, snapshot).path).toBe(
            'deploy/compose.yml'
        )
    })
})
