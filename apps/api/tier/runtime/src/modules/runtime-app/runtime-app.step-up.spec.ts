import { createHash } from 'node:crypto'

import { Cause, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppStepUpProofInsert,
    RuntimeAppStepUpProofRow,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
} from './runtime-app.platform-secret-bindings.repository'
import {
    RuntimeAppStepUpError,
    RuntimeAppStepUpService,
    stepUpPrincipalHash,
    type RuntimeAppStepUpServiceShape,
} from './runtime-app.step-up.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-02T00:00:00.000Z')
const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const ENV = '00000000-0000-4000-8000-000000000003'
const SVC = '00000000-0000-4000-8000-000000000004'
const RESOURCE = '00000000-0000-4000-8000-000000000010'

function claims(
    overrides: Partial<WorkloadAssertionClaims> = {}
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: 'wl_1',
        serviceId: SVC,
        deploymentId: 'dep-1',
        node: 'node_a',
        projectId: PROJECT,
        organizationId: ORG,
        environment: 'production',
        environmentId: ENV,
        scopes: ['secrets.metadata', 'secrets.read', 'secrets.write'],
        act: 'node-agent',
        jti: 'jti_1',
        requestId: 'req_1',
        traceparent: null,
        iat: 0,
        exp: 4_102_444_800,
        ...overrides,
    }
}

type World = {
    proofs: Map<string, RuntimeAppStepUpProofRow>
    audits: RuntimeAppAuditEventInsert[]
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape
    service: RuntimeAppStepUpServiceShape
    accepted: { value: readonly string[] }
    signingSecret: { value: string | null }
}

function makeWorld(options: { now?: () => Date } = {}): World {
    const proofs = new Map<string, RuntimeAppStepUpProofRow>()
    const audits: RuntimeAppAuditEventInsert[] = []
    const accepted = { value: [SECRET] as readonly string[] }
    const signingSecret = { value: SECRET as string | null }
    const unsupported = (): never => {
        throw new Error('unused repository method')
    }
    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        listBindings: unsupported,
        findBindingById: unsupported,
        findBindingByKey: unsupported,
        expireExpiredBindings: () => Promise.resolve([]),
        findGrantById: unsupported,
        findPlatformSecretById: unsupported,
        findPlatformSecretVersion: unsupported,
        insertLease: unsupported,
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        insertStepUpProof: (input: RuntimeAppStepUpProofInsert) => {
            const row: RuntimeAppStepUpProofRow = {
                id: input.id ?? '00000000-0000-4000-8000-000000000099',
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
                    const updated: RuntimeAppStepUpProofRow = {
                        ...row,
                        status: 'used',
                        usedAt: now,
                    }
                    proofs.set(hash, updated)
                    return Promise.resolve(true)
                }
            }
            return Promise.resolve(false)
        },
    }
    const service = new RuntimeAppStepUpService.live({
        now: options.now ?? (() => NOW),
        ttlSeconds: 60,
    })
    return { proofs, audits, repository, service, accepted, signingSecret }
}

function run<A, E>(
    world: World,
    effect: Effect.Effect<
        A,
        E,
        RuntimeAppPlatformSecretBindingsRepository | PlatformSecret
    >
) {
    return Effect.runPromise(
        Effect.exit(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppPlatformSecretBindingsRepository,
                    world.repository
                ),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed(world.signingSecret.value),
                    accepted: () => Effect.succeed(world.accepted.value),
                })
            )
        )
    )
}

function failureOf<A, E>(exit: Awaited<ReturnType<typeof run<A, E>>>) {
    if (exit._tag !== 'Failure') throw new Error('Expected failure')
    return Cause.squash(exit.cause)
}

describe('RuntimeAppStepUpService.issue', () => {
    it('issues a bound proof, persists only its hash and audits without the proof', async () => {
        const world = makeWorld()
        const input = {
            action: 'secret.resolve' as const,
            resourceRef: RESOURCE,
        }
        const result = await run(world, world.service.issue(claims(), input))
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        const proof = result.value
        expect(proof.proof.startsWith(`v1.${proof.proofId}.`)).toBe(true)
        expect(proof.nonce).toMatch(/^[0-9a-f]{32}$/)
        expect(proof.action).toBe('secret.resolve')
        expect(proof.resourceRef).toBe(RESOURCE)
        expect(new Date(proof.expiresAt).getTime() - NOW.getTime()).toBe(60_000)

        expect(world.proofs.size).toBe(1)
        const row = [...world.proofs.values()][0]!
        expect(row.tokenHash).toBe(
            createHash('sha256').update(proof.proof).digest('hex')
        )
        expect(row.tokenHash).not.toContain(proof.proof)
        expect(row.principalHash).toBe(stepUpPrincipalHash(claims()))
        expect(row.principalHash).toBe(
            createHash('sha256')
                .update(`${ORG}|${PROJECT}|${SVC}|dep-1|wl_1`)
                .digest('hex')
        )
        expect(row.credentialJti).toBe('jti_1')
        expect(row.status).toBe('issued')
        expect(JSON.stringify(row)).not.toContain(proof.proof)

        expect(world.audits).toHaveLength(1)
        const audit = world.audits[0]!
        expect(audit).toMatchObject({
            action: 'step_up.issue',
            resourceType: 'step_up_proof',
            resourceId: proof.proofId,
            outcome: 'allowed',
        })
        expect(JSON.stringify(audit)).not.toContain(proof.proof)
    })

    it('enforces the action scope gate and audits denials without a proof', async () => {
        const world = makeWorld()
        const noRead = await run(
            world,
            world.service.issue(claims({ scopes: ['secrets.write'] }), {
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(noRead._tag).toBe('Failure')
        const noReadError = failureOf(noRead)
        expect(noReadError).toBeInstanceOf(RuntimeAppStepUpError)
        expect(noReadError).toMatchObject({
            statusCode: 403,
            reason: 'scope_missing',
            details: { scope: 'secrets.read' },
        })

        const noWrite = await run(
            world,
            world.service.issue(claims({ scopes: ['secrets.read'] }), {
                action: 'secret.bind',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(noWrite)).toMatchObject({
            statusCode: 403,
            reason: 'scope_missing',
            details: { scope: 'secrets.write' },
        })

        const bindOk = await run(
            world,
            world.service.issue(claims(), {
                action: 'secret.bind',
                resourceRef: RESOURCE,
            })
        )
        expect(bindOk._tag).toBe('Success')

        const writeScopeOk = await run(
            world,
            world.service.issue(claims({ scopes: ['secrets.write'] }), {
                action: 'secret.write',
                resourceRef: RESOURCE,
            })
        )
        expect(writeScopeOk._tag).toBe('Success')
        const writeNoWrite = await run(
            world,
            world.service.issue(claims({ scopes: ['secrets.read'] }), {
                action: 'secret.write',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(writeNoWrite)).toMatchObject({
            statusCode: 403,
            reason: 'scope_missing',
            details: { scope: 'secrets.write' },
        })

        const revealNoScope = await run(
            world,
            world.service.issue(claims({ scopes: [] }), {
                action: 'secret.reveal',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(revealNoScope)).toMatchObject({
            statusCode: 403,
            reason: 'scope_missing',
            details: { scope: 'secrets.read' },
        })
        const denied = world.audits.filter((a) => a.outcome === 'denied')
        expect(denied).toHaveLength(4)
        for (const audit of denied) {
            expect(audit.action).toBe('step_up.issue')
            expect(audit.metadata).not.toHaveProperty('proof')
            expect(JSON.stringify(audit)).not.toContain('v1.')
        }
    })

    it('refuses without fabricating a proof when the platform secret is missing', async () => {
        const world = makeWorld()
        world.signingSecret.value = null
        const result = await run(
            world,
            world.service.issue(claims(), {
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(result._tag).toBe('Failure')
        expect(failureOf(result)).toMatchObject({
            statusCode: 503,
            reason: 'step_up_unavailable',
            details: {
                dependency: 'platform-secret',
                manualPath: 'Configure the platform secret ring',
            },
        })
        expect(world.proofs.size).toBe(0)
        expect(world.audits).toHaveLength(1)
        expect(world.audits[0]).toMatchObject({
            action: 'step_up.issue',
            outcome: 'failed',
            reason: 'step_up_unavailable',
        })
        expect(JSON.stringify(world.audits)).not.toContain('v1.')
    })

    it('clamps TTL to the 300 second ceiling', async () => {
        const world = makeWorld()
        const service = new RuntimeAppStepUpService.live({
            now: () => NOW,
            ttlSeconds: 999,
        })
        const result = await run(
            world,
            service.issue(claims(), {
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(new Date(result.value.expiresAt).getTime() - NOW.getTime()).toBe(
            300_000
        )
    })
})

describe('RuntimeAppStepUpService.verifyAndConsume', () => {
    async function issued(
        world: World,
        overrides: Partial<WorkloadAssertionClaims> = {}
    ) {
        const result = await run(
            world,
            world.service.issue(claims(overrides), {
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        if (result._tag !== 'Success') throw new Error('issue failed')
        return result.value
    }

    it('verifies once, consumes atomically and rejects replay', async () => {
        const world = makeWorld()
        const proof = await issued(world)
        const verified = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(verified._tag).toBe('Success')
        if (verified._tag !== 'Success') return
        expect(verified.value).toMatchObject({
            proofId: proof.proofId,
            action: 'secret.resolve',
            resourceRef: RESOURCE,
        })
        const row = [...world.proofs.values()][0]!
        expect(row.status).toBe('used')
        expect(row.usedAt).toEqual(NOW)
        const allowedAudit = world.audits.find(
            (a) => a.action === 'step_up.verify' && a.outcome === 'allowed'
        )
        expect(allowedAudit).toMatchObject({
            resourceType: 'step_up_proof',
            resourceId: proof.proofId,
        })
        expect(JSON.stringify(world.audits)).not.toContain(proof.proof)

        const replay = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(replay._tag).toBe('Failure')
        expect(failureOf(replay)).toMatchObject({
            statusCode: 409,
            reason: 'step_up_replayed',
        })
    })

    it('rejects wrong principal, deployment, action and resource', async () => {
        const world = makeWorld()
        const proof = await issued(world)
        const writeProof = await run(
            world,
            world.service.issue(claims(), {
                action: 'secret.write',
                resourceRef: RESOURCE,
            })
        )
        if (writeProof._tag !== 'Success') {
            throw new Error('issue failed')
        }
        const verifiedWrite = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: writeProof.value.proof,
                action: 'secret.write',
                resourceRef: RESOURCE,
            })
        )
        expect(verifiedWrite._tag).toBe('Success')
        const writeProofAgain = await run(
            world,
            world.service.issue(claims(), {
                action: 'secret.write',
                resourceRef: RESOURCE,
            })
        )
        if (writeProofAgain._tag !== 'Success') {
            throw new Error('issue failed')
        }
        const wrongWriteAction = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: writeProofAgain.value.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(wrongWriteAction)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_action_mismatch',
        })
        const wrongDeployment = await run(
            world,
            world.service.verifyAndConsume(claims({ deploymentId: 'dep-2' }), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(wrongDeployment)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_wrong_principal',
        })
        const wrongResource = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: '00000000-0000-4000-8000-000000000011',
            })
        )
        expect(failureOf(wrongResource)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_action_mismatch',
        })
        const wrongAction = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.bind',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(wrongAction)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_action_mismatch',
        })
        // Failed checks never consume the proof.
        expect([...world.proofs.values()][0]!.status).toBe('issued')
    })

    it('verifies across rotated delegation jti values for the same principal', async () => {
        const world = makeWorld()
        const proof = await issued(world, { jti: 'jti_1' })
        const verified = await run(
            world,
            world.service.verifyAndConsume(
                claims({ jti: 'jti_2', requestId: 'req_2' }),
                {
                    proof: proof.proof,
                    action: 'secret.resolve',
                    resourceRef: RESOURCE,
                }
            )
        )
        expect(verified._tag).toBe('Success')
        expect([...world.proofs.values()][0]!.credentialJti).toBe('jti_1')

        const otherWorld = makeWorld()
        const secondProof = await issued(otherWorld, { jti: 'jti_1' })
        const wrongPrincipal = await run(
            otherWorld,
            otherWorld.service.verifyAndConsume(claims({ sub: 'wl_2' }), {
                proof: secondProof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(wrongPrincipal)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_wrong_principal',
        })
    })

    it('rejects expired proofs and expired row status', async () => {
        const world = makeWorld()
        const proof = await issued(world)
        const row = [...world.proofs.values()][0]!
        const expiredWorld = makeWorld({
            now: () => new Date(NOW.getTime() + 61_000),
        })
        expiredWorld.proofs.set(row.tokenHash, row)
        const expired = await run(
            expiredWorld,
            expiredWorld.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(expired)).toMatchObject({
            statusCode: 412,
            reason: 'step_up_expired',
        })

        const revokedRow = { ...row, status: 'revoked' as const }
        const revokedWorld = makeWorld()
        revokedWorld.proofs.set(revokedRow.tokenHash, revokedRow)
        const revoked = await run(
            revokedWorld,
            revokedWorld.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(revoked)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_invalid',
        })
    })

    it('rejects tampered signatures and accepts verifier ring generations', async () => {
        const world = makeWorld()
        const proof = await issued(world)

        const tampered = `${proof.proof.slice(0, -1)}${
            proof.proof.endsWith('A') ? 'B' : 'A'
        }`
        const tamperedResult = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: tampered,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(tamperedResult)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_invalid',
        })

        world.accepted.value = ['newer-secret-not-matching']
        const badSignature = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(badSignature)).toMatchObject({
            statusCode: 403,
            reason: 'step_up_invalid',
        })
        expect([...world.proofs.values()][0]!.status).toBe('issued')

        world.accepted.value = ['newer-secret', SECRET]
        const rotatedRing = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(rotatedRing._tag).toBe('Success')
    })

    it('refuses when no accepted platform secret is available', async () => {
        const world = makeWorld()
        const proof = await issued(world)
        world.accepted.value = []
        const result = await run(
            world,
            world.service.verifyAndConsume(claims(), {
                proof: proof.proof,
                action: 'secret.resolve',
                resourceRef: RESOURCE,
            })
        )
        expect(failureOf(result)).toMatchObject({
            statusCode: 503,
            reason: 'step_up_unavailable',
            details: {
                dependency: 'platform-secret',
                manualPath: 'Configure the platform secret ring',
            },
        })
        expect([...world.proofs.values()][0]!.status).toBe('issued')
    })
})
