/* eslint-disable @typescript-eslint/unbound-method -- vitest mock method references */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import { AccessPolicy } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import type { AuthzOptions } from '@deployer/nest-effect/authz'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import { PlatformMetricsController } from '../controllers/platform-metrics.controller'
import { authorizePlatformMetrics } from './platform-metrics.access-check'
import { PlatformMetricsService } from '../services/platform-metrics/platform-metrics.service'

import type { Response } from 'express'

const session = {
    user: { id: 'user-1', role: 'viewer', email: 'viewer@example.com' },
    session: { id: 'session-1' },
}

function policy(permissions: readonly string[]): AuthzOptions {
    return {
        mode: 'enforce',
        store: {
            capabilities: () =>
                Promise.resolve({
                    permissions: [...permissions] as never,
                    sources: ['spec'],
                }),
        },
    }
}

function summarize(
    sessionValue: unknown,
    permissions: readonly string[]
): Promise<'ok' | 'unauthenticated' | 'forbidden'> {
    return Effect.runPromise(
        authorizePlatformMetrics(new Headers()).pipe(
            Effect.provideService(SessionResolver, {
                resolve: () => Effect.succeed(sessionValue),
            } as never),
            Effect.provideService(AccessPolicy, policy(permissions))
        )
    )
}

const summary: PlatformOperationalSummary = {
    deployments: {
        total: 0,
        byStatus: {
            pending: 0,
            awaiting_approval: 0,
            queued: 0,
            building: 0,
            deploying: 0,
            success: 0,
            failed: 0,
            cancelled: 0,
        },
    },
    queue: { ready: 0, running: 0, dead: 0 },
    inventory: { services: 0, projects: 0, groups: 0 },
    fleet: {
        registry: { active: 0, suspect: 0, draining: 0, revoked: 0 },
        engine: { active: 0, down: 0, managers: 0, workers: 0 },
    },
    backups: null,
    certificates: null,
    apiTokens: null,
    slo: null,
    alerts: [],
    notChecked: ['backups', 'certificates', 'apiTokens', 'slo'],
    denied: [],
    generatedAt: '2026-06-01T12:00:00.000Z',
}

function response(): Response {
    const res = {} as Response
    res.status = vi.fn(() => res) as never
    res.type = vi.fn(() => res) as never
    res.setHeader = vi.fn(() => res) as never
    return res
}

function controller(sessionValue: unknown, permissions: readonly string[]) {
    const metrics = {
        snapshot: () => Effect.succeed(summary),
    } as never
    const host = {
        runUnwrapped: (effect: Effect.Effect<unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(SessionResolver, {
                        resolve: () => Effect.succeed(sessionValue),
                    } as never),
                    Effect.provideService(AccessPolicy, policy(permissions)),
                    Effect.provideService(PlatformMetricsService, metrics)
                )
            ),
    } as unknown as EffectHostShape
    return new PlatformMetricsController(host)
}

describe('the /metrics gate', () => {
    it('refuses an anonymous caller', async () => {
        await expect(summarize(null, ['analytics:read'])).resolves.toBe(
            'unauthenticated'
        )
        await expect(summarize(session, [])).resolves.toBe('forbidden')
    })

    it('passes a caller with analytics:read', async () => {
        await expect(summarize(session, ['analytics:read'])).resolves.toBe('ok')
    })
})

describe('the /metrics controller', () => {
    it('answers 401 without a session and never composes the summary', async () => {
        const res = response()
        const body = await controller(null, []).metrics({}, res)

        expect(res.status).toHaveBeenCalledWith(401)
        expect(res.setHeader).toHaveBeenCalledWith('WWW-Authenticate', 'Bearer')
        expect(body).toContain('a session or API key is required')
        expect(body).not.toContain('deployer_platform_source_checked')
    })

    it('answers 403 when the caller lacks analytics:read', async () => {
        const res = response()
        const body = await controller(session, []).metrics({}, res)

        expect(res.status).toHaveBeenCalledWith(403)
        expect(body).toContain('analytics:read is required')
    })

    it('answers 200 with the exposition format for an authorised caller', async () => {
        const res = response()
        const body = await controller(session, ['analytics:read']).metrics(
            {},
            res
        )

        expect(res.status).toHaveBeenCalledWith(200)
        expect(res.type).toHaveBeenCalledWith(
            'text/plain; version=0.0.4; charset=utf-8'
        )
        expect(body).toContain(
            'deployer_platform_summary_generated_timestamp_seconds'
        )
        expect(body.endsWith('\n')).toBe(true)
    })
})
