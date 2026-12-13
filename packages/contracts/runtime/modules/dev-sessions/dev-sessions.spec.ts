import { describe, expect, it } from 'vitest'

import {
    DEV_SESSION_HEARTBEAT_TIMEOUT_MS,
    DEV_SESSION_TOKEN_TTL_MS,
    DEV_SESSION_TTL_MS,
    devEnvironmentKindSchema,
    devSessionRefusalCodeSchema,
    devSessionRefusalSchema,
    devSessionSchema,
    devSessionStateSchema,
    heartbeatDevSessionRequestSchema,
    setServiceEnvironmentCapabilityRequestSchema,
    startDevSessionResponseSchema,
} from './schemas'

const sessionView = {
    id: 'session-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    environment: 'development',
    environmentSuffix: 'dev-1',
    imageTag: 'app:latest',
    workloadRef: 'container-1',
    state: 'running',
    subjectUserId: 'user-1',
    tokenId: 'token-1',
    tokenExpiresAt: '2026-12-13T10:15:00.000Z',
    startedAt: '2026-12-13T10:00:00.000Z',
    lastHeartbeatAt: '2026-12-13T10:05:00.000Z',
    expiresAt: '2026-12-13T14:00:00.000Z',
    stoppedAt: null,
    stopReason: null,
    createdAt: '2026-12-13T10:00:00.000Z',
    updatedAt: '2026-12-13T10:05:00.000Z',
    logTail: ['started'],
} as const

describe('dev session public view', () => {
    it('strips token material from a DB-row-shaped input', () => {
        const parsed = devSessionSchema.parse({
            ...sessionView,
            token: 'plaintext-token',
            tokenHash: 'hashed-token',
        })

        expect(parsed).not.toHaveProperty('token')
        expect(parsed).not.toHaveProperty('tokenHash')
        expect('token' in parsed).toBe(false)
        expect('tokenHash' in parsed).toBe(false)
        expect(parsed.id).toBe('session-1')
    })

    it('pins the exact lifecycle states and the development environment', () => {
        for (const state of [
            'requested',
            'provisioning',
            'running',
            'degraded',
            'stopping',
            'stopped',
            'expired',
            'failed',
        ]) {
            expect(devSessionStateSchema.parse(state)).toBe(state)
        }
        expect(devSessionStateSchema.safeParse('paused').success).toBe(false)
        expect(
            devSessionSchema.safeParse({
                ...sessionView,
                environment: 'production',
            }).success
        ).toBe(false)
        for (const kind of ['production', 'preview', 'development', 'custom']) {
            expect(devEnvironmentKindSchema.parse(kind)).toBe(kind)
        }
    })
})

describe('dev session refusal codes', () => {
    it('accepts exactly the nine pinned codes', () => {
        for (const code of [
            'dev_sessions_unsupported',
            'development_not_enabled',
            'environment_forbids_deployment',
            'environment_not_found',
            'dev_session_not_found',
            'dev_session_token_expired',
            'dev_session_token_revoked',
            'service_not_found',
            'dev_session_provisioning_failed',
        ]) {
            expect(devSessionRefusalCodeSchema.parse(code)).toBe(code)
        }
        expect(devSessionRefusalCodeSchema.safeParse('nope').success).toBe(
            false
        )
    })

    it('carries a reason, including for dev_sessions_unsupported', () => {
        expect(
            devSessionRefusalSchema.parse({
                code: 'dev_sessions_unsupported',
                reason: 'this node has no exec path',
            })
        ).toEqual({
            code: 'dev_sessions_unsupported',
            reason: 'this node has no exec path',
        })
        expect(
            devSessionRefusalSchema.safeParse({
                code: 'dev_sessions_unsupported',
            }).success
        ).toBe(false)
        expect(
            devSessionRefusalSchema.parse({
                code: 'dev_session_provisioning_failed',
                reason: 'image pull failed: registry unreachable',
            }).reason
        ).toBe('image pull failed: registry unreachable')
    })
})

describe('capability defaults are deny-shaped', () => {
    it('defaults every flag to false on the set request', () => {
        const parsed = setServiceEnvironmentCapabilityRequestSchema.parse({
            serviceId: 'service-1',
            environment: 'development',
            kind: 'development',
        })

        expect(parsed).toMatchObject({
            enabled: false,
            allowDeployment: false,
            allowPreview: false,
            allowDevSession: false,
        })
    })
})

describe('start response token', () => {
    it('is nullable, and null with alreadyRunning for a live session', () => {
        const issued = startDevSessionResponseSchema.parse({
            session: sessionView,
            token: 'plaintext-token',
            tokenExpiresAt: sessionView.tokenExpiresAt,
            alreadyRunning: false,
        })
        expect(issued.token).toBe('plaintext-token')
        expect(issued.session).not.toHaveProperty('tokenHash')

        const existing = startDevSessionResponseSchema.parse({
            session: sessionView,
            token: null,
            tokenExpiresAt: sessionView.tokenExpiresAt,
            alreadyRunning: true,
        })
        expect(existing.token).toBeNull()
        expect(existing.alreadyRunning).toBe(true)
    })
})

describe('heartbeat request', () => {
    it('requires the presented token and rejects a tokenHash field', () => {
        expect(
            heartbeatDevSessionRequestSchema.parse({
                sessionId: 'session-1',
                token: 'plaintext-token',
            }).token
        ).toBe('plaintext-token')
        expect(
            heartbeatDevSessionRequestSchema.safeParse({
                sessionId: 'session-1',
                tokenHash: 'hashed-token',
            }).success
        ).toBe(false)
    })
})

describe('TTL constants', () => {
    it('pins token, session and heartbeat timings', () => {
        expect(DEV_SESSION_TOKEN_TTL_MS).toBe(15 * 60 * 1000)
        expect(DEV_SESSION_TTL_MS).toBe(4 * 60 * 60 * 1000)
        expect(DEV_SESSION_HEARTBEAT_TIMEOUT_MS).toBe(90 * 1000)
    })
})
