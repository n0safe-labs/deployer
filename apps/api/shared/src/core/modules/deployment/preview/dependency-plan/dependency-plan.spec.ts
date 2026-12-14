import { describe, expect, it } from 'vitest'

import type { PreviewSourceTemplate } from '@deployer/contracts-entities'

import {
    claimsFor,
    planTeardown,
    resolveDependencyPlan,
    type DependencyPlanInput,
    type DependencyPlanTarget,
} from './dependency-plan'

const instance = (
    over: Partial<DependencyPlanTarget> & { name: string }
): DependencyPlanTarget => ({
    serviceId: over.name,
    projectId: 'project-1',
    environment: 'staging',
    runtime: 'swarm',
    ...over,
})

const service: DependencyPlanTarget = {
    serviceId: 'web',
    name: 'web',
    projectId: 'project-1',
    environment: 'preview',
    runtime: 'swarm',
}

const template = (
    over: Partial<PreviewSourceTemplate>
): PreviewSourceTemplate => ({
    backendResolution: { mode: 'linked-preview' },
    linkedServices: [],
    subdomainTemplate: '{branch}-{service}',
    ...over,
})

const inputOf = (
    over: Partial<DependencyPlanInput> = {}
): DependencyPlanInput => ({
    runId: 'run-1',
    service,
    preview: template({}),
    targets: [],
    ...over,
})

const planOf = (over: Partial<DependencyPlanInput>) => {
    const result = resolveDependencyPlan(inputOf(over))
    if (!result.ok) {
        throw new Error(
            `expected a plan, got: ${result.issues.map((i) => `${i.code}: ${i.detail}`).join(' | ')}`
        )
    }
    return result.plan
}

const issuesOf = (over: Partial<DependencyPlanInput>) => {
    const result = resolveDependencyPlan(inputOf(over))
    if (result.ok) throw new Error('expected the plan to be refused')
    return result.issues
}

const api = instance({ name: 'api', environment: 'staging' })
const apiPreview = instance({ name: 'api', environment: 'preview' })
const postgres = instance({
    name: 'api-db',
    environment: 'staging',
    kind: 'database',
    engine: 'postgres',
})

describe('resolveDependencyPlan — the five modes', () => {
    it('shared: reuses a long-lived instance and owns nothing', () => {
        const plan = planOf({
            preview: template({
                backendResolution: { mode: 'shared' },
                linkedServices: [{ serviceId: 'api', mode: 'shared' }],
            }),
            targets: [api, apiPreview],
        })

        const [entry] = plan.entries
        expect(entry).toMatchObject({
            dependencyId: 'api',
            mode: 'shared',
            action: 'reuse',
            seed: 'none',
            ownership: { owner: null, teardown: 'never' },
            resourceKey: null,
            quotaUnits: 0,
        })
        expect(plan.usage).toMatchObject({
            created: 0,
            reused: 1,
            linked: 0,
            quotaUnits: 0,
        })
    })

    it('staging: reuses the dependency staging instance', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'staging' }],
            }),
            targets: [api],
        })

        expect(plan.entries[0]).toMatchObject({
            mode: 'staging',
            action: 'reuse',
            target: { environment: 'staging' },
        })
    })

    it('isolated: creates one resource owned by the run', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'isolated' }],
            }),
            targets: [api],
        })

        expect(plan.entries[0]).toMatchObject({
            mode: 'isolated',
            action: 'create',
            ownership: { owner: 'run-1', teardown: 'on-run-destroy' },
            resourceKey: 'run-1:api',
            quotaUnits: 1,
        })
        expect(plan.entries[0]?.target.environment).toBe('preview')
    })

    it('ephemeral: creates a per-run resource too, torn down with the run', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'ephemeral' }],
            }),
            targets: [api],
        })

        expect(plan.entries[0]).toMatchObject({
            mode: 'ephemeral',
            action: 'create',
            ownership: { owner: 'run-1', teardown: 'on-run-destroy' },
        })
    })

    it('external: links without creating or owning anything', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api',
                        mode: 'external',
                        externalUrl: 'https://api.example.com',
                        envVar: 'API_URL',
                    },
                ],
            }),
            targets: [api],
        })

        expect(plan.entries[0]).toMatchObject({
            mode: 'external',
            action: 'link',
            ownership: { owner: null, teardown: 'never' },
            resourceKey: null,
        })
        expect(plan.links).toEqual([
            { envVar: 'API_URL', from: 'api', field: 'url' },
        ])
    })
})

describe('resolveDependencyPlan — database strategy (FEAT-009 / IDEA-047)', () => {
    it('reuses the staging database while the api is created per preview', () => {
        const plan = planOf({
            preview: template({
                backendResolution: { mode: 'isolated' },
                linkedServices: [
                    { serviceId: 'api', mode: 'isolated' },
                    {
                        serviceId: 'api-db',
                        mode: 'staging',
                        database: { mode: 'staging' },
                    },
                ],
            }),
            targets: [api, postgres],
        })

        expect(plan.entries).toHaveLength(2)
        expect(plan.entries[0]).toMatchObject({
            dependencyId: 'api',
            action: 'create',
        })
        expect(plan.entries[1]).toMatchObject({
            dependencyId: 'api-db',
            action: 'reuse',
            seed: 'none',
            ownership: { owner: null, teardown: 'never' },
        })
        expect(plan.links.map((l) => l.envVar).sort()).toEqual([
            'API_URL',
            'DATABASE_URL',
        ])
    })

    it('creates an empty database per preview', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api-db',
                        mode: 'isolated',
                        database: { mode: 'empty' },
                    },
                ],
            }),
            targets: [postgres],
        })

        expect(plan.entries[0]).toMatchObject({
            action: 'create',
            seed: 'none',
            ownership: { owner: 'run-1', teardown: 'on-run-destroy' },
        })
    })

    it('creates a database seeded from a schema ref', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api-db',
                        mode: 'isolated',
                        database: { mode: 'seeded', seed: { kind: 'schema' } },
                    },
                ],
            }),
            targets: [postgres],
            schemas: { 'api-db': { ref: 'schema://api' } },
        })

        expect(plan.entries[0]).toMatchObject({
            action: 'create',
            seed: 'schema',
            quotaUnits: 2,
        })
    })

    it('restores the latest completed backup into the preview database', () => {
        const plan = planOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api-db',
                        mode: 'isolated',
                        database: {
                            mode: 'seeded',
                            seed: { kind: 'backup' },
                        },
                    },
                ],
            }),
            targets: [postgres],
            backups: {
                'api-db': [
                    {
                        id: 'b-1',
                        status: 'succeeded',
                        storageKey: 's3://backups/1',
                        startedAt: new Date('2026-01-01T00:00:00Z'),
                        finishedAt: new Date('2026-01-01T00:01:00Z'),
                    },
                ],
            },
        })

        expect(plan.entries[0]).toMatchObject({
            action: 'create',
            seed: 'latest-backup',
            quotaUnits: 3,
        })
    })

    it('refuses a seeded database with no schema ref', () => {
        const issues = issuesOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api-db',
                        mode: 'isolated',
                        database: { mode: 'seeded', seed: { kind: 'schema' } },
                    },
                ],
            }),
            targets: [postgres],
        })

        expect(issues.map((i) => i.code)).toContain('no_schema')
    })
})

describe('resolveDependencyPlan — links', () => {
    it('derives env var names and emits refs, never values', () => {
        const plan = planOf({
            preview: template({
                backendResolution: { mode: 'isolated' },
                linkedServices: [
                    { serviceId: 'api', mode: 'isolated' },
                    { serviceId: 'api-db', mode: 'isolated' },
                    { serviceId: 'cache', mode: 'isolated' },
                ],
            }),
            targets: [
                api,
                postgres,
                instance({
                    name: 'cache',
                    kind: 'cache',
                    environment: 'preview',
                }),
            ],
        })

        expect(plan.links).toEqual(
            expect.arrayContaining([
                { envVar: 'API_URL', from: 'api', field: 'url' },
                { envVar: 'DATABASE_URL', from: 'api-db', field: 'url' },
                { envVar: 'REDIS_URL', from: 'cache', field: 'url' },
            ])
        )
        // No link carries a value: only a source name and a field.
        for (const link of plan.links) {
            expect(Object.keys(link).sort()).toEqual([
                'envVar',
                'field',
                'from',
            ])
            expect(link.from).not.toMatch(/:\/\//)
        }
    })

    it('refuses two dependencies injecting the same env var', () => {
        const issues = issuesOf({
            preview: template({
                backendResolution: { mode: 'isolated' },
                linkedServices: [
                    { serviceId: 'api', mode: 'isolated', envVar: 'API_URL' },
                    {
                        serviceId: 'worker',
                        mode: 'isolated',
                        envVar: 'API_URL',
                    },
                ],
            }),
            targets: [
                api,
                instance({ name: 'worker', environment: 'preview' }),
            ],
        })

        expect(issues.map((i) => i.code)).toContain('duplicate_link')
    })

    it('refuses the same dependency listed twice', () => {
        const issues = issuesOf({
            preview: template({
                linkedServices: [
                    { serviceId: 'api', mode: 'isolated', envVar: 'API_URL' },
                    {
                        serviceId: 'api',
                        mode: 'isolated',
                        envVar: 'WORKER_API_URL',
                    },
                ],
            }),
            targets: [api],
        })

        expect(issues).toEqual([
            expect.objectContaining({ code: 'duplicate_dependency' }),
        ])
    })
})

describe('resolveDependencyPlan — refusals', () => {
    it('reports a missing target with a cycle-free graph', () => {
        const issues = issuesOf({
            preview: template({
                linkedServices: [{ serviceId: 'ghost', mode: 'staging' }],
            }),
            targets: [api],
        })

        expect(issues).toEqual([
            expect.objectContaining({ code: 'missing_target' }),
        ])
    })

    it('refuses a dependency cycle', () => {
        const issues = issuesOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'staging' }],
            }),
            targets: [api],
            edges: [
                { from: 'web', to: 'api' },
                { from: 'api', to: 'web' },
            ],
        })

        expect(issues).toEqual([
            expect.objectContaining({
                code: 'dependency_cycle',
                detail: expect.stringContaining('web -> api -> web'),
            }),
        ])
    })

    it('refuses production and any environment out of the allow-list', () => {
        const productionApi = instance({
            name: 'api',
            environment: 'production',
        })
        const issues = issuesOf({
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api',
                        mode: 'staging',
                        fixedEnvironment: 'production',
                    },
                ],
            }),
            targets: [productionApi],
            allowedEnvironments: ['staging'],
        })

        expect(issues.map((i) => i.code)).toContain('unsafe_cross_environment')

        const filtered = issuesOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'isolated' }],
            }),
            targets: [api],
            allowedEnvironments: ['staging'],
        })

        expect(filtered.map((i) => i.code)).toContain('environment_not_allowed')
    })

    it('refuses a cross-project dependency', () => {
        const foreign = instance({
            name: 'api',
            projectId: 'project-2',
            environment: 'staging',
        })
        const issues = issuesOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'staging' }],
            }),
            targets: [foreign],
            allowedProjectIds: ['project-1'],
        })

        expect(issues.map((i) => i.code)).toContain('cross_project')
    })

    it('refuses a runtime outside the filter', () => {
        const dockerApi = instance({
            name: 'api',
            runtime: 'docker',
            environment: 'staging',
        })
        const issues = issuesOf({
            preview: template({
                linkedServices: [{ serviceId: 'api', mode: 'staging' }],
            }),
            targets: [dockerApi],
            allowedRuntimes: ['swarm'],
        })

        expect(issues.map((i) => i.code)).toContain('runtime_not_allowed')
    })

    it('refuses plans over the created-resource or quota-unit limits', () => {
        const preview = template({
            backendResolution: { mode: 'isolated' },
            linkedServices: [
                { serviceId: 'api', mode: 'isolated' },
                { serviceId: 'worker', mode: 'isolated' },
            ],
        })
        const targets = [
            api,
            instance({ name: 'worker', environment: 'preview' }),
        ]

        expect(
            issuesOf({ preview, targets, limits: { maxCreated: 1 } }).map(
                (i) => i.code
            )
        ).toContain('quota_exceeded')

        const dbPreview = template({
            linkedServices: [
                {
                    serviceId: 'api-db',
                    mode: 'isolated',
                    database: { mode: 'seeded', seed: { kind: 'backup' } },
                },
            ],
        })
        expect(
            issuesOf({
                preview: dbPreview,
                targets: [postgres],
                backups: {
                    'api-db': [
                        {
                            id: 'b-1',
                            status: 'succeeded',
                            storageKey: 's3://backups/1',
                            startedAt: new Date('2026-01-01T00:00:00Z'),
                            finishedAt: new Date('2026-01-01T00:01:00Z'),
                        },
                    ],
                },
                limits: { maxQuotaUnits: 1 },
            }).map((i) => i.code)
        ).toContain('quota_exceeded')
    })
})

describe('resolveDependencyPlan — concurrent runs and teardown', () => {
    it('two concurrent previews never own the same resource', () => {
        const preview = template({
            linkedServices: [{ serviceId: 'api', mode: 'isolated' }],
        })
        const first = planOf({ runId: 'run-1', preview, targets: [api] })
        const second = planOf({ runId: 'run-2', preview, targets: [api] })

        expect(first.entries[0]?.resourceKey).toBe('run-1:api')
        expect(second.entries[0]?.resourceKey).toBe('run-2:api')
        expect(claimsFor(first)).not.toEqual(claimsFor(second))
        expect(first.entries[0]?.ownership.owner).not.toBe(
            second.entries[0]?.ownership.owner
        )
    })

    it('refuses reusing a resource another run owns', () => {
        const issues = issuesOf({
            runId: 'run-2',
            preview: template({
                linkedServices: [
                    {
                        serviceId: 'api',
                        mode: 'shared',
                        fixedEnvironment: 'preview',
                    },
                ],
            }),
            targets: [{ ...apiPreview, ownedBy: 'run-1' }],
        })

        expect(issues).toEqual([
            expect.objectContaining({ code: 'resource_conflict' }),
        ])
    })

    it('tears down only the resources this run created', () => {
        const plan = planOf({
            preview: template({
                backendResolution: { mode: 'isolated' },
                linkedServices: [
                    { serviceId: 'api', mode: 'staging' },
                    { serviceId: 'api-db', mode: 'isolated' },
                    {
                        serviceId: 'cache',
                        mode: 'external',
                        externalUrl: 'https://cache.example.com',
                    },
                ],
            }),
            targets: [
                api,
                postgres,
                instance({ name: 'cache', kind: 'cache' }),
            ],
        })

        expect(plan.entries.map((e) => e.action)).toEqual([
            'reuse',
            'create',
            'link',
        ])
        expect(planTeardown(plan).map((e) => e.dependencyId)).toEqual([
            'api-db',
        ])
        expect(planTeardown(plan, 'other-run')).toEqual([])
    })
})
