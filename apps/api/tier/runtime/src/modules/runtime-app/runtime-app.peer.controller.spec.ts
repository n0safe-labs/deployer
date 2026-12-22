import '@orpc/effect/extensions/effect'

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import {
    derivePeerKeyMaterial,
    parsePeerAssertionClaims,
    signPeerAssertion,
    type PeerAssertionInput,
} from '@deployer/runtime-app-contracts/modules/peer/index'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppPeerAudienceRow,
    RuntimeAppPeerGrantRow,
    RuntimeAppPeerKeyInsert,
    RuntimeAppPeerKeyRow,
    RuntimeAppPeerKeyStatus,
    RuntimeAppPeerRevocationRow,
} from '@deployer/schema/global/runtime/runtime-app-peer'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppPeerController } from './runtime-app.peer.controller'
import {
    RuntimeAppPeerRepository,
    type RuntimeAppPeerGrantLookup,
    type RuntimeAppPeerRepositoryShape,
    type RuntimeAppPeerRevocationLookup,
} from './runtime-app.peer.repository'
import { RuntimeAppPeerService } from './runtime-app.peer.service'

const SECRET = 'test-platform-secret'
const NOW = new Date()
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)
const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = 'prj_1'
const ENV_ID = '00000000-0000-4000-8000-000000000002'
const SOURCE = 'svc_source'
const TARGET = 'svc_target'
const GRANT_ID = '11111111-1111-4111-8111-111111111111'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_source',
    serviceId: SOURCE,
    deploymentId: 'dep_source',
    node: 'node_a',
    projectId: PROJECT,
    organizationId: ORG,
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function grantFixture(
    overrides: Partial<RuntimeAppPeerGrantRow> = {}
): RuntimeAppPeerGrantRow {
    return {
        id: GRANT_ID,
        organizationId: ORG,
        projectId: null,
        environmentId: null,
        sourceServiceId: SOURCE,
        targetServiceId: TARGET,
        allowedScopes: ['peer.read', 'peer.write'],
        allowedAudiences: ['peer', 'billing'],
        status: 'active',
        enabled: true,
        expiresAt: null,
        createdBy: 'user-1',
        reason: 'test',
        revision: 1,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

type FakeState = {
    grants: RuntimeAppPeerGrantRow[]
    keys: RuntimeAppPeerKeyRow[]
    audiences: RuntimeAppPeerAudienceRow[]
    revocations: RuntimeAppPeerRevocationRow[]
    audits: RuntimeAppAuditEventInsert[]
}

function fakeState(): FakeState {
    return {
        grants: [grantFixture()],
        keys: [],
        audiences: [
            {
                id: 'aud_1',
                grantId: GRANT_ID,
                audience: 'peer',
                createdAt: NOW,
            },
            {
                id: 'aud_2',
                grantId: GRANT_ID,
                audience: 'billing',
                createdAt: NOW,
            },
        ],
        revocations: [],
        audits: [],
    }
}

function fakeRepository(fake: FakeState): RuntimeAppPeerRepositoryShape {
    const matches = (
        grant: RuntimeAppPeerGrantRow,
        input: RuntimeAppPeerGrantLookup
    ) =>
        grant.organizationId === input.organizationId &&
        grant.sourceServiceId === input.sourceServiceId &&
        grant.targetServiceId === input.targetServiceId &&
        (grant.projectId === null || grant.projectId === input.projectId) &&
        (grant.environmentId === null ||
            grant.environmentId === input.environmentId)

    return {
        findGrant: async (input) => {
            await Promise.resolve()
            const candidates = fake.grants
                .filter((grant) => matches(grant, input))
                .sort((left, right) => {
                    const active =
                        Number(right.status === 'active') -
                        Number(left.status === 'active')
                    if (active !== 0) return active
                    const env =
                        Number(right.environmentId !== null) -
                        Number(left.environmentId !== null)
                    if (env !== 0) return env
                    return (
                        Number(right.projectId !== null) -
                        Number(left.projectId !== null)
                    )
                })
            return candidates[0] ?? null
        },
        findGrantById: async (organizationId, grantId) => {
            await Promise.resolve()
            return (
                fake.grants.find(
                    (grant) =>
                        grant.id === grantId &&
                        grant.organizationId === organizationId
                ) ?? null
            )
        },
        grantAudiences: async (grantId) => {
            await Promise.resolve()
            return fake.audiences
                .filter((row) => row.grantId === grantId)
                .map((row) => row.audience)
        },
        keysForGrant: async (grantId) => {
            await Promise.resolve()
            return fake.keys
                .filter((key) => key.grantId === grantId)
                .sort((left, right) => right.generation - left.generation)
        },
        findKeyByKeyId: async (organizationId, keyId) => {
            await Promise.resolve()
            return (
                fake.keys.find(
                    (key) =>
                        key.keyId === keyId &&
                        key.organizationId === organizationId
                ) ?? null
            )
        },
        insertKey: async (input: RuntimeAppPeerKeyInsert) => {
            await Promise.resolve()
            const row: RuntimeAppPeerKeyRow = {
                id: input.id ?? randomUUID(),
                organizationId: input.organizationId,
                grantId: input.grantId,
                sourceServiceId: input.sourceServiceId,
                targetServiceId: input.targetServiceId,
                keyId: input.keyId,
                keyHash: input.keyHash,
                algorithm: input.algorithm ?? 'hmac-sha256',
                status: input.status ?? 'active',
                generation: input.generation ?? 1,
                notBefore: input.notBefore ?? NOW,
                expiresAt: input.expiresAt ?? null,
                metadata: input.metadata ?? null,
                createdAt: input.createdAt ?? NOW,
                updatedAt: input.updatedAt ?? NOW,
            }
            fake.keys.push(row)
            return row
        },
        updateKeyStatus: async (
            keyId: string,
            status: RuntimeAppPeerKeyStatus
        ) => {
            await Promise.resolve()
            const index = fake.keys.findIndex((key) => key.keyId === keyId)
            const current = fake.keys[index]
            if (current !== undefined) {
                fake.keys[index] = { ...current, status }
            }
        },
        isRevoked: async (input: RuntimeAppPeerRevocationLookup) => {
            await Promise.resolve()
            return fake.revocations.some((row) => {
                if (row.organizationId !== input.organizationId) return false
                if (
                    row.credentialJti !== null &&
                    row.credentialJti === input.jti
                ) {
                    return true
                }
                if (row.keyId !== null && row.keyId === input.keyId) return true
                if (
                    row.grantId === input.grantId &&
                    row.keyId === null &&
                    row.credentialJti === null &&
                    row.serviceId === null &&
                    row.deploymentId === null
                ) {
                    return true
                }
                if (
                    row.serviceId !== null &&
                    (row.serviceId === input.sourceServiceId ||
                        row.serviceId === input.targetServiceId)
                ) {
                    return true
                }
                return (
                    row.deploymentId !== null &&
                    row.deploymentId === input.deploymentId
                )
            })
        },
        recordAudit: async (event) => {
            await Promise.resolve()
            fake.audits.push(event)
        },
    }
}

function token(
    overrides: Partial<WorkloadAssertionInput> = {},
    nowSeconds = NOW_SECONDS
): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        nowSeconds
    )
}

function contextWith(options: {
    readonly token: string
    readonly repository: RuntimeAppPeerRepositoryShape
    readonly now?: Date
    readonly secrets?: readonly string[]
}) {
    const headers = new Headers()
    headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    const now = options.now ?? NOW
    return {
        request: new Request('http://runtime.test/app/v1/runtime/peer', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed(options.secrets ?? [SECRET]),
                }),
                Context.add(RuntimeAppPeerRepository, options.repository),
                Context.add(
                    RuntimeAppPeerService,
                    new RuntimeAppPeerService.live({ now: () => now })
                )
            )
        ),
    }
}

const controller = new RuntimeAppPeerController()

async function mint(
    fake: FakeState,
    body: {
        audience: string
        targetServiceId: string
        scopes: string[]
        ttlSeconds?: number
    } = {
        audience: 'peer',
        targetServiceId: TARGET,
        scopes: ['peer.read'],
    }
) {
    return callProcedure<{
        assertion: string
        audience: string
        sourceServiceId: string
        targetServiceId: string
        expiresAt: string
        keyId: string
        keyGeneration: number
    }>(
        controller.assertion(),
        body,
        contextWith({
            token: token(),
            repository: fakeRepository(fake),
        })
    )
}

describe('RuntimeAppPeerController peer assertion mint/verify', () => {
    it('mints and verifies a peer assertion, audits both ends and stores no plaintext secret', async () => {
        const fake = fakeState()
        const minted = await mint(fake)

        expect(minted).toMatchObject({
            audience: 'peer',
            sourceServiceId: SOURCE,
            targetServiceId: TARGET,
            keyGeneration: 1,
        })
        expect(minted.assertion.split('.')).toHaveLength(2)
        expect(fake.keys).toHaveLength(1)
        expect(fake.keys[0]).toMatchObject({
            organizationId: ORG,
            grantId: GRANT_ID,
            sourceServiceId: SOURCE,
            targetServiceId: TARGET,
            status: 'active',
            generation: 1,
        })
        expect(fake.keys[0]?.keyHash).toHaveLength(64)
        expect(fake.audits).toContainEqual(
            expect.objectContaining({
                action: 'auth.peer.assert',
                outcome: 'allowed',
                organizationId: ORG,
                workloadId: 'wl_source',
                requestId: 'req_1',
                traceparent: TRACEPARENT,
            })
        )
        expect(JSON.stringify(fake.audits)).not.toContain(minted.assertion)
        expect(JSON.stringify(fake.audits)).not.toContain(SECRET)
        expect(JSON.stringify(fake.keys)).not.toContain(SECRET)

        const verified = await callProcedure<{
            verified: boolean
            sourceServiceId: string
            targetServiceId: string
            scopes: string[]
            organizationId: string
        }>(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: token({
                    serviceId: TARGET,
                    sub: 'wl_target',
                    deploymentId: 'dep_target',
                }),
                repository: fakeRepository(fake),
            })
        )
        expect(verified).toMatchObject({
            verified: true,
            sourceServiceId: SOURCE,
            targetServiceId: TARGET,
            organizationId: ORG,
            scopes: ['peer.read'],
        })
        expect(JSON.stringify(verified)).not.toContain(minted.assertion)
        expect(fake.audits).toContainEqual(
            expect.objectContaining({
                action: 'auth.peer.verify',
                outcome: 'allowed',
                organizationId: ORG,
                workloadId: 'wl_target',
            })
        )
    })

    it('rejects a forged assertion with 401 signature_invalid and audits denial', async () => {
        const fake = fakeState()
        const minted = await mint(fake)
        const [payload, signature] = minted.assertion.split('.')
        const last = signature?.at(-1) ?? ''
        const forged = `${payload ?? ''}.${(signature ?? '').slice(0, -1)}${last === 'A' ? 'B' : 'A'}`
        const error = await callProcedure(
            controller.verify(),
            { assertion: forged, audience: 'peer' },
            contextWith({
                token: token({ serviceId: TARGET, sub: 'wl_target' }),
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'signature_invalid',
                requestId: 'req_1',
                details: { reason: 'signature_invalid' },
            },
        })
        expect(JSON.stringify(error)).not.toContain(SECRET)
        expect(JSON.stringify(error)).not.toContain(forged)
        expect(fake.audits).toContainEqual(
            expect.objectContaining({
                action: 'auth.peer.verify',
                outcome: 'denied',
                reason: 'signature_invalid',
            })
        )
    })

    it('rejects malformed, expired and wrong-audience assertions', async () => {
        const fake = fakeState()
        const minted = await mint(fake)
        const targetToken = token({ serviceId: TARGET, sub: 'wl_target' })

        const malformed = await callProcedure(
            controller.verify(),
            { assertion: 'not-a-token', audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(malformed).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'malformed' },
        })

        const wrongAudience = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'billing' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(wrongAudience).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'wrong_audience' },
        })

        const expired = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
                now: new Date(NOW.getTime() + 61_000),
            })
        ).catch((cause: unknown) => cause)
        expect(expired).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'expired' },
        })

        const mintWrongAudience = await callProcedure(
            controller.assertion(),
            {
                audience: 'other',
                targetServiceId: TARGET,
                scopes: ['peer.read'],
            },
            contextWith({
                token: token(),
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(mintWrongAudience).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'wrong_audience' },
        })

        const mintScope = await callProcedure(
            controller.assertion(),
            {
                audience: 'peer',
                targetServiceId: TARGET,
                scopes: ['peer.admin'],
            },
            contextWith({
                token: token(),
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(mintScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'scope_not_granted' },
        })
    })

    it('keeps an old active key valid through its overlap expiry, then rejects expired, retired and revoked keys', async () => {
        const fake = fakeState()
        const minted = await mint(fake)
        const targetToken = token({ serviceId: TARGET, sub: 'wl_target' })
        const key = fake.keys[0]
        if (key === undefined) throw new Error('key missing')

        key.expiresAt = new Date(NOW.getTime() + 2_000)
        const beforeExpiry = await callProcedure<{ verified: boolean }>(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
                now: new Date(NOW.getTime() + 1_000),
            })
        )
        expect(beforeExpiry.verified).toBe(true)

        const afterExpiry = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
                now: new Date(NOW.getTime() + 3_000),
            })
        ).catch((cause: unknown) => cause)
        expect(afterExpiry).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_expired' },
        })

        key.expiresAt = null
        key.status = 'retired'
        const retired = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(retired).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_retired' },
        })

        key.status = 'revoked'
        const revoked = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetToken,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(revoked).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_revoked' },
        })
    })

    it('rejects not-yet-valid, unknown key, revoked key/grant/jti and scope escalation', async () => {
        const fake = fakeState()
        const minted = await mint(fake)
        const decoded = parsePeerAssertionClaims(minted.assertion)
        if (decoded === null) throw new Error('claims missing')
        const baseSignInput: PeerAssertionInput = {
            aud: decoded.aud,
            sourceServiceId: decoded.sourceServiceId,
            targetServiceId: decoded.targetServiceId,
            organizationId: decoded.organizationId,
            projectId: decoded.projectId,
            environmentId: decoded.environmentId,
            environment: decoded.environment,
            deploymentId: decoded.deploymentId,
            workloadId: decoded.workloadId,
            scopes: decoded.scopes,
            jti: decoded.jti,
            requestId: decoded.requestId,
            traceparent: decoded.traceparent,
            keyId: decoded.keyId,
            keyGeneration: decoded.keyGeneration,
        }
        const material = derivePeerKeyMaterial(
            SECRET,
            minted.keyId,
            minted.keyGeneration
        )
        const sign = (
            overrides: Partial<PeerAssertionInput>,
            nowSeconds = NOW_SECONDS
        ) =>
            signPeerAssertion(
                material,
                { ...baseSignInput, ...overrides },
                nowSeconds
            )
        const targetToken = token({ serviceId: TARGET, sub: 'wl_target' })
        const verifyWith = (
            assertion: string,
            options: {
                readonly now?: Date
                readonly inputAudience?: string
            } = {}
        ) =>
            callProcedure(
                controller.verify(),
                {
                    assertion,
                    audience: options.inputAudience ?? 'peer',
                },
                contextWith({
                    token: targetToken,
                    repository: fakeRepository(fake),
                    ...(options.now === undefined ? {} : { now: options.now }),
                })
            ).catch((cause: unknown) => cause)

        const future = sign({}, NOW_SECONDS + 30)
        expect(await verifyWith(future)).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'not_yet_valid' },
        })

        const unknownToken = signPeerAssertion(
            material,
            { ...baseSignInput, keyId: 'pk_unknown' },
            NOW_SECONDS
        )
        expect(await verifyWith(unknownToken)).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_unknown' },
        })

        const wrongGeneration = sign({
            keyGeneration: baseSignInput.keyGeneration + 1,
        })
        expect(await verifyWith(wrongGeneration)).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_generation_mismatch' },
        })

        const scopeEscalated = sign({ scopes: ['peer.admin'] })
        expect(await verifyWith(scopeEscalated)).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'scope_not_granted' },
        })

        const sourceMismatch = sign({ sourceServiceId: 'svc_other' })
        expect(await verifyWith(sourceMismatch)).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'source_mismatch' },
        })

        const sourceTargetConflict = sign({ sourceServiceId: TARGET })
        expect(await verifyWith(sourceTargetConflict)).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'source_target_conflict' },
        })

        const targetMismatchToken = token({
            serviceId: 'svc_other_target',
            sub: 'wl_other',
        })
        const targetMismatch = await callProcedure(
            controller.verify(),
            { assertion: minted.assertion, audience: 'peer' },
            contextWith({
                token: targetMismatchToken,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(targetMismatch).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'target_mismatch' },
        })

        const key = fake.keys[0]
        if (key === undefined) throw new Error('key missing')
        key.status = 'revoked'
        expect(await verifyWith(minted.assertion)).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401, reason: 'key_revoked' },
        })
        key.status = 'active'

        const claims = decoded
        fake.revocations.push({
            id: randomUUID(),
            organizationId: ORG,
            grantId: null,
            keyId: null,
            serviceId: null,
            deploymentId: null,
            credentialJti: claims.jti,
            revokedAt: NOW,
            revokedBy: 'user-1',
            reason: 'test',
            createdAt: NOW,
        })
        expect(await verifyWith(minted.assertion)).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'assertion_revoked' },
        })
        fake.revocations.length = 0

        fake.grants[0]!.status = 'revoked'
        expect(await verifyWith(minted.assertion)).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'grant_revoked' },
        })
    })

    it('enforces tenant isolation and secret-ring fail-closed behavior', async () => {
        const fake = fakeState()
        const otherOrg = token({ organizationId: 'org_other' })
        const error = await callProcedure(
            controller.assertion(),
            {
                audience: 'peer',
                targetServiceId: TARGET,
                scopes: ['peer.read'],
            },
            contextWith({
                token: otherOrg,
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, reason: 'grant_missing' },
        })
        expect(fake.audits).toContainEqual(
            expect.objectContaining({
                organizationId: 'org_other',
                action: 'auth.peer.assert',
                outcome: 'denied',
                reason: 'grant_missing',
            })
        )

        const unavailable = await callProcedure(
            controller.assertion(),
            {
                audience: 'peer',
                targetServiceId: TARGET,
                scopes: ['peer.read'],
            },
            contextWith({
                token: token(),
                repository: fakeRepository(fake),
                secrets: [],
            })
        ).catch((cause: unknown) => cause)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                details: { reason: 'platform_secret_unavailable' },
            },
        })

        const unauthenticated = await callProcedure(
            controller.assertion(),
            {
                audience: 'peer',
                targetServiceId: TARGET,
                scopes: ['peer.read'],
            },
            contextWith({
                token: 'not-a-workload-assertion',
                repository: fakeRepository(fake),
            })
        ).catch((cause: unknown) => cause)
        expect(unauthenticated).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })
    })
})
