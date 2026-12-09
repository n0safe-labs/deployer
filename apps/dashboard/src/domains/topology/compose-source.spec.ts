import { describe, expect, it } from 'vitest'

import {
    composeServicesFromDetection,
    planFromDetection,
    type ComposeService,
} from './compose'
import {
    acceptComposeCheck,
    composeChanged,
    composeNeedsReview,
    composeSourceFrom,
    describeComposeDiff,
    diffCompose,
    fingerprintOf,
    recordComposeCheck,
    snapshotOfCompose,
} from './compose-source'

const service = (
    name: string,
    overrides: Partial<ComposeService> = {}
): ComposeService => ({
    name,
    image: `ghcr.io/acme/${name}:latest`,
    build: null,
    dockerfile: null,
    command: null,
    ports: [{ container: 3000, published: null, protocol: 'http' }],
    expose: [],
    dependsOn: [],
    environment: { DATABASE_URL: 'postgres://db:5432/app' },
    volumes: [],
    replicas: null,
    healthcheck: null,
    healthcheckConfig: null,
    labels: {},
    profiles: [],
    restart: null,
    ...overrides,
})

describe('compose snapshots', () => {
    it('normalises order, duplicates and key order', () => {
        const one = snapshotOfCompose('compose.yml', [
            service('web'),
            service('db', {
                ports: [{ container: 5432, published: null, protocol: 'tcp' }],
            }),
        ])
        const two = snapshotOfCompose('compose.yml', [
            service('db', {
                ports: [{ container: 5432, published: null, protocol: 'tcp' }],
            }),
            service('web'),
        ])
        expect(fingerprintOf(one)).toBe(fingerprintOf(two))
    })

    it('reports added, removed and changed services', () => {
        const before = snapshotOfCompose('compose.yml', [
            service('web'),
            service('db'),
        ])
        const after = snapshotOfCompose('compose.yml', [
            service('web', {
                image: 'ghcr.io/acme/web:2',
                ports: [{ container: 8080, published: null, protocol: 'http' }],
                environment: {
                    DATABASE_URL: 'postgres://db:5432/app',
                    REDIS_URL: 'redis://cache:6379',
                },
            }),
            service('cache'),
        ])
        const diff = diffCompose(before, after)
        expect(diff.added).toEqual(['cache'])
        expect(diff.removed).toEqual(['db'])
        expect(diff.changed).toHaveLength(1)
        expect(diff.changed[0]?.name).toBe('web')
        expect(diff.changed[0]?.fields.map((field) => field.field)).toEqual([
            'image',
            'ports',
            'environment',
        ])
        expect(describeComposeDiff(diff).join(' ')).toContain(
            'New compose service: cache'
        )
    })

    it('notices a changed environment value without storing it', () => {
        const before = snapshotOfCompose('compose.yml', [service('web')])
        const after = snapshotOfCompose('compose.yml', [
            service('web', {
                environment: { DATABASE_URL: 'postgres://other:5432/app' },
            }),
        ])
        const diff = diffCompose(before, after)
        expect(
            diff.changed[0]?.fields.some(
                (field) => field.field === 'environment values'
            )
        ).toBe(true)
        expect(JSON.stringify(after)).not.toContain('postgres://other')
    })

    it('keeps the baseline until a reviewer accepts the change', () => {
        const baseline = snapshotOfCompose('compose.yml', [service('web')])
        const source = composeSourceFrom({
            appId: 'app',
            owner: 'acme',
            repo: 'api',
            branch: 'main',
            snapshot: baseline,
            at: '2026-01-01T00:00:00.000Z',
        })
        expect(composeNeedsReview(source)).toBe(false)

        const changed = {
            ...baseline,
            services: [
                ...baseline.services,
                { ...baseline.services[0]!, name: 'worker' },
            ],
        }
        const pending = recordComposeCheck(
            source,
            changed,
            '2026-01-02T00:00:00.000Z'
        )
        expect(composeNeedsReview(pending)).toBe(true)
        expect(pending.fingerprint).toBe(source.fingerprint)
        expect(composeChanged(pending, changed).changed).toBe(true)

        const accepted = acceptComposeCheck(pending, '2026-01-02T01:00:00.000Z')
        expect(composeNeedsReview(accepted)).toBe(false)
        expect(accepted.reviewedAt).toBe('2026-01-02T01:00:00.000Z')
        expect(accepted.snapshot.services.map((entry) => entry.name)).toContain(
            'worker'
        )
    })

    it('goes back to in step when the file returns to the reviewed content', () => {
        const baseline = snapshotOfCompose('compose.yml', [service('web')])
        const source = composeSourceFrom({
            appId: 'app',
            owner: 'acme',
            repo: 'api',
            branch: 'main',
            snapshot: baseline,
            at: '2026-01-01T00:00:00.000Z',
        })
        const changed = recordComposeCheck(
            source,
            { ...baseline, path: 'other.yml' },
            '2026-01-02T00:00:00.000Z'
        )
        expect(composeNeedsReview(changed)).toBe(true)
        const back = recordComposeCheck(
            changed,
            baseline,
            '2026-01-03T00:00:00.000Z'
        )
        expect(composeNeedsReview(back)).toBe(false)
    })
})

describe('compose read through a provider', () => {
    it('builds the same plan from detected compose services', () => {
        const plan = planFromDetection(
            {
                composeFile: 'deploy/compose.yml',
                composeServices: [
                    {
                        name: 'web',
                        image: 'ghcr.io/acme/web:1',
                        ports: [3000],
                        dependsOn: ['db'],
                        environment: { DATABASE_URL: 'postgres://db:5432/app' },
                    },
                    { name: 'db', image: 'postgres:16', ports: [5432] },
                ],
            },
            { type: 'single', name: 'shop' }
        )
        expect(plan.parsed.errors).toEqual([])
        expect(
            plan.plan.services[0]?.components.map((entry) => entry.name)
        ).toEqual(['web', 'db'])
        const split = planFromDetection(
            {
                composeFile: 'deploy/compose.yml',
                composeServices: [
                    {
                        name: 'web',
                        image: 'ghcr.io/acme/web:1',
                        ports: [3000],
                        dependsOn: ['db'],
                        environment: { DATABASE_URL: 'postgres://db:5432/app' },
                    },
                    { name: 'db', image: 'postgres:16', ports: [5432] },
                ],
            },
            { type: 'split' }
        )
        expect(
            split.plan.bindings.some(
                (binding) =>
                    binding.consumer === 'web' && binding.provider === 'db'
            )
        ).toBe(true)
        expect(
            composeServicesFromDetection({
                composeServices: [
                    { name: 'db', image: 'postgres:16', ports: [5432] },
                ],
            })[0]?.ports[0]?.container
        ).toBe(5432)
    })

    it('keeps the build context and Dockerfile a detected compose service names', () => {
        const [built] = composeServicesFromDetection({
            composeServices: [
                {
                    name: 'web',
                    image: '',
                    build: {
                        context: 'apps/web',
                        dockerfile: 'Dockerfile.dev',
                    },
                    ports: [3000],
                    environment: { DATABASE_URL: 'postgres://db:5432/app' },
                },
            ],
        })
        expect(built?.build).toBe('apps/web')
        expect(built?.dockerfile).toBe('Dockerfile.dev')
        expect(built?.image).toBeNull()
    })

    it('reports a file with no readable service instead of inventing one', () => {
        const plan = planFromDetection({
            composeFile: 'compose.yml',
            composeServices: [],
        })
        expect(plan.parsed.errors.length).toBeGreaterThan(0)
        expect(plan.plan.services).toEqual([])
    })
})
