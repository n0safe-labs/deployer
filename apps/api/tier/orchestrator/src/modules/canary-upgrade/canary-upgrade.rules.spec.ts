import { describe, expect, it } from 'vitest'

import {
    CANARY_PHASE_ORDER,
    assertAgentLastOrder,
    canonicalCanaryJson,
    createCanarySigningKey,
    planRolloutWaves,
    signReleaseTarget,
    signRollbackAuthorization,
    validateRolloutPlan,
    verifyReleaseTarget,
    verifyRollbackAuthorization,
    type CanaryReleaseTargetPayload,
} from './canary-upgrade.rules'

const NOW = new Date('2026-12-22T10:00:00.000Z')

const targetPayload = (
    overrides: Partial<CanaryReleaseTargetPayload> = {}
): CanaryReleaseTargetPayload => ({
    version: '2.0.0',
    channel: 'stable',
    manifestUrl: 'https://releases.example/2.0.0.json',
    manifestDigest: 'sha256:target',
    agentImage: 'registry.example/agent:2.0.0',
    agentDigest: 'sha256:agent',
    schemaGlobal: '0391',
    schemaLocal: 19,
    minAppVersion: '1.0.0',
    previousVersion: '1.0.0',
    rolloutId: 'rollout-1',
    issuedAt: '2026-12-22T09:00:00.000Z',
    expiresAt: '2026-12-22T12:00:00.000Z',
    ...overrides,
})

describe('canary upgrade rules', () => {
    it('generates an Ed25519 key usable as JWK and PEM', () => {
        const key = createCanarySigningKey('kid-1')
        expect(key.kid).toBe('kid-1')
        expect(key.publicKeyJwk.kty).toBe('OKP')
        expect(key.publicKeyJwk.crv).toBe('Ed25519')
        expect(key.privateKeyPem).toContain('BEGIN PRIVATE KEY')
        const signed = signReleaseTarget(targetPayload(), key)
        expect(verifyReleaseTarget(signed, { now: NOW })).toEqual({ ok: true })
    })

    it('signs a release target and refuses tampered or expired targets', () => {
        const key = createCanarySigningKey('kid-1')
        const signed = signReleaseTarget(targetPayload(), key)
        expect(signed.keyId).toBe('kid-1')
        expect(signed.publicKeyJwk).toBe(key.publicKeyJwk)
        expect(verifyReleaseTarget(signed, { now: NOW })).toEqual({ ok: true })

        const tampered = { ...signed, version: '9.9.9' }
        expect(verifyReleaseTarget(tampered, { now: NOW })).toMatchObject({
            ok: false,
            code: 'RELEASE_TARGET_SIGNATURE_INVALID',
        })

        const wrongKey = createCanarySigningKey('kid-2')
        const forged = { ...signed, publicKeyJwk: wrongKey.publicKeyJwk }
        expect(verifyReleaseTarget(forged, { now: NOW })).toMatchObject({
            ok: false,
            code: 'RELEASE_TARGET_SIGNATURE_INVALID',
        })

        expect(
            verifyReleaseTarget(signed, {
                now: new Date('2026-12-22T12:00:00.000Z'),
            })
        ).toMatchObject({ ok: false, code: 'RELEASE_TARGET_EXPIRED' })
    })

    it('signs a pre-authorized rollback and refuses tampered or expired authorizations', () => {
        const key = createCanarySigningKey('kid-1')
        const auth = signRollbackAuthorization(
            {
                rolloutId: 'rollout-1',
                previousVersion: '1.0.0',
                previousTarget: targetPayload({
                    version: '1.0.0',
                    rolloutId: 'rollout-old',
                }),
                authorizedAt: '2026-12-22T09:00:00.000Z',
                expiresAt: '2026-12-22T12:00:00.000Z',
            },
            key
        )
        expect(verifyRollbackAuthorization(auth, { now: NOW })).toEqual({
            ok: true,
        })

        const tampered = { ...auth, previousVersion: '0.0.0' }
        expect(
            verifyRollbackAuthorization(tampered, { now: NOW })
        ).toMatchObject({ ok: false, code: 'ROLLBACK_AUTH_INVALID' })

        const tamperedTarget = {
            ...auth,
            previousTarget: { ...auth.previousTarget, version: '0.9.0' },
        }
        expect(
            verifyRollbackAuthorization(tamperedTarget, { now: NOW })
        ).toMatchObject({ ok: false, code: 'ROLLBACK_AUTH_INVALID' })

        expect(
            verifyRollbackAuthorization(auth, {
                now: new Date('2026-12-22T12:00:00.000Z'),
            })
        ).toMatchObject({ ok: false, code: 'ROLLBACK_AUTH_EXPIRED' })
    })

    it('canonicalizes JSON regardless of key insertion order', () => {
        expect(canonicalCanaryJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
            canonicalCanaryJson({ a: { c: 3, d: 2 }, b: 1 })
        )
    })

    it('plans one canary first and remaining agents sorted', () => {
        expect(
            planRolloutWaves({
                agentIds: ['node-c', 'node-canary', 'node-a'],
                canaryNodeId: 'node-canary',
            })
        ).toEqual({
            canary: ['node-canary'],
            remaining: ['node-a', 'node-c'],
        })

        expect(
            planRolloutWaves({
                agentIds: ['node-only'],
                canaryNodeId: 'node-only',
            })
        ).toEqual({ canary: ['node-only'], remaining: [] })
    })

    it('validates duplicate, empty and missing-canary plans', () => {
        expect(
            validateRolloutPlan({
                agentIds: ['a', 'a'],
                canaryNodeId: 'a',
            })
        ).toMatchObject({ ok: false, code: 'DUPLICATE_AGENT_ID' })
        expect(
            validateRolloutPlan({ agentIds: [], canaryNodeId: 'a' })
        ).toMatchObject({ ok: false, code: 'EMPTY_AGENT_SET' })
        expect(
            validateRolloutPlan({
                agentIds: ['a', 'b'],
                canaryNodeId: 'c',
            })
        ).toMatchObject({ ok: false, code: 'CANARY_NOT_IN_AGENTS' })

        expect(() =>
            planRolloutWaves({ agentIds: ['a', 'a'], canaryNodeId: 'a' })
        ).toThrow(/listed more than once/)
        expect(() =>
            planRolloutWaves({ agentIds: [], canaryNodeId: 'a' })
        ).toThrow(/at least one agent/)
        expect(() =>
            planRolloutWaves({ agentIds: ['a'], canaryNodeId: 'b' })
        ).toThrow(/not one of the rollout agents/)
    })

    it('exposes the control-plane-first, agent-last phase order', () => {
        expect(CANARY_PHASE_ORDER).toEqual([
            'preflight',
            'control_plane',
            'canary_agent',
            'soak',
            'remaining_agents',
            'verify',
        ])
    })

    it('asserts agent-last event ordering', () => {
        const valid = [
            'rollout_prepared',
            'control_plane_rolling',
            'control_plane_applied',
            'canary_target_published',
            'soak_started',
            'soak_evaluated',
            'soak_passed',
            'remaining_targets_published',
            'succeeded',
        ]
        expect(() => {
            assertAgentLastOrder(valid)
        }).not.toThrow()
        expect(() => {
            assertAgentLastOrder(valid.map((kind) => ({ kind })))
        }).not.toThrow()

        expect(() => {
            assertAgentLastOrder([
                'rollout_prepared',
                'canary_target_published',
                'control_plane_applied',
            ])
        }).toThrow(/control_plane_applied must precede/)

        expect(() => {
            assertAgentLastOrder([
                'control_plane_applied',
                'canary_target_published',
                'remaining_targets_published',
                'soak_passed',
            ])
        }).toThrow(/soak_passed must precede/)

        expect(() => {
            assertAgentLastOrder([
                'control_plane_applied',
                'soak_passed',
                'remaining_targets_published',
            ])
        }).toThrow(/canary_target_published must precede/)
    })
})
