import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    platformSecretSealedReference,
    runtimeSidecarCreateInputSchema,
    runtimeSidecarSpecSchema,
    runtimeSidecarStartBodySchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppStepUpProofInsert,
    RuntimeAppStepUpProofRow,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
import type {
    RuntimeAppSecretGrantRow,
    RuntimeAppSecretLeaseInsert,
    RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppG03PreconditionError } from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { DEFAULT_G04_CONFIG } from './runtime-app.g04.rules'
import { G04_TEST_IMAGE, makeFakeEngine } from './runtime-app.g04.test-helpers'
import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimePlatformSecretBindingRecord,
    type RuntimePlatformSecretRecord,
    type RuntimePlatformSecretVersionRecord,
} from './runtime-app.platform-secret-bindings.repository'
import { bindingMatchesClaims } from './runtime-app.platform-secret-bindings.rules'
import {
    RuntimeAppPlatformSecretBindingsService,
    type RuntimeAppPlatformSecretBindingsServiceShape,
} from './runtime-app.platform-secret-bindings.service'
import {
    RuntimeAppSidecarEnvResolver,
    type RuntimeAppSidecarEnvResolverShape,
} from './runtime-app.sidecars.env'
import {
    RuntimeAppSidecarsRepository,
    type RuntimeAppSidecarsRepositoryShape,
} from './runtime-app.sidecars.repository'
import { RuntimeAppSidecarsService } from './runtime-app.sidecars.service'
import {
    RuntimeAppStepUpService,
    type RuntimeAppStepUpServiceShape,
} from './runtime-app.step-up.service'

import type { RuntimeAppSidecarAuditEvent } from './runtime-app.sidecars.repository'
import type {
    RuntimeAppSidecarPatch,
    RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const SECRET_KEY = 'DATABASE_URL'
const SECRET_VALUE = 'top-secret-database-url-value'
const SIGNING_KEY = 'test-step-up-signing-key'
const ORG = '00000000-0000-4000-8000-000000000001'
const OTHER_ORG = '00000000-0000-4000-8000-000000000099'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const ENV = '00000000-0000-4000-8000-000000000003'
const SVC = '00000000-0000-4000-8000-000000000004'
const OTHER_SVC = '00000000-0000-4000-8000-000000000005'
const DEPLOYMENT = 'dep-1'
const WORKLOAD = 'wl_1'
const OTHER_WORKLOAD = 'wl_2'
const BINDING_ID = '00000000-0000-4000-8000-000000000010'
const OTHER_BINDING_ID = '00000000-0000-4000-8000-000000000011'
const GRANT_ID = '00000000-0000-4000-8000-000000000020'
const SECRET_ID = '00000000-0000-4000-8000-000000000030'
const VERSION_ID = '00000000-0000-4000-8000-000000000040'
const BINDING_REF = `platform-secret:${SECRET_KEY}`

function claims(
    overrides: Partial<WorkloadAssertionClaims> = {}
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: WORKLOAD,
        serviceId: SVC,
        deploymentId: DEPLOYMENT,
        node: 'node_a',
        projectId: PROJECT,
        organizationId: ORG,
        environment: 'production',
        environmentId: ENV,
        scopes: [
            'sidecars.read',
            'sidecars.manage',
            'secrets.metadata',
            'secrets.read',
            'secrets.write',
        ],
        act: 'node-agent',
        jti: 'jti_1',
        requestId: 'req_1',
        traceparent: null,
        iat: 0,
        exp: 4_102_444_800,
        ...overrides,
    }
}

const baseGrant: RuntimeAppSecretGrantRow = {
    id: GRANT_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    serviceId: null,
    secretRef: BINDING_REF,
    allowRead: true,
    allowRotate: true,
    allowWrite: false,
    stepUpRequired: true,
    deploymentId: null,
    pathPrefix: null,
    expiresAt: null,
    revokedAt: null,
    rotationIntervalSeconds: null,
    revision: 1,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
}

const baseSecret: RuntimePlatformSecretRecord = {
    id: SECRET_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    key: SECRET_KEY,
    kind: 'secret',
    currentVersion: 1,
}

const baseVersion: RuntimePlatformSecretVersionRecord = {
    id: VERSION_ID,
    secretId: SECRET_ID,
    version: 1,
    kind: 'secret',
    value: SECRET_VALUE,
    status: 'active',
    retiredAt: null,
}

function bindingFixture(
    overrides: Partial<RuntimePlatformSecretBindingRecord> = {}
): RuntimePlatformSecretBindingRecord {
    const versionMode = overrides.versionMode ?? 'pinned'
    const pinnedVersion =
        overrides.pinnedVersion === undefined
            ? versionMode === 'pinned'
                ? 1
                : null
            : overrides.pinnedVersion
    const platformSecretId = overrides.platformSecretId ?? SECRET_ID
    const platformSecretKey = overrides.platformSecretKey ?? SECRET_KEY
    return {
        id: BINDING_ID,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV,
        environment: 'production',
        serviceId: SVC,
        deploymentId: null,
        workloadId: WORKLOAD,
        grantId: GRANT_ID,
        platformSecretId,
        platformSecretKey,
        versionMode,
        pinnedVersion,
        status: 'active',
        expiresAt: null,
        rotatedAt: null,
        revision: 1,
        createdBy: 'admin',
        revokedBy: null,
        revokedAt: null,
        metadata: {},
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
        sealedReference: platformSecretSealedReference({
            platformSecretId,
            platformSecretKey,
            versionMode,
            pinnedVersion,
        }),
    }
}

type World = {
    readonly repository: RuntimeAppPlatformSecretBindingsRepositoryShape
    readonly bindingsService: RuntimeAppPlatformSecretBindingsServiceShape
    readonly stepUp: RuntimeAppStepUpServiceShape
    readonly platformSecret: PlatformSecretShape
    readonly resolver: RuntimeAppSidecarEnvResolverShape
    readonly leases: RuntimeAppSecretLeaseInsert[]
    readonly audits: RuntimeAppAuditEventInsert[]
    readonly proofs: Map<string, RuntimeAppStepUpProofRow>
}

function makeWorld(
    seed: {
        readonly bindings?: readonly RuntimePlatformSecretBindingRecord[]
        readonly grants?: readonly RuntimeAppSecretGrantRow[]
        readonly secrets?: readonly RuntimePlatformSecretRecord[]
        readonly versions?: readonly RuntimePlatformSecretVersionRecord[]
    } = {}
): World {
    const bindings = [...(seed.bindings ?? [bindingFixture()])]
    const grants = [...(seed.grants ?? [baseGrant])]
    const secrets = [...(seed.secrets ?? [baseSecret])]
    const versions = [...(seed.versions ?? [baseVersion])]
    const leases: RuntimeAppSecretLeaseInsert[] = []
    const audits: RuntimeAppAuditEventInsert[] = []
    const proofs = new Map<string, RuntimeAppStepUpProofRow>()

    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        listBindings: (scopeClaims) =>
            Promise.resolve(
                bindings.filter((row) =>
                    bindingMatchesClaims(row, scopeClaims)
                )
            ),
        findBindingById: (scopeClaims, id) =>
            Promise.resolve(
                bindings.find(
                    (row) =>
                        row.id === id && bindingMatchesClaims(row, scopeClaims)
                ) ?? null
            ),
        findBindingByKey: (scopeClaims, key) =>
            Promise.resolve(
                bindings.find(
                    (row) =>
                        row.platformSecretKey === key &&
                        bindingMatchesClaims(row, scopeClaims)
                ) ?? null
            ),
        findGrantById: (grantId, organizationId) =>
            Promise.resolve(
                grants.find(
                    (grant) =>
                        grant.id === grantId &&
                        grant.organizationId === organizationId
                ) ?? null
            ),
        findPlatformSecretById: (id, organizationId) =>
            Promise.resolve(
                secrets.find(
                    (secret) =>
                        secret.id === id &&
                        secret.organizationId === organizationId
                ) ?? null
            ),
        findPlatformSecretVersion: (secretId, version) =>
            Promise.resolve(
                versions.find(
                    (row) =>
                        row.secretId === secretId && row.version === version
                ) ?? null
            ),
        insertLease: (input) => {
            leases.push(input)
            const row: RuntimeAppSecretLeaseRow = {
                id: input.id ?? '00000000-0000-4000-8000-0000000000aa',
                organizationId: input.organizationId,
                projectId: input.projectId ?? null,
                environmentId: input.environmentId ?? null,
                environment: input.environment ?? null,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                secretRef: input.secretRef,
                secretKind: input.secretKind,
                secretVersion: input.secretVersion ?? null,
                bindingId: input.bindingId ?? null,
                action: input.action,
                status: input.status ?? 'active',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                revokedAt: input.revokedAt ?? null,
                usedAt: input.usedAt ?? null,
                reason: input.reason ?? null,
                metadata: input.metadata ?? null,
                createdAt: input.createdAt ?? NOW,
            }
            return Promise.resolve(row)
        },
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        insertStepUpProof: (input: RuntimeAppStepUpProofInsert) => {
            const row: RuntimeAppStepUpProofRow = {
                id: input.id ?? '00000000-0000-4000-8000-0000000000bb',
                organizationId: input.organizationId,
                projectId: input.projectId ?? null,
                environmentId: input.environmentId ?? null,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                credentialJti: input.credentialJti ?? null,
                principalHash: input.principalHash,
                action: input.action,
                resourceRef: input.resourceRef,
                tokenHash: input.tokenHash,
                nonce: input.nonce,
                status: input.status ?? 'issued',
                issuedAt: input.issuedAt ?? NOW,
                expiresAt: input.expiresAt,
                usedAt: input.usedAt ?? null,
                revokedAt: input.revokedAt ?? null,
                metadata: input.metadata ?? {},
            }
            proofs.set(row.tokenHash, row)
            return Promise.resolve(row)
        },
        findStepUpProofByTokenHash: (tokenHash) =>
            Promise.resolve(proofs.get(tokenHash) ?? null),
        consumeStepUpProof: ({ id, now }) => {
            for (const [hash, row] of proofs) {
                if (
                    row.id === id &&
                    row.status === 'issued' &&
                    row.expiresAt.getTime() > now.getTime()
                ) {
                    proofs.set(hash, { ...row, status: 'used', usedAt: now })
                    return Promise.resolve(true)
                }
            }
            return Promise.resolve(false)
        },
    }

    return {
        repository,
        leases,
        audits,
        proofs,
        platformSecret: {
            get: () => Effect.succeed(SIGNING_KEY),
            accepted: () => Effect.succeed([SIGNING_KEY]),
        },
        stepUp: new RuntimeAppStepUpService.live({
            now: () => NOW,
            ttlSeconds: 60,
        }),
        bindingsService: new RuntimeAppPlatformSecretBindingsService.live({
            now: () => NOW,
            readTtlSeconds: 300,
        }),
        resolver: new RuntimeAppSidecarEnvResolver.live(),
    }
}

async function issueProof(
    world: World,
    scopeClaims: WorkloadAssertionClaims = claims(),
    resourceRef: string = BINDING_ID
): Promise<string> {
    const exit = await Effect.runPromise(
        Effect.exit(
            world.stepUp
                .issue(scopeClaims, {
                    action: 'secret.resolve',
                    resourceRef,
                })
                .pipe(
                    Effect.provideService(
                        RuntimeAppPlatformSecretBindingsRepository,
                        world.repository
                    ),
                    Effect.provideService(PlatformSecret, world.platformSecret)
                )
        )
    )
    if (exit._tag !== 'Success') {
        throw new Error('failed to issue step-up proof')
    }
    return exit.value.proof
}

async function resolveWorld(
    world: World,
    scopeClaims: WorkloadAssertionClaims,
    refs: readonly { readonly name: string; readonly secretRef: string }[],
    proofs?: Readonly<Record<string, string>>
) {
    const exit = await Effect.runPromise(
        Effect.exit(
            world.resolver
                .resolve(scopeClaims, refs, proofs)
                .pipe(
                    Effect.provideService(
                        RuntimeAppPlatformSecretBindingsService,
                        world.bindingsService
                    ),
                    Effect.provideService(
                        RuntimeAppPlatformSecretBindingsRepository,
                        world.repository
                    ),
                    Effect.provideService(
                        RuntimeAppStepUpService,
                        world.stepUp
                    ),
                    Effect.provideService(PlatformSecret, world.platformSecret)
                )
        )
    )
    if (exit._tag !== 'Success') {
        throw new Error('resolver effect failed')
    }
    return exit.value
}

describe('RuntimeAppSidecarEnvResolver.live', () => {
    it('resolves platform-secret binding key, bare key and binding id refs with step-up proofs', async () => {
        const world = makeWorld()
        for (const secretRef of [BINDING_REF, SECRET_KEY, BINDING_ID]) {
            const proof = await issueProof(world)
            const result = await resolveWorld(
                world,
                claims(),
                [{ name: 'DATABASE_URL', secretRef }],
                { DATABASE_URL: proof }
            )
            expect(result).toEqual({
                ok: true,
                env: { DATABASE_URL: SECRET_VALUE },
            })
        }
    })

    it('refuses a missing or blank step-up proof without returning values', async () => {
        const world = makeWorld()
        const proofCases: (Readonly<Record<string, string>> | undefined)[] = [
            undefined,
            {},
            { DATABASE_URL: '' },
            { DATABASE_URL: '   ' },
        ]
        for (const proofs of proofCases) {
            const result = await resolveWorld(
                world,
                claims(),
                [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
                proofs
            )
            expect(result.ok).toBe(false)
            if (result.ok) continue
            expect(result.refusal).toMatchObject({
                code: 'secret_binding_unavailable',
                dependency: 'platform-secrets',
            })
            expect(result.refusal.message).toMatch(/step-up proof/i)
            expect('env' in result).toBe(false)
            expect(JSON.stringify(result)).not.toContain(SECRET_VALUE)
        }
    })

    it('refuses invalid, wrong-resource, replayed and wrong-principal proofs safely', async () => {
        const malformed = makeWorld()
        const malformedResult = await resolveWorld(
            malformed,
            claims(),
            [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            { DATABASE_URL: 'not-a-valid-proof' }
        )
        expect(malformedResult.ok).toBe(false)
        if (!malformedResult.ok) {
            expect(malformedResult.refusal.message).toContain('step_up_invalid')
            expect(JSON.stringify(malformedResult)).not.toContain(
                'not-a-valid-proof'
            )
            expect(JSON.stringify(malformedResult)).not.toContain(SECRET_VALUE)
        }

        const wrongResource = makeWorld()
        const wrongResourceProof = await issueProof(
            wrongResource,
            claims(),
            OTHER_BINDING_ID
        )
        const wrongResourceResult = await resolveWorld(
            wrongResource,
            claims(),
            [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            { DATABASE_URL: wrongResourceProof }
        )
        expect(wrongResourceResult.ok).toBe(false)
        if (!wrongResourceResult.ok) {
            expect(wrongResourceResult.refusal.message).toContain(
                'step_up_action_mismatch'
            )
            expect(JSON.stringify(wrongResourceResult)).not.toContain(
                wrongResourceProof
            )
            expect(JSON.stringify(wrongResourceResult)).not.toContain(
                SECRET_VALUE
            )
        }

        const wrongPrincipal = makeWorld()
        const wrongPrincipalProof = await issueProof(
            wrongPrincipal,
            claims({ sub: OTHER_WORKLOAD }),
            BINDING_ID
        )
        const wrongPrincipalResult = await resolveWorld(
            wrongPrincipal,
            claims(),
            [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            { DATABASE_URL: wrongPrincipalProof }
        )
        expect(wrongPrincipalResult.ok).toBe(false)
        if (!wrongPrincipalResult.ok) {
            expect(wrongPrincipalResult.refusal.message).toContain(
                'step_up_wrong_principal'
            )
            expect(JSON.stringify(wrongPrincipalResult)).not.toContain(
                wrongPrincipalProof
            )
            expect(JSON.stringify(wrongPrincipalResult)).not.toContain(
                SECRET_VALUE
            )
        }

        const replayed = makeWorld()
        const proof = await issueProof(replayed)
        const first = await resolveWorld(
            replayed,
            claims(),
            [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            { DATABASE_URL: proof }
        )
        expect(first.ok).toBe(true)
        const replay = await resolveWorld(
            replayed,
            claims(),
            [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            { DATABASE_URL: proof }
        )
        expect(replay.ok).toBe(false)
        if (!replay.ok) {
            expect(replay.refusal.message).toContain('step_up_replayed')
            expect(JSON.stringify(replay)).not.toContain(proof)
            expect(JSON.stringify(replay)).not.toContain(SECRET_VALUE)
        }
    })

    it('refuses bindings outside the workload, service or organization scope', async () => {
        const cases = [
            bindingFixture({ workloadId: OTHER_WORKLOAD }),
            bindingFixture({
                organizationId: OTHER_ORG,
                projectId: null,
                environmentId: null,
            }),
            bindingFixture({ serviceId: OTHER_SVC }),
        ]
        for (const binding of cases) {
            const world = makeWorld({ bindings: [binding] })
            const proof = await issueProof(world)
            const result = await resolveWorld(
                world,
                claims(),
                [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
                { DATABASE_URL: proof }
            )
            expect(result.ok).toBe(false)
            if (result.ok) continue
            expect(result.refusal.message).toContain('binding_not_found')
            expect(JSON.stringify(result)).not.toContain(proof)
            expect(JSON.stringify(result)).not.toContain(SECRET_VALUE)
        }
    })

    it('refuses revoked/expired bindings, revoked/read-denied grants and retired versions', async () => {
        const cases: {
            readonly binding?: Partial<RuntimePlatformSecretBindingRecord>
            readonly grant?: Partial<RuntimeAppSecretGrantRow>
            readonly versions?: readonly RuntimePlatformSecretVersionRecord[]
            readonly reason: string
        }[] = [
            {
                binding: { status: 'revoked' },
                reason: 'binding_revoked',
            },
            {
                binding: { expiresAt: new Date(NOW.getTime() - 1000) },
                reason: 'binding_expired',
            },
            {
                grant: { revokedAt: NOW },
                reason: 'grant_denied',
            },
            {
                grant: { allowRead: false },
                reason: 'grant_denied',
            },
            {
                versions: [
                    { ...baseVersion, status: 'retired', retiredAt: NOW },
                ],
                reason: 'platform_secret_retired',
            },
        ]
        for (const testCase of cases) {
            const world = makeWorld({
                bindings: [bindingFixture(testCase.binding ?? {})],
                grants: [{ ...baseGrant, ...(testCase.grant ?? {}) }],
                ...(testCase.versions === undefined
                    ? {}
                    : { versions: testCase.versions }),
            })
            const proof = await issueProof(world)
            const result = await resolveWorld(
                world,
                claims(),
                [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
                { DATABASE_URL: proof }
            )
            expect(result.ok).toBe(false)
            if (result.ok) continue
            expect(result.refusal.message).toContain(testCase.reason)
            expect(JSON.stringify(result)).not.toContain(proof)
            expect(JSON.stringify(result)).not.toContain(SECRET_VALUE)
        }
    })

    it('resolves refs atomically and returns no partial env when a later ref fails', async () => {
        const world = makeWorld()
        const proof = await issueProof(world)
        const result = await resolveWorld(
            world,
            claims(),
            [
                { name: 'DATABASE_URL', secretRef: BINDING_REF },
                { name: 'OTHER_SECRET', secretRef: 'platform-secret:MISSING' },
            ],
            {
                DATABASE_URL: proof,
                OTHER_SECRET: 'v1.00000000-0000-4000-8000-000000000099.invalid',
            }
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.refusal.message).toContain('binding_not_found')
        expect('env' in result).toBe(false)
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain(SECRET_VALUE)
        expect(serialized).not.toContain(proof)
    })
})

function makeSidecarRepo() {
    const state = {
        rows: [] as RuntimeAppSidecarRecord[],
        audits: [] as RuntimeAppSidecarAuditEvent[],
    }
    const inScope = (
        row: RuntimeAppSidecarRecord,
        c: WorkloadAssertionClaims
    ) =>
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === c.sub
    const repository: RuntimeAppSidecarsRepositoryShape & {
        state: typeof state
    } = {
        state,
        listSidecars(c) {
            return Promise.resolve(
                state.rows.filter((row) => inScope(row, c))
            )
        },
        findSidecar(c, sidecarId) {
            return Promise.resolve(
                state.rows.find(
                    (row) => inScope(row, c) && row.id === sidecarId
                ) ?? null
            )
        },
        findSidecarByName(c, name) {
            return Promise.resolve(
                state.rows.find(
                    (row) => inScope(row, c) && row.name === name
                ) ?? null
            )
        },
        countActiveSidecars(c) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        (row.status === 'starting' || row.status === 'running')
                ).length
            )
        },
        countCreatesSince(c, since) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        row.createdAt.getTime() >= since.getTime()
                ).length
            )
        },
        insertSidecar(row) {
            state.rows.push(row)
            return Promise.resolve(row)
        },
        updateSidecar(c, sidecarId, patch: RuntimeAppSidecarPatch) {
            const index = state.rows.findIndex(
                (row) => inScope(row, c) && row.id === sidecarId
            )
            if (index < 0) return Promise.resolve(null)
            const current = state.rows[index]
            if (current === undefined) return Promise.resolve(null)
            const next = {
                ...current,
                ...patch,
                updatedAt: patch.updatedAt ?? NOW,
            } as RuntimeAppSidecarRecord
            state.rows[index] = next
            return Promise.resolve(next)
        },
        findParentProcess() {
            return Promise.resolve(null)
        },
        getWorkloadPolicy() {
            return Promise.resolve({ base: null, hardening: null })
        },
        listExpiredSidecars() {
            return Promise.resolve([])
        },
        recordAudit(event) {
            state.audits.push(event)
            return Promise.resolve()
        },
    }
    return repository
}

function makeSidecarHarness(world: World = makeWorld()) {
    const repository = makeSidecarRepo()
    const engine = makeFakeEngine()
    const config = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => NOW,
    }
    const service = new RuntimeAppSidecarsService.live({
        now: () => NOW,
        env: {},
    })
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provideService(RuntimeAppSidecarsRepository, repository),
                Effect.provideService(ProcessEnginePort, engine),
                Effect.provideService(RuntimeAppG04Config, config),
                Effect.provideService(
                    RuntimeAppSidecarEnvResolver,
                    world.resolver
                ),
                Effect.provideService(
                    RuntimeAppPlatformSecretBindingsService,
                    world.bindingsService
                ),
                Effect.provideService(
                    RuntimeAppPlatformSecretBindingsRepository,
                    world.repository
                ),
                Effect.provideService(RuntimeAppStepUpService, world.stepUp),
                Effect.provideService(PlatformSecret, world.platformSecret)
            )
        )
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await run(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return { repository, engine, service, world, run, runExit }
}

describe('sidecar env resolution integration', () => {
    it('accepts envRefProofs on create and optional start body, never on stored spec', () => {
        const parsed = runtimeSidecarCreateInputSchema.parse({
            image: G04_TEST_IMAGE,
            command: ['node', 'sidecar.js'],
            envRefs: [{ name: 'DATABASE_URL', secretRef: BINDING_REF }],
            envRefProofs: { DATABASE_URL: 'v1.proof' },
        })
        expect(parsed.envRefProofs).toEqual({ DATABASE_URL: 'v1.proof' })
        expect(
            runtimeSidecarCreateInputSchema.safeParse({
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
                envRefProofs: { DATABASE_URL: '' },
            }).success
        ).toBe(false)
        expect(runtimeSidecarStartBodySchema.parse({})).toEqual({})
        expect(
            runtimeSidecarStartBodySchema.parse({
                envRefProofs: { DATABASE_URL: 'v1.fresh' },
            })
        ).toEqual({ envRefProofs: { DATABASE_URL: 'v1.fresh' } })
        expect(
            runtimeSidecarStartBodySchema.safeParse({
                envRefProofs: { DATABASE_URL: 'v1.fresh' },
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeSidecarSpecSchema.safeParse({
                envRefProofs: { DATABASE_URL: 'v1.proof' },
            }).success
        ).toBe(false)
    })

    it('resolves create/start env refs into engine specs but never persists or leaks values or proofs', async () => {
        const h = makeSidecarHarness()
        const createProof = await issueProof(h.world)
        const created = await h.run(
            h.service.createSidecar(claims(), {
                name: 'cache',
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
                env: { LOG_LEVEL: 'info' },
                envRefs: [
                    {
                        name: 'DATABASE_URL',
                        secretRef: BINDING_REF,
                    },
                ],
                envRefProofs: { DATABASE_URL: createProof },
            })
        )
        expect(created.status).toBe('running')
        expect(created.spec.envRefs).toEqual([
            { name: 'DATABASE_URL', secretRef: BINDING_REF },
        ])
        const createdJson = JSON.stringify(created)
        expect(createdJson).not.toContain(SECRET_VALUE)
        expect(createdJson).not.toContain(createProof)
        const stored = h.repository.state.rows[0]!
        expect(JSON.stringify(stored.spec)).not.toContain(SECRET_VALUE)
        expect(JSON.stringify(stored.spec)).not.toContain(createProof)
        expect(JSON.stringify(stored.spec)).not.toContain('envRefProofs')
        expect(JSON.stringify(h.repository.state.audits)).not.toContain(
            SECRET_VALUE
        )
        expect(JSON.stringify(h.repository.state.audits)).not.toContain(
            createProof
        )
        const createSpec = h.engine.createInputs[0]!.spec as {
            Env: string[]
        }
        expect(createSpec.Env).toContain(`DATABASE_URL=${SECRET_VALUE}`)
        expect(createSpec.Env).toContain('LOG_LEVEL=info')

        await h.run(h.service.stopSidecar(claims(), created.id))

        const stale = await h.runExit(
            h.service.startSidecar(claims(), created.id, {
                envRefProofs: { DATABASE_URL: createProof },
            })
        )
        expect(stale.ok).toBe(false)
        if (!stale.ok) {
            expect(stale.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect((stale.error).reason).toBe(
                'secret_binding_unavailable'
            )
        }
        expect(h.engine.createInputs).toHaveLength(1)

        const startProof = await issueProof(h.world)
        const started = await h.run(
            h.service.startSidecar(claims(), created.id, {
                envRefProofs: { DATABASE_URL: startProof },
            })
        )
        expect(started.status).toBe('running')
        expect(h.engine.createInputs).toHaveLength(2)
        const startSpec = h.engine.createInputs[1]!.spec as {
            Env: string[]
        }
        expect(startSpec.Env).toContain(`DATABASE_URL=${SECRET_VALUE}`)
        const startedJson = JSON.stringify(started)
        expect(startedJson).not.toContain(SECRET_VALUE)
        expect(startedJson).not.toContain(startProof)
        expect(JSON.stringify(h.repository.state.rows[0]!.spec)).not.toContain(
            SECRET_VALUE
        )
        expect(JSON.stringify(h.repository.state.rows[0]!.spec)).not.toContain(
            startProof
        )
        expect(JSON.stringify(h.repository.state.audits)).not.toContain(
            startProof
        )
        expect(JSON.stringify(h.repository.state.audits)).not.toContain(
            SECRET_VALUE
        )
    })
})
