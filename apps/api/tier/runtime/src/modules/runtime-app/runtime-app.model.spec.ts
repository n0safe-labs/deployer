import { describe, expect, it } from 'vitest'

import {
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    evaluateFeatureFlag,
    type FeatureFlagCandidate,
} from '@deployer/schema/global/platform/feature-flag'

import {
    RuntimeAppInvalidSubjectError,
    RuntimeAppNotFoundError,
    buildConfigSnapshot,
    buildDeploymentMetadata,
    buildFlagsSnapshot,
    canonicalJson,
    deepRedact,
    diffConfigKeys,
    diffFlagKeys,
    effectivePolicy,
    evaluateFlags,
    initialConfigChangedKeys,
    isSecretLikeKey,
    normalizeFlagSubject,
    runtimeInjectedEnv,
    toFeatureFlagCandidate,
    type RuntimeCapabilityPolicyRowInput,
    type RuntimeFlagRowInput,
} from './runtime-app.model'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['identity', 'config.read', 'flags.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

const deployment = {
    id: claims.deploymentId,
    organizationId: claims.organizationId,
    serviceId: claims.serviceId,
    environment: claims.environment,
    environmentId: claims.environmentId,
    releaseManifest: null,
    containerImage: 'ghcr.io/acme/app:v1',
    deployStartedAt: new Date('2026-01-02T03:04:05.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
}

const service = {
    id: claims.serviceId,
    organizationId: claims.organizationId,
    projectId: claims.projectId,
    replicas: 2,
}

function manifest(overrides: Record<string, unknown> = {}) {
    return {
        planHash: 'plan_hash_1',
        createdAt: '2026-01-01T00:00:00.000Z',
        effectiveConfig: {
            logLevel: 'info',
            nested: { enabled: true },
        },
        environmentVariables: {},
        ...overrides,
    }
}

function flagRow(
    overrides: Partial<Record<string, unknown>> = {}
): RuntimeFlagRowInput {
    return {
        id: 'flag_1',
        organizationId: claims.organizationId,
        key: 'checkout.new',
        name: 'Checkout new',
        description: '',
        kind: 'boolean',
        value: true,
        enabled: true,
        scopeKind: 'platform',
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
        priority: 0,
        rolloutPercentage: 100,
        rowVersion: 1,
        createdBy: 'user_actor',
        updatedBy: 'user_actor',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    } as unknown as RuntimeFlagRowInput
}

function policyRow(
    overrides: Partial<Record<string, unknown>> = {}
): RuntimeCapabilityPolicyRowInput {
    return {
        id: 'policy_1',
        organizationId: claims.organizationId,
        scopeKind: 'organization',
        scopeRef: claims.organizationId,
        projectId: null,
        deploymentId: null,
        allowedFeatures: ['identity', 'config'],
        deniedProcedures: ['logs.query'],
        allowedScopes: ['identity', 'config.read'],
        revision: 2,
        updatedBy: 'user_actor',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    } as unknown as RuntimeCapabilityPolicyRowInput
}

describe('secret detection and deepRedact', () => {
    it('matches the shared credential-shaped key vocabulary', () => {
        for (const key of [
            'DATABASE_PASSWORD',
            'apiKey',
            'api_key',
            'private-key',
            'GITHUB_TOKEN',
            'mySecret',
            'webhookUrl',
            'Authorization',
            'redacted',
            'sealed',
        ]) {
            expect(isSecretLikeKey(key), key).toBe(true)
        }
        for (const key of ['logLevel', 'port', 'publicUrl', 'replicas']) {
            expect(isSecretLikeKey(key), key).toBe(false)
        }
    })

    it('omits secret keys and records dotted paths with prefix support', () => {
        const result = deepRedact(
            {
                logLevel: 'info',
                databasePassword: 'super-secret-value',
                nested: { apiKey: 'api-secret-value', enabled: true },
                environmentVariables: {
                    DATABASE_URL: 'postgres://secret',
                },
                list: [{ token: 'list-secret', ok: 1 }],
            },
            'settings'
        )
        expect(result.value).toEqual({
            logLevel: 'info',
            nested: { enabled: true },
            list: [{ ok: 1 }],
        })
        expect(result.redactedKeys).toEqual([
            'settings.databasePassword',
            'settings.environmentVariables.DATABASE_URL',
            'settings.list[0].token',
            'settings.nested.apiKey',
        ])
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('super-secret-value')
        expect(serialized).not.toContain('api-secret-value')
        expect(serialized).not.toContain('postgres://secret')
        expect(serialized).not.toContain('list-secret')
    })
})

describe('buildConfigSnapshot', () => {
    it('builds a deterministic sanitized snapshot from manifest and env rows', () => {
        const snapshot = buildConfigSnapshot({
            manifest: manifest({
                effectiveConfig: {
                    logLevel: 'info',
                    databasePassword: 'db-password-secret',
                    nested: { apiKey: 'api-key-secret', enabled: true },
                },
                environmentVariables: {
                    DATABASE_URL: { ref: 'secret_ref', hash: 'abc' },
                    PUBLIC_URL: { ref: 'plain', hash: 'def' },
                    UNRESOLVED_KEY: { ref: 'missing', hash: 'ghi' },
                },
            }),
            deployment,
            environmentValues: [
                {
                    key: 'PUBLIC_URL',
                    value: 'https://example.test',
                    serviceId: null,
                },
                {
                    key: 'LOG_LEVEL',
                    value: 'debug',
                    serviceId: null,
                },
                {
                    key: 'LOG_LEVEL',
                    value: 'info',
                    serviceId: claims.serviceId,
                },
                {
                    key: 'API_TOKEN',
                    value: 'env-secret-value',
                    serviceId: null,
                },
            ],
            injectedEnv: runtimeInjectedEnv(claims),
        })

        expect(snapshot.revision).toBe('plan_hash_1')
        expect(snapshot.etag).toBe('"plan_hash_1"')
        expect(snapshot.updatedAt).toBe('2026-01-01T00:00:00.000Z')
        expect(snapshot.env).toEqual({
            DEPLOYER_ENVIRONMENT: 'production',
            DEPLOYER_PLATFORM: 'deployer',
            DEPLOYER_PROJECT_ID: 'prj_1',
            DEPLOYER_RUNTIME_PROTOCOL: '1',
            DEPLOYER_SERVICE_ID: 'svc_1',
            LOG_LEVEL: 'info',
            PUBLIC_URL: 'https://example.test',
        })
        expect(snapshot.settings).toEqual({
            logLevel: 'info',
            nested: { enabled: true },
        })
        expect(snapshot.redactedKeys).toEqual([
            'API_TOKEN',
            'DATABASE_URL',
            'UNRESOLVED_KEY',
            'databasePassword',
            'nested.apiKey',
        ])
        const serialized = JSON.stringify(snapshot)
        for (const secret of [
            'db-password-secret',
            'api-key-secret',
            'env-secret-value',
        ]) {
            expect(serialized).not.toContain(secret)
        }
    })

    it('falls back to a canonical manifest hash when planHash is absent', () => {
        const left = buildConfigSnapshot({
            manifest: manifest({ planHash: ' ', a: 1, b: 2 }),
            deployment,
        })
        const right = buildConfigSnapshot({
            manifest: {
                b: 2,
                a: 1,
                planHash: ' ',
                createdAt: '2026-01-01T00:00:00.000Z',
                effectiveConfig: {
                    logLevel: 'info',
                    nested: { enabled: true },
                },
                environmentVariables: {},
            },
            deployment,
        })
        expect(left.revision).toBe(right.revision)
        expect(left.revision).toMatch(/^[0-9a-f]{64}$/)
        expect(left.etag).toBe(`"${left.revision}"`)
    })

    it('uses deploy/created timestamps when manifest createdAt is invalid', () => {
        const fromDeploy = buildConfigSnapshot({
            manifest: manifest({ createdAt: 'not-a-date' }),
            deployment,
        })
        expect(fromDeploy.updatedAt).toBe('2026-01-02T03:04:05.000Z')
        const fromCreated = buildConfigSnapshot({
            manifest: manifest({ createdAt: undefined }),
            deployment: { ...deployment, deployStartedAt: null },
        })
        expect(fromCreated.updatedAt).toBe('2026-01-01T00:00:00.000Z')
    })

    it('throws a typed 404 when the release manifest is missing', () => {
        for (const missing of [null, undefined, 'nope']) {
            try {
                buildConfigSnapshot({
                    manifest: missing,
                    deployment,
                })
                throw new Error('expected throw')
            } catch (error) {
                expect(error).toBeInstanceOf(RuntimeAppNotFoundError)
                expect((error as RuntimeAppNotFoundError).reason).toBe(
                    'release_manifest_missing'
                )
            }
        }
    })

    it('keeps the service env layer above the environment layer', () => {
        const snapshot = buildConfigSnapshot({
            manifest: manifest(),
            deployment,
            environmentValues: [
                { key: 'SAME', value: 'service', serviceId: 'svc_1' },
                { key: 'SAME', value: 'environment', serviceId: null },
            ],
        })
        expect(snapshot.env.SAME).toBe('service')
    })
})

describe('buildDeploymentMetadata', () => {
    it('maps owner-verified deployment metadata from manifest and service', () => {
        const meta = buildDeploymentMetadata({
            claims,
            deployment,
            service: { ...service, replicas: 9 },
            manifest: manifest({
                planHash: 'release-7',
                plan: { runtimeRunnerOptions: { replicas: 3 } },
            }),
        })
        expect(meta).toEqual({
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: 'production',
            deploymentId: claims.deploymentId,
            serviceId: claims.serviceId,
            node: 'node_a',
            release: 'release-7',
            image: 'ghcr.io/acme/app:v1',
            replicas: 3,
            startedAt: '2026-01-02T03:04:05.000Z',
        })
    })

    it('falls back to service replicas, then null, and handles absent manifest', () => {
        const withServiceReplicas = buildDeploymentMetadata({
            claims,
            deployment: {
                ...deployment,
                containerImage: null,
                deployStartedAt: null,
            },
            service,
            manifest: null,
        })
        expect(withServiceReplicas).toMatchObject({
            release: null,
            image: null,
            replicas: 2,
            startedAt: null,
        })
        const none = buildDeploymentMetadata({
            claims,
            deployment: { ...deployment, deployStartedAt: null },
            service: { ...service, replicas: undefined },
            manifest: manifest({ plan: {} }),
        })
        expect(none.replicas).toBeNull()
    })

    it('refuses foreign deployment/service identity with typed 404', () => {
        const foreignCases = [
            { deployment: { ...deployment, organizationId: 'other_org' } },
            { deployment: { ...deployment, serviceId: 'other_svc' } },
            {
                deployment: {
                    ...deployment,
                    environmentId: '00000000-0000-4000-8000-000000000099',
                },
            },
            { service: { ...service, projectId: 'other_prj' } },
            {
                service: {
                    ...service,
                    organizationId: 'other_org',
                },
            },
        ]
        for (const foreign of foreignCases) {
            try {
                buildDeploymentMetadata({
                    claims,
                    deployment: foreign.deployment ?? deployment,
                    service: foreign.service ?? service,
                    manifest: null,
                })
                throw new Error('expected throw')
            } catch (error) {
                expect(error).toBeInstanceOf(RuntimeAppNotFoundError)
                expect((error as RuntimeAppNotFoundError).reason).toBe(
                    'deployment_foreign'
                )
            }
        }
    })
})

describe('flags snapshot and evaluation', () => {
    it('normalizes, sorts, filters foreign rows and strips actor metadata', () => {
        const rows = [
            flagRow({
                id: 'flag_service',
                scopeKind: 'service',
                scopeRef: claims.serviceId,
                serviceId: claims.serviceId,
                priority: 5,
            }),
            flagRow({
                id: 'flag_platform',
                key: 'alpha.flag',
                priority: 1,
            }),
            flagRow({
                id: 'flag_foreign_org',
                key: 'foreign.org',
                organizationId: 'other_org',
            }),
            flagRow({
                id: 'flag_foreign_project',
                key: 'foreign.project',
                scopeKind: 'project',
                scopeRef: 'other_prj',
                projectId: 'other_prj',
            }),
        ]
        const snapshot = buildFlagsSnapshot({
            claims,
            rows,
            subjectId: '  subject-1  ',
            now: new Date('2026-01-01T00:00:00.000Z'),
        })
        expect(snapshot.generatedAt).toBe('2026-01-01T00:00:00.000Z')
        expect(snapshot.subjectId).toBe('subject-1')
        expect(snapshot.flags.map((flag) => flag.key)).toEqual([
            'alpha.flag',
            'checkout.new',
        ])
        expect(snapshot.version).toMatch(/^[0-9a-f]{64}$/)
        expect(snapshot.etag).toBe(snapshot.version)
        const serialized = JSON.stringify(snapshot)
        expect(serialized).not.toContain('createdBy')
        expect(serialized).not.toContain('updatedBy')
        expect(serialized).not.toContain('user_actor')

        const reversed = buildFlagsSnapshot({
            claims,
            rows: [...rows].reverse(),
            subjectId: 'subject-1',
            now: new Date('2026-02-01T00:00:00.000Z'),
        })
        expect(reversed.flags).toEqual(snapshot.flags)
        expect(reversed.version).toBe(snapshot.version)
    })

    it('evaluates unknown flags with explicit fallback and reason unknown', () => {
        const result = evaluateFlags({
            claims,
            rows: [],
            input: { key: 'checkout.new', fallback: false },
        })
        expect(result).toEqual({
            key: 'checkout.new',
            value: false,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })
    })

    it('ranks service > environment > project > platform and uses priority', () => {
        const rows = [
            flagRow({ id: 'platform', scopeKind: 'platform', value: false }),
            flagRow({
                id: 'project_low',
                scopeKind: 'project',
                scopeRef: claims.projectId,
                projectId: claims.projectId,
                value: true,
                priority: 1,
            }),
            flagRow({
                id: 'project_high',
                scopeKind: 'project',
                scopeRef: claims.projectId,
                projectId: claims.projectId,
                value: false,
                priority: 10,
            }),
            flagRow({
                id: 'environment',
                scopeKind: 'environment',
                scopeRef: claims.environmentId,
                environmentId: claims.environmentId,
                value: true,
            }),
            flagRow({
                id: 'service',
                scopeKind: 'service',
                scopeRef: claims.serviceId,
                serviceId: claims.serviceId,
                value: true,
            }),
        ]
        const result = evaluateFlags({
            claims,
            rows,
            input: { key: 'checkout.new', fallback: false },
        })
        expect(result).toMatchObject({
            value: true,
            source: 'flag',
            reason: 'matched',
            flagId: 'service',
            scopeKind: 'service',
        })

        const projectOnly = evaluateFlags({
            claims,
            rows: rows.slice(0, 3),
            input: { key: 'checkout.new', fallback: false },
        })
        expect(projectOnly.flagId).toBe('project_high')
        expect(projectOnly.value).toBe(false)
    })

    it('matches the pure evaluator for kill switch, kind mismatch and rollout', () => {
        const caseRows = [
            [
                flagRow({
                    id: 'disabled',
                    scopeKind: 'service',
                    scopeRef: claims.serviceId,
                    serviceId: claims.serviceId,
                    enabled: false,
                    value: true,
                }),
            ],
            [
                flagRow({
                    id: 'mismatch',
                    scopeKind: 'project',
                    scopeRef: claims.projectId,
                    projectId: claims.projectId,
                    kind: 'string',
                    value: 'on',
                }),
            ],
            [
                flagRow({
                    id: 'rollout_zero',
                    rolloutPercentage: 0,
                }),
            ],
            [
                flagRow({
                    id: 'rollout_half',
                    rolloutPercentage: 50,
                }),
            ],
            [flagRow({ id: 'full', rolloutPercentage: 100 })],
        ]
        for (const rows of caseRows) {
            for (const subjectId of [undefined, 'subject-1', 'subject-2']) {
                const modelResult = evaluateFlags({
                    claims,
                    rows,
                    input: {
                        key: 'checkout.new',
                        fallback: false,
                        ...(subjectId === undefined ? {} : { subjectId }),
                    },
                })
                const direct = evaluateFeatureFlag(
                    rows.map((row) => toFeatureFlagCandidate(row)),
                    {
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        serviceId: claims.serviceId,
                        ...(subjectId === undefined ? {} : { subjectId }),
                    },
                    false,
                    'checkout.new'
                )
                expect(modelResult).toEqual(direct)
            }
        }

        const killSwitch = evaluateFlags({
            claims,
            rows: caseRows[0] ?? [],
            input: { key: 'checkout.new', fallback: false },
        })
        expect(killSwitch).toMatchObject({
            source: 'fallback',
            reason: 'disabled',
            flagId: 'disabled',
            scopeKind: 'service',
            value: false,
        })

        const kindMismatch = evaluateFlags({
            claims,
            rows: caseRows[1] ?? [],
            input: { key: 'checkout.new', fallback: false },
        })
        expect(kindMismatch).toMatchObject({
            source: 'fallback',
            reason: 'kind_mismatch',
            flagId: 'mismatch',
            scopeKind: 'project',
        })

        const anonymousRollout = evaluateFlags({
            claims,
            rows: caseRows[3] ?? [],
            input: { key: 'checkout.new', fallback: false },
        })
        expect(anonymousRollout.reason).toBe('rollout_excluded')
    })

    it('uses header subject only when body subject is absent', () => {
        const rows = [
            flagRow({
                id: 'rollout',
                rolloutPercentage: 50,
            }),
        ]
        const fromHeader = evaluateFlags({
            claims,
            rows,
            input: { key: 'checkout.new', fallback: false },
            headerSubject: 'header-subject',
        })
        const fromBody = evaluateFlags({
            claims,
            rows,
            input: {
                key: 'checkout.new',
                fallback: false,
                subjectId: 'body-subject',
            },
            headerSubject: 'header-subject',
        })
        const directHeader = evaluateFeatureFlag(
            rows.map((row) => toFeatureFlagCandidate(row)),
            {
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                serviceId: claims.serviceId,
                subjectId: 'header-subject',
            },
            false,
            'checkout.new'
        )
        const directBody = evaluateFeatureFlag(
            rows.map((row) => toFeatureFlagCandidate(row)),
            {
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                serviceId: claims.serviceId,
                subjectId: 'body-subject',
            },
            false,
            'checkout.new'
        )
        expect(fromHeader).toEqual(directHeader)
        expect(fromBody).toEqual(directBody)
    })
})

describe('normalizeFlagSubject', () => {
    it('trims, treats empty as no subject and rejects bad values', () => {
        expect(normalizeFlagSubject('  subject-1  ')).toBe('subject-1')
        expect(normalizeFlagSubject('   ')).toBeNull()
        expect(normalizeFlagSubject(null)).toBeNull()
        expect(normalizeFlagSubject(undefined)).toBeNull()
        expect(normalizeFlagSubject('a b')).toBe('a b')
        expect(() => normalizeFlagSubject('x'.repeat(201))).toThrow(
            RuntimeAppInvalidSubjectError
        )
        expect(() => normalizeFlagSubject('bad\nsubject')).toThrow(
            RuntimeAppInvalidSubjectError
        )
        expect(() => normalizeFlagSubject('bad\u0000subject')).toThrow(
            RuntimeAppInvalidSubjectError
        )
    })
})

describe('effectivePolicy', () => {
    it('returns the default policy when no own row exists', () => {
        expect(effectivePolicy({ claims, rows: [] })).toEqual({
            organizationId: claims.organizationId,
            scopeKind: 'organization',
            scopeRef: claims.organizationId,
            allowedFeatures: [...RUNTIME_SERVED_FEATURES],
            deniedProcedures: [],
            allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
            revision: 1,
        })
    })

    it('prefers deployment > project > organization and ignores foreign rows', () => {
        const org = policyRow({ id: 'org', revision: 4 })
        const project = policyRow({
            id: 'project',
            scopeKind: 'project',
            scopeRef: claims.projectId,
            projectId: claims.projectId,
            allowedFeatures: ['identity', 'flags'],
            deniedProcedures: [],
            allowedScopes: ['identity', 'flags.read'],
            revision: 3,
        })
        const deploymentPolicy = policyRow({
            id: 'deployment',
            scopeKind: 'deployment',
            scopeRef: claims.deploymentId,
            deploymentId: claims.deploymentId,
            allowedFeatures: ['identity', 'config', 'flags', 'bogus'],
            deniedProcedures: ['logs.stream', 42],
            allowedScopes: ['config.read', 'nope'],
            revision: 0,
        })
        const foreign = policyRow({
            id: 'foreign_deployment',
            organizationId: 'other_org',
            scopeKind: 'deployment',
            scopeRef: claims.deploymentId,
            deploymentId: claims.deploymentId,
            allowedFeatures: [],
            allowedScopes: [],
            revision: 99,
        })

        expect(
            effectivePolicy({
                claims,
                rows: [foreign, org, project],
            })
        ).toMatchObject({
            scopeKind: 'project',
            scopeRef: claims.projectId,
            allowedFeatures: ['identity', 'flags'],
            allowedScopes: ['identity', 'flags.read'],
            revision: 3,
        })

        const result = effectivePolicy({
            claims,
            rows: [foreign, org, project, deploymentPolicy],
        })
        expect(result).toMatchObject({
            scopeKind: 'deployment',
            scopeRef: claims.deploymentId,
            allowedFeatures: ['identity', 'config', 'flags'],
            deniedProcedures: ['logs.stream'],
            allowedScopes: ['config.read'],
            revision: 1,
        })

        expect(
            effectivePolicy({
                claims,
                rows: [
                    policyRow({
                        id: 'foreign_org',
                        organizationId: 'other_org',
                        scopeRef: claims.organizationId,
                    }),
                ],
            })
        ).toMatchObject({ revision: 1, scopeKind: 'organization' })
    })
})

describe('config and flag diffs', () => {
    it('computes sorted changed config keys including nested setting paths and redactions', () => {
        const previous = {
            env: { KEEP: '1', CHANGE: 'a', REMOVE: 'x' },
            settings: {
                logLevel: 'info',
                nested: { a: 1, b: 2 },
                array: [1, 2],
            },
            redactedKeys: ['OLD_SECRET', 'KEEP_SECRET'],
        }
        const next = {
            env: { KEEP: '1', CHANGE: 'b', ADD: 'y' },
            settings: {
                logLevel: 'debug',
                nested: { a: 1, b: 3 },
                array: [1, 3],
            },
            redactedKeys: ['NEW_SECRET', 'KEEP_SECRET'],
        }
        expect(diffConfigKeys(previous, next)).toEqual([
            'ADD',
            'CHANGE',
            'NEW_SECRET',
            'OLD_SECRET',
            'REMOVE',
            'array',
            'logLevel',
            'nested.b',
        ])
        expect(
            initialConfigChangedKeys({
                env: { DEPLOYER_ENV: 'test' },
                settings: { logLevel: 'info', nested: { enabled: true } },
            })
        ).toEqual(['DEPLOYER_ENV', 'logLevel', 'nested.enabled'])
    })

    it('diffs flag keys by full entry change, addition and removal', () => {
        const previous = {
            flags: [
                {
                    id: 'a',
                    key: 'same.key',
                    value: true,
                },
                {
                    id: 'b',
                    key: 'changed.key',
                    value: true,
                },
                {
                    id: 'c',
                    key: 'removed.key',
                    value: true,
                },
            ],
        } as never
        const next = {
            flags: [
                {
                    id: 'a',
                    key: 'same.key',
                    value: true,
                },
                {
                    id: 'b',
                    key: 'changed.key',
                    value: false,
                },
                {
                    id: 'd',
                    key: 'added.key',
                    value: true,
                },
            ],
        } as never
        expect(diffFlagKeys(previous, next)).toEqual([
            'added.key',
            'changed.key',
            'removed.key',
        ])
    })

    it('canonicalJson is stable across key order', () => {
        expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
            canonicalJson({ a: { c: 3, d: 2 }, b: 1 })
        )
    })
})
