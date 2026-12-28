import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RuntimeWorkloadFlagsEvaluations } from '@deployer/runtime-contracts'
import type { FeatureFlagCandidate } from '@deployer/schema/global/platform/feature-flag'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'
import { WorkloadFeatureFlagStore } from '../repositories/workload-feature-flag.store'

import {
    WorkloadFlagsService,
    type EvaluateForWorkloadInput,
} from './workload-flags.service'

type ScopeKind = FeatureFlagCandidate['scopeKind']

const flag = (
    overrides: Partial<FeatureFlagCandidate> &
        Pick<FeatureFlagCandidate, 'id' | 'key' | 'scopeKind' | 'scopeRef'>
): FeatureFlagCandidate => ({
    kind: 'boolean',
    value: true,
    enabled: true,
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

const SCOPE_TARGETS: Record<
    ScopeKind,
    Pick<
        FeatureFlagCandidate,
        'scopeRef' | 'projectId' | 'environmentId' | 'serviceId'
    >
> = {
    platform: {
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
    },
    project: {
        scopeRef: 'project-1',
        projectId: 'project-1',
        environmentId: null,
        serviceId: null,
    },
    environment: {
        scopeRef: 'env-1',
        projectId: null,
        environmentId: 'env-1',
        serviceId: null,
    },
    service: {
        scopeRef: 'service-1',
        projectId: null,
        environmentId: null,
        serviceId: 'service-1',
    },
}

function scopedFlag(
    id: string,
    key: string,
    scopeKind: ScopeKind,
    overrides: Partial<FeatureFlagCandidate> = {}
): FeatureFlagCandidate {
    return flag({
        id,
        key,
        scopeKind,
        ...SCOPE_TARGETS[scopeKind],
        ...overrides,
    })
}

function harness(
    options: {
        readonly projects?: Record<string, string>
        readonly services?: readonly string[]
        readonly environments?: Record<string, string>
        readonly candidatesByOrg?: Record<
            string,
            readonly FeatureFlagCandidate[]
        >
        readonly keysByOrg?: Record<string, readonly string[]>
    } = {}
) {
    const projects = options.projects ?? {
        'project-1': 'org-1',
        'project-2': 'org-2',
    }
    const services = new Set(
        options.services ?? ['project-1:service-1', 'project-2:service-2']
    )
    const environments = options.environments ?? {
        'project-1:production': 'env-1',
        'project-2:production': 'env-2',
    }
    const candidatesByOrg = options.candidatesByOrg ?? {}
    const keysByOrg = options.keysByOrg ?? {}
    const store = {
        findProjectOrganization: vi.fn((projectId: string) =>
            Effect.succeed(projects[projectId] ?? null)
        ),
        serviceBelongsToProject: vi.fn((projectId: string, serviceId: string) =>
            Effect.succeed(services.has(`${projectId}:${serviceId}`))
        ),
        findEnvironmentId: vi.fn((projectId: string, environment: string) =>
            Effect.succeed(environments[`${projectId}:${environment}`] ?? null)
        ),
        listFlagKeys: vi.fn((organizationId: string) =>
            Effect.succeed([...(keysByOrg[organizationId] ?? [])])
        ),
        findFlagCandidates: vi.fn(
            (organizationId: string, keys?: readonly string[]) => {
                const rows = candidatesByOrg[organizationId] ?? []
                return Effect.succeed(
                    keys === undefined
                        ? [...rows]
                        : rows.filter((row) => keys.includes(row.key))
                )
            }
        ),
    }
    return { store }
}

type Harness = ReturnType<typeof harness>

function run(
    input: EvaluateForWorkloadInput,
    h: Harness
): Promise<RuntimeWorkloadFlagsEvaluations> {
    return Effect.runPromise(
        Effect.gen(function* () {
            const service = new WorkloadFlagsService.live()
            return yield* service.evaluateForWorkload(input)
        }).pipe(
            Effect.provideService(WorkloadFeatureFlagStore, h.store as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
}

async function failure(
    input: EvaluateForWorkloadInput,
    h: Harness
): Promise<unknown> {
    const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
            const service = new WorkloadFlagsService.live()
            return yield* service.evaluateForWorkload(input)
        }).pipe(
            Effect.provideService(WorkloadFeatureFlagStore, h.store as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    return Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
}

const baseInput = {
    projectId: 'project-1',
    serviceId: 'service-1',
    environment: 'production',
} as const

function fnvBucket(key: string, subject: string): number {
    const input = `${key}:${subject}`
    let hash = 0x811c9dc5
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0) % 100
}

function subjectWithBucket(wantInside: boolean): string {
    for (let index = 0; index < 10_000; index += 1) {
        const subject = `subject-${String(index)}`
        if (fnvBucket('rollout.flag', subject) < 50 === wantInside) {
            return subject
        }
    }
    throw new Error('no subject found')
}

describe('WorkloadFlagsService', () => {
    it('refuses a token with an empty project id before touching the store', async () => {
        const h = harness()
        const error = await failure({ ...baseInput, projectId: '   ' }, h)

        expect(error).toBeInstanceOf(RuntimeForbidden)
        expect(h.store.findProjectOrganization).not.toHaveBeenCalled()
    })

    it('fails NotFound for a missing project and for a service outside the project', async () => {
        const h = harness()

        const missingProject = await failure(
            { ...baseInput, projectId: 'project-missing' },
            h
        )
        expect(missingProject).toBeInstanceOf(RuntimeNotFound)
        expect(h.store.serviceBelongsToProject).not.toHaveBeenCalled()

        const wrongProject = await failure(
            { ...baseInput, serviceId: 'service-2' },
            h
        )
        expect(wrongProject).toBeInstanceOf(RuntimeNotFound)
        expect(h.store.serviceBelongsToProject).toHaveBeenCalledWith(
            'project-1',
            'service-2'
        )
        expect(h.store.findFlagCandidates).not.toHaveBeenCalled()
    })

    it('ranks service > environment > project > platform and reports the winner', async () => {
        const values: Record<ScopeKind, boolean> = {
            platform: false,
            project: true,
            environment: false,
            service: true,
        }
        const candidatesFor = (key: string, scopes: readonly ScopeKind[]) =>
            scopes.map((scopeKind) =>
                scopedFlag(`${key}-${scopeKind}`, key, scopeKind, {
                    value: values[scopeKind],
                })
            )
        const all: ScopeKind[] = [
            'platform',
            'project',
            'environment',
            'service',
        ]
        const h = harness({
            candidatesByOrg: {
                'org-1': [
                    ...candidatesFor('scope.service', all),
                    ...candidatesFor('scope.environment', [
                        'platform',
                        'project',
                        'environment',
                    ]),
                    ...candidatesFor('scope.project', ['platform', 'project']),
                    ...candidatesFor('scope.platform', ['platform']),
                ],
            },
        })

        const result = await run(
            {
                ...baseInput,
                keys: 'scope.service,scope.environment,scope.project,scope.platform',
            },
            h
        )

        expect(result.evaluations).toEqual([
            {
                key: 'scope.service',
                value: true,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'scope.service-service',
                scopeKind: 'service',
            },
            {
                key: 'scope.environment',
                value: false,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'scope.environment-environment',
                scopeKind: 'environment',
            },
            {
                key: 'scope.project',
                value: true,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'scope.project-project',
                scopeKind: 'project',
            },
            {
                key: 'scope.platform',
                value: false,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'scope.platform-platform',
                scopeKind: 'platform',
            },
        ])
        expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false)
        expect(h.store.findEnvironmentId).toHaveBeenCalledWith(
            'project-1',
            'production'
        )
    })

    it('uses the resolved environment id when the token names a matching environment', async () => {
        const h = harness({
            environments: { 'project-1:production': 'env-1' },
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('env-flag', 'env.flag', 'environment', {
                        value: false,
                    }),
                    scopedFlag('project-flag', 'env.flag', 'project', {
                        value: true,
                    }),
                ],
            },
        })

        const matched = await run({ ...baseInput, keys: 'env.flag' }, h)
        expect(matched.evaluations[0]).toMatchObject({
            source: 'flag',
            reason: 'matched',
            flagId: 'env-flag',
            scopeKind: 'environment',
            value: false,
        })

        const unmatched = await run(
            { ...baseInput, environment: 'staging', keys: 'env.flag' },
            h
        )
        expect(unmatched.evaluations[0]).toMatchObject({
            source: 'flag',
            reason: 'matched',
            flagId: 'project-flag',
            scopeKind: 'project',
            value: true,
        })
    })

    it('treats a disabled winning row as a kill switch and does not fall through', async () => {
        const h = harness({
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('disabled-service', 'kill.switch', 'service', {
                        enabled: false,
                    }),
                    scopedFlag('project-fallback', 'kill.switch', 'project', {
                        value: true,
                    }),
                ],
            },
        })

        const result = await run({ ...baseInput, keys: 'kill.switch' }, h)

        expect(result.evaluations).toEqual([
            {
                key: 'kill.switch',
                value: false,
                kind: 'boolean',
                source: 'fallback',
                reason: 'disabled',
                flagId: 'disabled-service',
                scopeKind: 'service',
            },
        ])
    })

    it('evaluates rollout inclusion, exclusion and missing subject deterministically', async () => {
        const h = harness({
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('rollout', 'rollout.flag', 'service', {
                        rolloutPercentage: 50,
                    }),
                ],
            },
        })
        const inside = subjectWithBucket(true)
        const outside = subjectWithBucket(false)

        const included = await run(
            { ...baseInput, keys: 'rollout.flag', subjectId: inside },
            h
        )
        expect(included.evaluations).toEqual([
            {
                key: 'rollout.flag',
                value: true,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'rollout',
                scopeKind: 'service',
            },
        ])

        for (const input of [
            { ...baseInput, keys: 'rollout.flag', subjectId: outside },
            { ...baseInput, keys: 'rollout.flag' },
        ]) {
            const result = await run(input, h)
            expect(result.evaluations).toEqual([
                {
                    key: 'rollout.flag',
                    value: false,
                    kind: 'boolean',
                    source: 'fallback',
                    reason: 'rollout_excluded',
                    flagId: 'rollout',
                    scopeKind: 'service',
                },
            ])
        }
    })

    it('parses, trims and dedupes requested keys and preserves requested order', async () => {
        const h = harness({
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('alpha', 'alpha', 'platform', { value: false }),
                    scopedFlag('beta', 'beta', 'platform', {
                        kind: 'string',
                        value: 'hello',
                    }),
                ],
            },
        })

        const result = await run(
            {
                ...baseInput,
                keys: ' beta, missing, alpha, beta, , ',
            },
            h
        )

        expect(result.evaluations).toEqual([
            {
                key: 'beta',
                value: 'hello',
                kind: 'string',
                source: 'flag',
                reason: 'matched',
                flagId: 'beta',
                scopeKind: 'platform',
            },
            {
                key: 'missing',
                value: false,
                kind: 'boolean',
                source: 'fallback',
                reason: 'unknown',
                flagId: null,
                scopeKind: null,
            },
            {
                key: 'alpha',
                value: false,
                kind: 'boolean',
                source: 'flag',
                reason: 'matched',
                flagId: 'alpha',
                scopeKind: 'platform',
            },
        ])
        expect(h.store.findFlagCandidates).toHaveBeenCalledWith('org-1', [
            'beta',
            'missing',
            'alpha',
        ])
    })

    it('lists all organization flag keys sorted when keys are absent', async () => {
        const h = harness({
            keysByOrg: { 'org-1': ['zeta', 'alpha', 'beta'] },
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('alpha', 'alpha', 'platform', { value: false }),
                    scopedFlag('beta', 'beta', 'platform', { value: true }),
                ],
            },
        })

        const result = await run(baseInput, h)

        expect(result.evaluations.map((entry) => entry.key)).toEqual([
            'alpha',
            'beta',
            'zeta',
        ])
        expect(result.evaluations[2]).toMatchObject({
            key: 'zeta',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })
        expect(h.store.findFlagCandidates).toHaveBeenCalledWith(
            'org-1',
            undefined
        )
    })

    it('returns no evaluations when the keys parameter contains only separators and blanks', async () => {
        const h = harness()

        const result = await run({ ...baseInput, keys: ' , , ' }, h)

        expect(result.evaluations).toEqual([])
        expect(h.store.findFlagCandidates).not.toHaveBeenCalled()
    })

    it('isolates candidates by the organization resolved from the project', async () => {
        const h = harness({
            services: ['project-1:service-1', 'project-2:service-2'],
            candidatesByOrg: {
                'org-1': [
                    scopedFlag('org-1-flag', 'shared', 'platform', {
                        kind: 'string',
                        value: 'org-one',
                    }),
                ],
                'org-2': [
                    scopedFlag('org-2-flag', 'shared', 'platform', {
                        kind: 'string',
                        value: 'org-two',
                    }),
                ],
            },
        })

        const first = await run(
            { projectId: 'project-1', serviceId: 'service-1', keys: 'shared' },
            h
        )
        const second = await run(
            { projectId: 'project-2', serviceId: 'service-2', keys: 'shared' },
            h
        )

        expect(first.evaluations[0]?.value).toBe('org-one')
        expect(first.evaluations[0]?.flagId).toBe('org-1-flag')
        expect(second.evaluations[0]?.value).toBe('org-two')
        expect(second.evaluations[0]?.flagId).toBe('org-2-flag')
        expect(h.store.findFlagCandidates).toHaveBeenNthCalledWith(1, 'org-1', [
            'shared',
        ])
        expect(h.store.findFlagCandidates).toHaveBeenNthCalledWith(2, 'org-2', [
            'shared',
        ])
    })

    it('uses only the read methods and leaves candidate rows untouched', async () => {
        const rows = Object.freeze([
            Object.freeze(
                scopedFlag('frozen-flag', 'frozen.key', 'platform', {
                    value: true,
                })
            ),
        ])
        const h = harness({ candidatesByOrg: { 'org-1': rows } })

        const result = await run({ ...baseInput, keys: 'frozen.key' }, h)

        expect(result.evaluations[0]).toMatchObject({
            key: 'frozen.key',
            source: 'flag',
            reason: 'matched',
            value: true,
        })
        expect(Object.keys(h.store).sort()).toEqual([
            'findEnvironmentId',
            'findFlagCandidates',
            'findProjectOrganization',
            'listFlagKeys',
            'serviceBelongsToProject',
        ])
        expect(h.store.findProjectOrganization).toHaveBeenCalledTimes(1)
        expect(h.store.serviceBelongsToProject).toHaveBeenCalledTimes(1)
        expect(h.store.findFlagCandidates).toHaveBeenCalledTimes(1)
        expect(h.store.listFlagKeys).not.toHaveBeenCalled()
    })
})
