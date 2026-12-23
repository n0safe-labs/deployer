import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import type { SignedJoinCodePayload } from '@deployer/fleet-contracts/modules/cluster-setup/schemas'
import type {
    ClusterJoinCapabilityRow,
    ClusterSetupSigningKeyRow,
    ClusterSpecRevisionRow,
    NewClusterJoinCapabilityRow,
    NewClusterSpecRevisionRow,
} from '@deployer/schema/global/fleet/cluster-setup'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import {
    ClusterSetupConflictError,
    ClusterSetupRefusedError,
} from './cluster-setup.errors'
import {
    ClusterSetupRepository,
    type ClusterSetupRepositoryShape,
    type GeneratedClusterSetupSigningKey,
    type MarkCapabilityRevokedInput,
    type MarkCapabilityUsedInput,
    type RotateSigningKeyInput,
} from './cluster-setup.repository'
import {
    generateSigningKeyPair,
    hashJoinCode,
    signJoinCode,
    specHashOf,
    verifyJoinCode,
    verifySpecRevision,
} from './cluster-setup.rules'
import { ClusterSetupService } from './cluster-setup.service'

class InMemoryClusterSetupRepository implements ClusterSetupRepositoryShape {
    revisions = new Map<string, ClusterSpecRevisionRow>()
    capabilities = new Map<string, ClusterJoinCapabilityRow>()
    signingKeys = new Map<string, ClusterSetupSigningKeyRow>()

    private revisionKey(clusterId: string, revision: number): string {
        return `${clusterId}:${String(revision)}`
    }

    latestSpecRevision(
        clusterId: string
    ): ReturnType<ClusterSetupRepositoryShape['latestSpecRevision']> {
        const rows = [...this.revisions.values()]
            .filter((row) => row.clusterId === clusterId)
            .sort((a, b) => b.revision - a.revision)
        return Effect.succeed(rows[0] ?? null)
    }

    findSpecRevision(
        clusterId: string,
        revision: number
    ): ReturnType<ClusterSetupRepositoryShape['findSpecRevision']> {
        return Effect.succeed(
            this.revisions.get(this.revisionKey(clusterId, revision)) ?? null
        )
    }

    listSpecRevisions(
        clusterId: string,
        limit: number
    ): ReturnType<ClusterSetupRepositoryShape['listSpecRevisions']> {
        const rows = [...this.revisions.values()]
            .filter((row) => row.clusterId === clusterId)
            .sort((a, b) => b.revision - a.revision)
            .slice(0, limit)
        return Effect.succeed(rows)
    }

    insertSpecRevision(
        values: NewClusterSpecRevisionRow
    ): ReturnType<ClusterSetupRepositoryShape['insertSpecRevision']> {
        const key = this.revisionKey(values.clusterId, values.revision)
        const existing = this.revisions.get(key)
        if (existing !== undefined) {
            return Effect.fail(
                new ClusterSetupConflictError({
                    code: 'cluster_spec_conflict',
                    reason: 'A spec revision with that cluster/revision already exists.',
                    currentRevision: existing.revision,
                })
            )
        }
        const row: ClusterSpecRevisionRow = {
            id: values.id ?? randomUUID(),
            clusterId: values.clusterId,
            revision: values.revision,
            name: values.name,
            founderAddrs: [...values.founderAddrs],
            databaseMode: values.databaseMode,
            dashboardEnabled: values.dashboardEnabled,
            rolePolicy: {
                allowManagerJoins: values.rolePolicy.allowManagerJoins,
            },
            specHash: values.specHash,
            signature: values.signature,
            signedAt: values.signedAt,
            createdBy: values.createdBy,
            createdAt: values.createdAt ?? new Date(),
        }
        this.revisions.set(key, row)
        return Effect.succeed(row)
    }

    findCapabilityByTokenHash(
        tokenHash: string
    ): ReturnType<ClusterSetupRepositoryShape['findCapabilityByTokenHash']> {
        const row = [...this.capabilities.values()].find(
            (candidate) => candidate.tokenHash === tokenHash
        )
        return Effect.succeed(row ?? null)
    }

    findCapabilityByJti(
        jti: string
    ): ReturnType<ClusterSetupRepositoryShape['findCapabilityByJti']> {
        const row = [...this.capabilities.values()].find(
            (candidate) => candidate.jti === jti
        )
        return Effect.succeed(row ?? null)
    }

    insertCapability(
        values: NewClusterJoinCapabilityRow
    ): ReturnType<ClusterSetupRepositoryShape['insertCapability']> {
        if (
            [...this.capabilities.values()].some(
                (row) =>
                    row.jti === values.jti || row.tokenHash === values.tokenHash
            )
        ) {
            return Effect.fail(
                new StorageFailure({
                    cause: new Error('duplicate join code jti or token hash'),
                })
            )
        }
        const row: ClusterJoinCapabilityRow = {
            id: values.id ?? randomUUID(),
            jti: values.jti,
            clusterId: values.clusterId,
            specRevision: values.specRevision,
            roleCap: values.roleCap,
            founderAddrs: [...values.founderAddrs],
            tokenHash: values.tokenHash,
            status: values.status ?? 'issued',
            expiresAt: values.expiresAt,
            usedAt: values.usedAt ?? null,
            usedByNodeId: values.usedByNodeId ?? null,
            issuedBy: values.issuedBy,
            createdAt: values.createdAt ?? new Date(),
            metadata: values.metadata ?? null,
        }
        this.capabilities.set(row.id, row)
        return Effect.succeed(row)
    }

    markCapabilityUsed(
        input: MarkCapabilityUsedInput
    ): ReturnType<ClusterSetupRepositoryShape['markCapabilityUsed']> {
        const row = [...this.capabilities.values()].find(
            (candidate) =>
                candidate.tokenHash === input.tokenHash &&
                candidate.jti === input.jti
        )
        if (
            row?.status !== 'issued' ||
            row.expiresAt.getTime() <= input.now.getTime()
        ) {
            return Effect.succeed(null)
        }
        const updated: ClusterJoinCapabilityRow = {
            ...row,
            status: 'used',
            usedAt: input.now,
            usedByNodeId: input.nodeId,
        }
        this.capabilities.set(row.id, updated)
        return Effect.succeed(updated)
    }

    markCapabilityRevoked(
        input: MarkCapabilityRevokedInput
    ): ReturnType<ClusterSetupRepositoryShape['markCapabilityRevoked']> {
        const row = [...this.capabilities.values()].find(
            (candidate) =>
                candidate.jti === input.jti && candidate.status === 'issued'
        )
        if (row === undefined) return Effect.succeed(null)
        const updated: ClusterJoinCapabilityRow = {
            ...row,
            status: 'revoked',
        }
        this.capabilities.set(row.id, updated)
        return Effect.succeed(updated)
    }

    getOrCreateActiveSigningKey(
        generate: () => GeneratedClusterSetupSigningKey
    ): ReturnType<ClusterSetupRepositoryShape['getOrCreateActiveSigningKey']> {
        const active = [...this.signingKeys.values()].find(
            (row) => row.status === 'active'
        )
        if (active !== undefined) return Effect.succeed(active)
        const generated = generate()
        const row: ClusterSetupSigningKeyRow = {
            id: randomUUID(),
            kid: generated.kid,
            algorithm: generated.algorithm,
            publicKeyJwk: generated.publicKeyJwk,
            privateKeyPem: generated.privateKeyPem,
            status: 'active',
            createdAt: new Date(),
            rotatedAt: null,
        }
        this.signingKeys.set(row.id, row)
        return Effect.succeed(row)
    }

    rotateSigningKey(
        input: RotateSigningKeyInput
    ): ReturnType<ClusterSetupRepositoryShape['rotateSigningKey']> {
        for (const [id, row] of this.signingKeys) {
            if (row.status === 'active') {
                this.signingKeys.set(id, {
                    ...row,
                    status: 'previous',
                    rotatedAt: input.now,
                })
            }
        }
        const row: ClusterSetupSigningKeyRow = {
            id: randomUUID(),
            kid: input.next.kid,
            algorithm: input.next.algorithm,
            publicKeyJwk: input.next.publicKeyJwk,
            privateKeyPem: input.next.privateKeyPem,
            status: 'active',
            createdAt: input.now,
            rotatedAt: null,
        }
        this.signingKeys.set(row.id, row)
        return Effect.succeed(row)
    }
}

const START = new Date('2026-12-16T10:00:00.000Z')

const SPEC_INPUT = {
    name: 'Acme production',
    founderAddrs: ['10.0.0.5:2377'],
    databaseMode: 'managed' as const,
    dashboardEnabled: true,
    rolePolicy: { allowManagerJoins: false },
}

function makeHarness(
    over: {
        readonly actorId?: string
        readonly role?: string
    } = {}
) {
    const repo = new InMemoryClusterSetupRepository()
    let current = START
    const service = new ClusterSetupService.live(() => current)
    const env = {
        repo,
        actorId: over.actorId ?? 'actor-1',
        role: over.role ?? 'operator',
    }
    return {
        repo,
        env,
        service,
        now: () => current,
        advance: (ms: number) => {
            current = new Date(current.getTime() + ms)
        },
    }
}

type Harness = ReturnType<typeof makeHarness>

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    env: Harness['env']
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(ClusterSetupRepository, env.repo as never),
            Effect.provideService(
                CurrentActor,
                Actor.user(env.actorId, env.role, 'session-1')
            ),
            Effect.provideService(FleetDb, {} as never),
            Effect.provideService(DatabasePort, {} as never)
        ) as Effect.Effect<A>
    )
}

describe('ClusterSetupService', () => {
    it('refuses getSpec when no cluster spec has been saved', async () => {
        const h = makeHarness()
        const error = await run(h.service.getSpec({}), h.env).catch(
            (caught: unknown) => caught
        )
        expect(error).toBeInstanceOf(ClusterSetupRefusedError)
        expect(error).toMatchObject({
            code: 'cluster_spec_missing',
            dependency: 'cluster-spec',
            manualPath:
                'docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes',
        })
    })

    it('creates revision 1 signed by the persisted active key, attributes it to CurrentActor and appends revision 2', async () => {
        const h = makeHarness({ actorId: 'operator-7' })
        const premature = await run(
            h.service.reviseSpec({ ...SPEC_INPUT, expectedRevision: 1 }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(premature).toBeInstanceOf(ClusterSetupConflictError)
        expect(premature).toMatchObject({
            code: 'cluster_spec_conflict',
            currentRevision: null,
        })
        // A first revision exists with expectedRevision omitted.
        const first = await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        expect(first).toMatchObject({
            clusterId: 'default',
            revision: 1,
            spec: {
                clusterId: 'default',
                name: 'Acme production',
                founderAddrs: ['10.0.0.5:2377'],
                databaseMode: 'managed',
                dashboardEnabled: true,
                rolePolicy: { allowManagerJoins: false },
            },
            signedAt: START.toISOString(),
        })
        expect(first.specHash).toBe(specHashOf(first.spec))
        expect(JSON.stringify(first)).not.toContain('PRIVATE KEY')
        const keys = [...h.repo.signingKeys.values()]
        expect(keys).toHaveLength(1)
        const key = keys[0]
        expect(key?.status).toBe('active')
        expect(key?.algorithm).toBe('Ed25519')
        expect(
            verifySpecRevision(
                first.specHash,
                first.signature,
                key?.publicKeyJwk ?? {}
            )
        ).toBe(true)
        expect(h.repo.revisions.get('default:1')?.createdBy).toBe('operator-7')
        expect(await run(h.service.getSpec({}), h.env)).toEqual(first)

        const second = await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                name: 'Acme production 2',
                expectedRevision: 1,
            }),
            h.env
        )
        expect(second.revision).toBe(2)
        expect(second.spec.name).toBe('Acme production 2')
        expect(h.repo.signingKeys.size).toBe(1)

        const conflict = await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 1,
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(conflict).toBeInstanceOf(ClusterSetupConflictError)
        expect(conflict).toMatchObject({
            code: 'cluster_spec_conflict',
            currentRevision: 2,
        })

        const listed = await run(h.service.listRevisions({}), h.env)
        expect(listed.map((entry) => entry.revision)).toEqual([2, 1])
        expect(
            (await run(h.service.listRevisions({ limit: 1 }), h.env)).map(
                (entry) => entry.revision
            )
        ).toEqual([2])
    })

    it('enforces the role policy when issuing join codes and persists only the token hash', async () => {
        const h = makeHarness({ actorId: 'operator-9' })
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)

        const refused = await run(
            h.service.issueJoinCode({ roleCap: 'manager' }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(refused).toBeInstanceOf(ClusterSetupRefusedError)
        expect(refused).toMatchObject({
            code: 'role_cap_exceeded',
            dependency: 'role-policy',
        })

        const issued = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        expect(issued).toMatchObject({
            clusterId: 'default',
            specRevision: 1,
            roleCap: 'worker',
            expiresAt: new Date(START.getTime() + 900_000).toISOString(),
        })
        expect(issued.jti).toMatch(/^[0-9a-f-]{36}$/)
        const verified = verifyJoinCode(issued.code, { now: START })
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.payload).toMatchObject({
                v: 1,
                kind: 'deployer.join',
                clusterId: 'default',
                clusterName: 'Acme production',
                specRevision: 1,
                founderAddrs: ['10.0.0.5:2377'],
                roleCap: 'worker',
                jti: issued.jti,
                issuedAt: START.toISOString(),
                expiresAt: issued.expiresAt,
                databaseMode: 'managed',
                dashboardEnabled: true,
            })
        }
        const rows = [...h.repo.capabilities.values()]
        expect(rows).toHaveLength(1)
        const row = rows[0]
        expect(row).toMatchObject({
            jti: issued.jti,
            tokenHash: hashJoinCode(issued.code),
            status: 'issued',
            issuedBy: 'operator-9',
        })
        expect(row?.tokenHash).not.toBe(issued.code)
        expect(JSON.stringify(row)).not.toContain(issued.code)
        expect(JSON.stringify(row)).not.toMatch(/"code"\s*:/)

        await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 1,
                rolePolicy: { allowManagerJoins: true },
            }),
            h.env
        )
        const manager = await run(
            h.service.issueJoinCode({ roleCap: 'manager' }),
            h.env
        )
        expect(manager.roleCap).toBe('manager')
        expect(manager.specRevision).toBe(2)
    })

    it('refuses issuing a join code when no spec exists and validates ttl bounds', async () => {
        const h = makeHarness()
        const error = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(ClusterSetupRefusedError)
        expect(error).toMatchObject({ code: 'cluster_spec_missing' })

        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const invalid = await run(
            h.service.issueJoinCode({
                roleCap: 'worker',
                ttlMs: 3_600_001,
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(invalid).toMatchObject({
            kind: 'validation',
            reason: expect.stringContaining('ttlMs'),
        })
    })

    it('previews valid codes without consuming them and reports every invalid state', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const issued = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        const preview = await run(
            h.service.previewJoinCode({ code: issued.code }),
            h.env
        )
        expect(preview).toEqual({
            valid: true,
            reasonCode: null,
            preview: {
                clusterId: 'default',
                clusterName: 'Acme production',
                specRevision: 1,
                founderAddrs: ['10.0.0.5:2377'],
                roleCap: 'worker',
                expiresAt: issued.expiresAt,
                databaseMode: 'managed',
                dashboardEnabled: true,
            },
        })
        expect([...h.repo.capabilities.values()][0]?.status).toBe('issued')

        const codeParts = issued.code.split('.')
        const sigPart = codeParts[2] ?? ''
        const sigIndex = Math.floor(sigPart.length / 2)
        const sigChar = sigPart[sigIndex] ?? 'A'
        codeParts[2] =
            sigPart.slice(0, sigIndex) +
            (sigChar === 'A' ? 'B' : 'A') +
            sigPart.slice(sigIndex + 1)
        const flipped = codeParts.join('.')
        expect(
            await run(h.service.previewJoinCode({ code: flipped }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_signature_invalid',
            preview: null,
        })
        expect(
            await run(h.service.previewJoinCode({ code: 'not-a-token' }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_malformed',
            preview: null,
        })

        const unknownKey = generateSigningKeyPair()
        const unknownPayload: SignedJoinCodePayload = {
            v: 1,
            kind: 'deployer.join',
            clusterId: 'default',
            clusterName: 'Acme production',
            specRevision: 1,
            founderAddrs: ['10.0.0.5:2377'],
            roleCap: 'worker',
            jti: randomUUID(),
            issuedAt: START.toISOString(),
            expiresAt: new Date(START.getTime() + 900_000).toISOString(),
            databaseMode: 'managed',
            dashboardEnabled: true,
            publicKeyJwk: unknownKey.publicKeyJwk,
        }
        const unknownCode = signJoinCode(
            unknownPayload,
            unknownKey.privateKeyPem
        )
        expect(
            await run(h.service.previewJoinCode({ code: unknownCode }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_not_found',
            preview: null,
        })

        const revoked = await run(
            h.service.revokeJoinCode({ jti: issued.jti }),
            h.env
        )
        expect(revoked.status).toBe('revoked')
        expect(
            await run(h.service.previewJoinCode({ code: issued.code }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_revoked',
            preview: null,
        })
    })

    it('previews used, expired and role-exceeding join codes as invalid', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const worker = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        await run(
            h.service.redeemJoinCode({
                code: worker.code,
                nodeId: 'node-1',
            }),
            h.env
        )
        expect(
            await run(h.service.previewJoinCode({ code: worker.code }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_used',
            preview: null,
        })

        const expiring = await run(
            h.service.issueJoinCode({
                roleCap: 'worker',
                ttlMs: 60_000,
            }),
            h.env
        )
        h.advance(60_000)
        expect(
            await run(h.service.previewJoinCode({ code: expiring.code }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_expired',
            preview: null,
        })

        await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 1,
                rolePolicy: { allowManagerJoins: true },
            }),
            h.env
        )
        const manager = await run(
            h.service.issueJoinCode({ roleCap: 'manager' }),
            h.env
        )
        await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 2,
                rolePolicy: { allowManagerJoins: false },
            }),
            h.env
        )
        expect(
            await run(h.service.previewJoinCode({ code: manager.code }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_role_exceeds_spec',
            preview: null,
        })
    })

    it('redeems a join code exactly once and refuses a second or racing redemption', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const issued = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        const redeemed = await run(
            h.service.redeemJoinCode({
                code: issued.code,
                nodeId: 'node-1',
            }),
            h.env
        )
        expect(redeemed).toEqual({
            clusterId: 'default',
            specRevision: 1,
            roleCap: 'worker',
            spec: {
                clusterId: 'default',
                name: 'Acme production',
                founderAddrs: ['10.0.0.5:2377'],
                databaseMode: 'managed',
                dashboardEnabled: true,
                rolePolicy: { allowManagerJoins: false },
            },
        })
        const row = [...h.repo.capabilities.values()][0]
        expect(row).toMatchObject({
            status: 'used',
            usedByNodeId: 'node-1',
        })
        expect(row?.usedAt?.toISOString()).toBe(START.toISOString())

        const second = await run(
            h.service.redeemJoinCode({
                code: issued.code,
                nodeId: 'node-2',
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(second).toBeInstanceOf(ClusterSetupRefusedError)
        expect(second).toMatchObject({ code: 'join_code_used' })
        expect([...h.repo.capabilities.values()][0]?.usedByNodeId).toBe(
            'node-1'
        )

        const racing = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        const outcomes = await Promise.allSettled([
            run(
                h.service.redeemJoinCode({
                    code: racing.code,
                    nodeId: 'node-a',
                }),
                h.env
            ),
            run(
                h.service.redeemJoinCode({
                    code: racing.code,
                    nodeId: 'node-b',
                }),
                h.env
            ),
        ])
        expect(
            outcomes.filter((outcome) => outcome.status === 'fulfilled')
        ).toHaveLength(1)
        const rejected = outcomes.find(
            (outcome) => outcome.status === 'rejected'
        )
        expect(rejected?.status).toBe('rejected')
        if (rejected?.status === 'rejected') {
            expect(rejected.reason).toMatchObject({
                code: 'join_code_used',
            })
        }
    })

    it('refuses expired, revoked, role-exceeding and unknown redemptions', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const expiring = await run(
            h.service.issueJoinCode({
                roleCap: 'worker',
                ttlMs: 60_000,
            }),
            h.env
        )
        h.advance(60_000)
        const expired = await run(
            h.service.redeemJoinCode({
                code: expiring.code,
                nodeId: 'node-1',
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(expired).toBeInstanceOf(ClusterSetupRefusedError)
        expect(expired).toMatchObject({ code: 'join_code_expired' })

        const revokedCode = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        const revoked = await run(
            h.service.revokeJoinCode({ jti: revokedCode.jti }),
            h.env
        )
        expect(revoked).toMatchObject({
            jti: revokedCode.jti,
            status: 'revoked',
        })
        const redeemingRevoked = await run(
            h.service.redeemJoinCode({
                code: revokedCode.code,
                nodeId: 'node-1',
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(redeemingRevoked).toBeInstanceOf(ClusterSetupRefusedError)
        expect(redeemingRevoked).toMatchObject({
            code: 'join_code_revoked',
        })

        await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 1,
                rolePolicy: { allowManagerJoins: true },
            }),
            h.env
        )
        const manager = await run(
            h.service.issueJoinCode({ roleCap: 'manager' }),
            h.env
        )
        await run(
            h.service.reviseSpec({
                ...SPEC_INPUT,
                expectedRevision: 2,
                rolePolicy: { allowManagerJoins: false },
            }),
            h.env
        )
        const managerRedeem = await run(
            h.service.redeemJoinCode({
                code: manager.code,
                nodeId: 'node-1',
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(managerRedeem).toBeInstanceOf(ClusterSetupRefusedError)
        expect(managerRedeem).toMatchObject({
            code: 'join_code_role_exceeds_spec',
        })

        const unknownKey = generateSigningKeyPair()
        const unknownCode = signJoinCode(
            {
                v: 1,
                kind: 'deployer.join',
                clusterId: 'default',
                clusterName: 'Acme production',
                specRevision: 1,
                founderAddrs: ['10.0.0.5:2377'],
                roleCap: 'worker',
                jti: randomUUID(),
                issuedAt: h.now().toISOString(),
                expiresAt: new Date(h.now().getTime() + 900_000).toISOString(),
                databaseMode: 'managed',
                dashboardEnabled: true,
                publicKeyJwk: unknownKey.publicKeyJwk,
            },
            unknownKey.privateKeyPem
        )
        const unknown = await run(
            h.service.redeemJoinCode({
                code: unknownCode,
                nodeId: 'node-1',
            }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(unknown).toBeInstanceOf(ClusterSetupRefusedError)
        expect(unknown).toMatchObject({ code: 'join_code_not_found' })
    })

    it('refuses revoking missing, used or already revoked join codes', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const missing = await run(
            h.service.revokeJoinCode({ jti: randomUUID() }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(missing).toBeInstanceOf(ClusterSetupRefusedError)
        expect(missing).toMatchObject({ code: 'join_code_not_found' })

        const used = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        await run(
            h.service.redeemJoinCode({
                code: used.code,
                nodeId: 'node-1',
            }),
            h.env
        )
        const usedConflict = await run(
            h.service.revokeJoinCode({ jti: used.jti }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(usedConflict).toBeInstanceOf(ClusterSetupConflictError)
        expect(usedConflict).toMatchObject({ code: 'join_code_used' })

        const revokedCode = await run(
            h.service.issueJoinCode({ roleCap: 'worker' }),
            h.env
        )
        await run(h.service.revokeJoinCode({ jti: revokedCode.jti }), h.env)
        const again = await run(
            h.service.revokeJoinCode({ jti: revokedCode.jti }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(again).toBeInstanceOf(ClusterSetupConflictError)
        expect(again).toMatchObject({ code: 'join_code_revoked' })
    })

    it('refuses preview, redeem and revoke at the exact expiry boundary without mutating state', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const issued = await run(
            h.service.issueJoinCode({ roleCap: 'worker', ttlMs: 60_000 }),
            h.env
        )
        h.advance(60_000)

        expect(
            await run(h.service.previewJoinCode({ code: issued.code }), h.env)
        ).toEqual({
            valid: false,
            reasonCode: 'join_code_expired',
            preview: null,
        })
        const redeemError = await run(
            h.service.redeemJoinCode({ code: issued.code, nodeId: 'node-1' }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(redeemError).toBeInstanceOf(ClusterSetupRefusedError)
        expect(redeemError).toMatchObject({ code: 'join_code_expired' })

        const revokeError = await run(
            h.service.revokeJoinCode({ jti: issued.jti }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(revokeError).toBeInstanceOf(ClusterSetupConflictError)
        expect(revokeError).toMatchObject({ code: 'join_code_expired' })

        const row = [...h.repo.capabilities.values()][0]
        expect(row).toMatchObject({
            status: 'issued',
            usedAt: null,
            usedByNodeId: null,
        })
    })

    it('re-checks expiry against the current clock during redeem even after token verification passed', async () => {
        const h = makeHarness()
        await run(h.service.reviseSpec(SPEC_INPUT), h.env)
        const issued = await run(
            h.service.issueJoinCode({ roleCap: 'worker', ttlMs: 60_000 }),
            h.env
        )
        const originalFind = h.repo.findCapabilityByTokenHash.bind(h.repo)
        h.repo.findCapabilityByTokenHash = (tokenHash) =>
            originalFind(tokenHash).pipe(
                Effect.map((row) => {
                    h.advance(60_000)
                    return row
                })
            )

        const error = await run(
            h.service.redeemJoinCode({ code: issued.code, nodeId: 'node-1' }),
            h.env
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(ClusterSetupRefusedError)
        expect(error).toMatchObject({ code: 'join_code_expired' })
        const row = [...h.repo.capabilities.values()][0]
        expect(row).toMatchObject({
            status: 'issued',
            usedAt: null,
            usedByNodeId: null,
        })
    })

    it('resolves concurrent redeem vs revoke with exactly one winner and consistent persisted state', async () => {
        const race = async (usedDelayMs: number, revokedDelayMs: number) => {
            const h = makeHarness()
            await run(h.service.reviseSpec(SPEC_INPUT), h.env)
            const issued = await run(
                h.service.issueJoinCode({ roleCap: 'worker' }),
                h.env
            )
            const originalUsed = h.repo.markCapabilityUsed.bind(h.repo)
            const originalRevoked = h.repo.markCapabilityRevoked.bind(h.repo)
            h.repo.markCapabilityUsed = (input) =>
                Effect.sleep(usedDelayMs).pipe(
                    Effect.flatMap(() => originalUsed(input))
                )
            h.repo.markCapabilityRevoked = (input) =>
                Effect.sleep(revokedDelayMs).pipe(
                    Effect.flatMap(() => originalRevoked(input))
                )
            const outcomes = await Promise.allSettled([
                run(
                    h.service.redeemJoinCode({
                        code: issued.code,
                        nodeId: 'node-1',
                    }),
                    h.env
                ),
                run(h.service.revokeJoinCode({ jti: issued.jti }), h.env),
            ])
            return { h, issued, outcomes }
        }

        const revokeWins = await race(10, 1)
        expect(revokeWins.outcomes[0].status).toBe('rejected')
        if (revokeWins.outcomes[0].status === 'rejected') {
            expect(revokeWins.outcomes[0].reason).toBeInstanceOf(
                ClusterSetupRefusedError
            )
            expect(revokeWins.outcomes[0].reason).toMatchObject({
                code: 'join_code_revoked',
            })
        }
        expect(revokeWins.outcomes[1].status).toBe('fulfilled')
        if (revokeWins.outcomes[1].status === 'fulfilled') {
            expect(revokeWins.outcomes[1].value).toMatchObject({
                jti: revokeWins.issued.jti,
                status: 'revoked',
            })
        }
        const revokedRow = [...revokeWins.h.repo.capabilities.values()].find(
            (row) => row.jti === revokeWins.issued.jti
        )
        expect(revokedRow).toMatchObject({
            status: 'revoked',
            usedAt: null,
            usedByNodeId: null,
        })

        const redeemWins = await race(1, 10)
        expect(redeemWins.outcomes[0].status).toBe('fulfilled')
        expect(redeemWins.outcomes[1].status).toBe('rejected')
        if (redeemWins.outcomes[1].status === 'rejected') {
            expect(redeemWins.outcomes[1].reason).toBeInstanceOf(
                ClusterSetupConflictError
            )
            expect(redeemWins.outcomes[1].reason).toMatchObject({
                code: 'join_code_used',
            })
        }
        const usedRow = [...redeemWins.h.repo.capabilities.values()].find(
            (row) => row.jti === redeemWins.issued.jti
        )
        expect(usedRow).toMatchObject({
            status: 'used',
            usedByNodeId: 'node-1',
        })
        expect(usedRow?.usedAt?.toISOString()).toBe(START.toISOString())
    })
})
