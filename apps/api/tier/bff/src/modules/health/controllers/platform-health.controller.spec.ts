import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlatformHealthView } from '@deployer/bff-contracts'
import { DEPLOYER_VERSION } from '@deployer/shared/core/utils/deployer-version/deployer-version'

import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import { PlatformHealthService } from '../services/platform-health.service'

import {
    PlatformHealthController,
    PlatformHealthProbeController,
} from './platform-health.controller'
import { PlatformStatusController } from './platform-status.controller'

import type { Response } from 'express'

const VIEW: PlatformHealthView = {
    state: 'degraded',
    convergedAt: null,
    services: [
        {
            name: 'svc-health',
            healthy: false,
            required: true,
            url: 'http://svc-health.internal/health/ready',
            reason: 'not ready (starting or a dependency is down)',
            latencyMs: 12,
        },
    ],
    ingress: {
        public: { url: 'https://api.example.com', edge: 'traefik' },
        private: { url: 'http://svc-bff.internal' },
    },
    engine: { docker: '27.0.0', swarm: 'active', managers: 1, nodes: 2 },
    mode: 'production',
    artifacts: [
        {
            name: 'bff',
            reference: 'registry.example.com/bff:1',
            source: 'registry',
            version: '1.0.0',
            digest: 'sha256:abc',
            present: true,
            pinned: true,
        },
    ],
    generatedAt: '2026-10-09T00:00:00.000Z',
}

const PUBLIC_KEYS = ['checkedAt', 'commit', 'status', 'version']
const ROLLUP_ONLY = [
    'services',
    'ingress',
    'engine',
    'mode',
    'artifacts',
    'convergedAt',
    'generatedAt',
    'state',
] as const

function expectPublicStatus(body: unknown) {
    expect(body).toBeTypeOf('object')
    expect(body).not.toBeNull()
    const record = body as Record<string, unknown>
    expect(Object.keys(record).sort()).toEqual(PUBLIC_KEYS)
    for (const forbidden of ROLLUP_ONLY) {
        expect(record).not.toHaveProperty(forbidden)
    }
    return record
}

function makeWorld(role: string | null) {
    const getHealth = vi.fn(() => Effect.succeed(VIEW))
    const health = { getHealth } as unknown as PlatformHealthService['Service']
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(PlatformHealthService, health)),
    }
    return { getHealth, context }
}

const statusController = new PlatformStatusController()
const rollupController = new PlatformHealthController()

describe('public platform status (oRPC)', () => {
    beforeEach(() => {
        process.env.DEPLOYER_BUILD_COMMIT = '  abc1234  '
        delete process.env.GIT_COMMIT
    })

    afterEach(() => {
        delete process.env.DEPLOYER_BUILD_COMMIT
        delete process.env.GIT_COMMIT
    })

    it('answers an anonymous caller with exactly the four public fields', async () => {
        const { getHealth, context } = makeWorld(null)

        const result = await call(statusController.status(), {}, { context })

        const record = expectPublicStatus(result)
        expect(record).toEqual({
            status: 'degraded',
            version: DEPLOYER_VERSION,
            commit: 'abc1234',
            checkedAt: '2026-10-09T00:00:00.000Z',
        })
        expect(getHealth).toHaveBeenCalledOnce()
    })

    it('reports commit null (never fabricated) when no build stamp exists', async () => {
        delete process.env.DEPLOYER_BUILD_COMMIT
        process.env.GIT_COMMIT = '   '
        const { context } = makeWorld(null)

        const result = await call(statusController.status(), {}, { context })

        expect(expectPublicStatus(result).commit).toBeNull()
    })

    it('refuses the full roll-up to an anonymous caller with 401', async () => {
        const { getHealth, context } = makeWorld(null)

        await expect(
            call(rollupController.health(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(getHealth).not.toHaveBeenCalled()
    })

    it('keeps the full roll-up for a signed-in operator', async () => {
        const { getHealth, context } = makeWorld('viewer')

        const result = await call(rollupController.health(), {}, { context })

        expect(result).toEqual(VIEW)
        expect(result.services[0]?.url).toContain('svc-health.internal')
        expect(getHealth).toHaveBeenCalledOnce()
    })
})

describe('public platform status (plain HTTP probes)', () => {
    beforeEach(() => {
        process.env.DEPLOYER_BUILD_COMMIT = 'abc1234'
        delete process.env.GIT_COMMIT
    })

    afterEach(() => {
        delete process.env.DEPLOYER_BUILD_COMMIT
        delete process.env.GIT_COMMIT
    })

    function probe(state: PlatformHealthView['state'] = 'degraded') {
        const view = { ...VIEW, state }
        const service = {
            getHealth: () => Effect.succeed(view),
        } as unknown as ConstructorParameters<
            typeof PlatformHealthProbeController
        >[0]
        return { controller: new PlatformHealthProbeController(service), view }
    }

    it('GET platform and GET status return only the public shape', async () => {
        const { controller } = probe()

        expectPublicStatus(await controller.platform())
        expectPublicStatus(await controller.status())
    })

    it('GET platform/ready is 503 with only the public shape when not healthy', async () => {
        const { controller } = probe('degraded')
        const response = {
            status: vi.fn(),
        } as unknown as Response

        const body = await controller.ready(response)

        expect(response.status).toHaveBeenCalledWith(503)
        expectPublicStatus(body)
    })

    it('GET platform/ready stays public and 200-shaped body when healthy', async () => {
        const { controller } = probe('healthy')
        const response = {
            status: vi.fn(),
        } as unknown as Response

        const body = await controller.ready(response)

        expect(response.status).not.toHaveBeenCalled()
        const record = expectPublicStatus(body)
        expect(record.status).toBe('healthy')
    })
})
