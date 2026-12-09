import { describe, expect, it } from 'vitest'

import {
    composeReviewStatus,
    describeComposeDiff,
    diffCompose,
    fingerprintOf,
    planComposeCheck,
    sameComposeSource,
    serviceComposeConfigHash,
    snapshotOfCompose,
} from './compose-review'

import type { ComposeSnapshot } from './compose-snapshot'

const snapshot = snapshotOfCompose(
    'deploy/compose.yml',
    [
        {
            name: 'web',
            image: 'nginx:1.27',
            build: null,
            command: null,
            replicas: 1,
            ports: [80],
            dependsOn: ['db'],
            environment: { A: '1', B: '2' },
            volumes: ['data:/var/lib/data'],
            labels: { role: 'web' },
            restart: 'unless-stopped',
            healthcheck: 'curl -f http://localhost',
        },
        {
            name: 'db',
            image: 'postgres:17',
            build: null,
            command: null,
            replicas: null,
            ports: [5432],
            dependsOn: [],
            environment: { POSTGRES_DB: 'app' },
            volumes: ['data:/var/lib/postgresql/data'],
            labels: {},
            restart: 'always',
            healthcheck: null,
        },
    ],
    ['data'],
    ['default']
)

describe('compose snapshot', () => {
    it('fingerprints the same snapshot identically', () => {
        expect(fingerprintOf(structuredClone(snapshot))).toBe(
            fingerprintOf(snapshot)
        )
    })

    it('is insensitive to key order and whitespace', () => {
        const reordered = snapshotOfCompose(
            'deploy/compose.yml',
            [
                {
                    name: 'db',
                    image: ' postgres:17 ',
                    build: null,
                    command: null,
                    replicas: null,
                    ports: [5432],
                    dependsOn: [],
                    environment: { POSTGRES_DB: 'app' },
                    volumes: ['data:/var/lib/postgresql/data'],
                    labels: {},
                    restart: 'always',
                    healthcheck: null,
                },
                {
                    name: 'web',
                    image: 'nginx:1.27',
                    build: null,
                    command: null,
                    replicas: 1,
                    ports: [80],
                    dependsOn: ['db'],
                    environment: { B: '2', A: '1' },
                    volumes: ['data:/var/lib/data'],
                    labels: { role: 'web' },
                    restart: 'unless-stopped',
                    healthcheck: 'curl -f http://localhost',
                },
            ],
            ['data'],
            ['default']
        )
        expect(fingerprintOf(reordered)).toBe(fingerprintOf(snapshot))
    })

    it('treats a changed environment value as a change without storing it', () => {
        const changed = structuredClone(snapshot)
        const web = changed.services.find((entry) => entry.name === 'web')
        if (web === undefined) throw new Error('fixture lost its web service')
        web.environmentHash = 'ffffffff'
        expect(fingerprintOf(changed)).not.toBe(fingerprintOf(snapshot))
        expect(JSON.stringify(changed)).not.toContain('"A":"1"')
    })
})

describe('compose diff', () => {
    it('reports an added service and a removed one', () => {
        const next = structuredClone(snapshot)
        next.services = next.services.filter((entry) => entry.name !== 'db')
        next.services.push({
            ...next.services[0]!,
            name: 'cache',
            image: 'redis:7',
        })
        const diff = diffCompose(snapshot, next)
        expect(diff.added).toEqual(['cache'])
        expect(diff.removed).toEqual(['db'])
        expect(diff.hasChanges).toBe(true)
    })

    it('reports a changed image, port, volume, label and named volume', () => {
        const next = structuredClone(snapshot)
        const web = next.services.find((entry) => entry.name === 'web')!
        web.image = 'nginx:1.28'
        web.ports = [80, 443]
        web.volumes = ['data:/srv/data']
        web.labels = ['role', 'tier']
        next.namedVolumes = ['data', 'logs']
        next.networks = ['default', 'back']
        const diff = diffCompose(snapshot, next)
        const webChange = diff.changed.find((entry) => entry.name === 'web')
        expect(webChange?.fields.map((field) => field.field)).toEqual(
            expect.arrayContaining(['image', 'ports', 'volumes', 'labels'])
        )
        expect(diff.volumesChanged).toBe(true)
        expect(diff.networksChanged).toBe(true)
        expect(describeComposeDiff(diff)).toEqual(
            expect.arrayContaining([
                'The named volumes changed.',
                'The networks changed.',
            ])
        )
    })

    it('reports a moved path and a changed repository as source changes', () => {
        const moved = structuredClone(snapshot)
        moved.path = 'docker-compose.yml'
        const pathDiff = diffCompose(snapshot, moved)
        expect(pathDiff.pathChanged).toBe(true)
        expect(describeComposeDiff(pathDiff)).toContain(
            'The compose file path moved.'
        )

        const sourceDiff = diffCompose(snapshot, snapshot, {
            sourceChanged: true,
        })
        expect(sourceDiff.hasChanges).toBe(true)
        expect(describeComposeDiff(sourceDiff)).toContain(
            'The repository or branch changed.'
        )
    })
})

describe('compose review plan', () => {
    const reviewed = fingerprintOf(snapshot)

    it('records a pending plan when the file differs from the baseline', () => {
        const next = structuredClone(snapshot)
        next.services[0]!.image = 'nginx:1.28'
        const plan = planComposeCheck({
            baseline: snapshot,
            reviewedFingerprint: reviewed,
            snapshot: next,
            sourceChanged: false,
            at: '2026-12-09T12:00:00.000Z',
        })
        expect(plan.pending).not.toBeNull()
        expect(plan.pending?.fingerprint).toBe(fingerprintOf(next))
        expect(plan.pending?.diff.hasChanges).toBe(true)
    })

    it('clears the plan when the file returns to the reviewed baseline', () => {
        const plan = planComposeCheck({
            baseline: snapshot,
            reviewedFingerprint: reviewed,
            snapshot: structuredClone(snapshot),
            sourceChanged: false,
            at: '2026-12-09T12:00:00.000Z',
        })
        expect(plan.pending).toBeNull()
    })

    it('keeps a pending plan when only the source identity moved', () => {
        const plan = planComposeCheck({
            baseline: snapshot,
            reviewedFingerprint: reviewed,
            snapshot: structuredClone(snapshot),
            sourceChanged: true,
            at: '2026-12-09T12:00:00.000Z',
        })
        expect(plan.pending?.diff.sourceChanged).toBe(true)
    })
})

describe('compose source identity', () => {
    it('compares the repository, branch and path', () => {
        const source = {
            provider: 'github' as const,
            appId: 'app-1',
            owner: 'acme',
            repo: 'api',
            branch: 'main',
            path: 'deploy/compose.yml',
        }
        expect(sameComposeSource(source, source)).toBe(true)
        expect(
            sameComposeSource(source, { ...source, branch: 'release' })
        ).toBe(false)
        expect(sameComposeSource(source, { ...source, path: 'other.yml' })).toBe(
            false
        )
    })
})

describe('compose review status', () => {
    const row = {
        provider: 'github',
        appId: 'app-1',
        owner: 'acme',
        repo: 'api',
        branch: 'main',
        path: 'deploy/compose.yml',
        fingerprint: 'aaaaaaaa',
        reviewedFingerprint: 'aaaaaaaa',
        serviceConfigHash: 'bbbbbbbb',
        baselineSnapshot: snapshot,
        pendingSnapshot: null,
        pendingDiff: null,
        pendingFingerprint: null,
        pendingAt: null,
        version: 1,
        checkedAt: null,
        reviewedAt: null,
        reviewedBy: null,
    }

    it('is missing without a row', () => {
        expect(composeReviewStatus(null)).toBe('missing')
    })

    it('is reviewed when the read matches the baseline', () => {
        expect(composeReviewStatus(row)).toBe('reviewed')
    })

    it('is pending while a newer read waits', () => {
        expect(
            composeReviewStatus({
                ...row,
                pendingFingerprint: 'cccccccc',
                pendingSnapshot: snapshot,
            })
        ).toBe('pending')
    })

    it('is pending when the last read no longer matches the baseline', () => {
        expect(
            composeReviewStatus({ ...row, fingerprint: 'dddddddd' })
        ).toBe('pending')
    })
})

describe('service compose configuration', () => {
    it('normalises the configuration before hashing it', () => {
        const first = serviceComposeConfigHash({
            builderId: 'docker_compose',
            builderConfig: {
                composeFile: ' deploy/compose.yml ',
                profiles: ['b', 'a', 'a'],
            },
        })
        const second = serviceComposeConfigHash({
            builderId: 'docker_compose',
            builderConfig: {
                profiles: ['a', 'b'],
                composeFile: 'deploy/compose.yml',
            },
        })
        expect(first).toBe(second)
        expect(first).toMatch(/^[0-9a-f]{8}$/)
    })

    it('changes when the builder, file or profiles change', () => {
        const base = serviceComposeConfigHash({
            builderId: 'docker_compose',
            builderConfig: { composeFile: 'deploy/compose.yml' },
        })
        expect(
            serviceComposeConfigHash({
                builderId: 'dockerfile',
                builderConfig: { composeFile: 'deploy/compose.yml' },
            })
        ).not.toBe(base)
        expect(
            serviceComposeConfigHash({
                builderId: 'docker_compose',
                builderConfig: { composeFile: 'other.yml' },
            })
        ).not.toBe(base)
        expect(
            serviceComposeConfigHash({
                builderId: 'docker_compose',
                builderConfig: {
                    composeFile: 'deploy/compose.yml',
                    profiles: ['dev'],
                },
            })
        ).not.toBe(base)
    })
})

// A shared vector the runtime gate spec asserts too: the two implementations
// must stay byte-for-byte compatible or a reviewed service would block forever.
describe('shared hash vector', () => {
    it('matches the runtime gate vector', () => {
        expect(
            serviceComposeConfigHash({
                builderId: 'docker_compose',
                builderConfig: {
                    composeFile: 'deploy/compose.yml',
                    profiles: ['prod', 'web'],
                },
            })
        ).toBe('d093a2f9')
    })
})

// Keep the fixture type honest: the compiler rejects a snapshot whose fields
// drift from the server model.
const typedFixture: ComposeSnapshot = snapshot
expect(typedFixture).toBeDefined()
