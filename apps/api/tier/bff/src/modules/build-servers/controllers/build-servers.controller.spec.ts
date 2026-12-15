/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { BuildServersService } from '../services/build-servers.service'

import { BuildServersController } from './build-servers.controller'

const VIEW = {
    configured: false,
    enabled: false,
    name: '',
    url: '',
    allowInsecure: false,
    concurrency: 1,
    fallbackPolicy: 'fail' as const,
    label: null,
    hasCaCertificate: false,
    hasClientCertificate: false,
    hasClientKey: false,
    configError: null,
    updatedAt: null,
}

const STATUS = {
    configured: false,
    enabled: false,
    name: null,
    label: null,
    url: null,
    allowInsecure: false,
    reachable: false,
    serverVersion: null,
    os: null,
    arch: null,
    containers: null,
    images: null,
    capacity: { concurrency: 0, inUse: 0, available: 0 },
    fallbackPolicy: 'fail' as const,
    registryConfigured: false,
    registryPrefix: null,
    lastError: null,
    checkedAt: null,
}

const BODY = {
    enabled: true,
    name: 'builder-1',
    url: 'https://build.example.com:2376',
    allowInsecure: false,
    concurrency: 2,
    fallbackPolicy: 'fail' as const,
    label: 'hetzner-1',
}

function makeWorld(role: string | null) {
    const buildServers = {
        get: vi.fn(() => Effect.succeed(VIEW)),
        update: vi.fn(() => Effect.succeed({ ...VIEW, ...BODY })),
        test: vi.fn(() =>
            Effect.succeed({
                reachable: true,
                serverVersion: '27.0.0',
                os: 'Ubuntu',
                arch: 'x86_64',
                containers: 1,
                images: 2,
                error: null,
                url: 'https://build.example.com:2376',
                testedAt: '2026-12-07T10:00:00.000Z',
            })
        ),
        status: vi.fn(() => Effect.succeed(STATUS)),
    }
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
        }).pipe(Context.add(BuildServersService, buildServers as never)),
    }
    return { buildServers, context }
}

const controller = new BuildServersController()

describe('build-server controller access', () => {
    it('lets any authenticated role read the redacted config and the status', async () => {
        const { buildServers, context } = makeWorld('viewer')

        await expect(call(controller.get(), {}, { context })).resolves.toEqual(
            VIEW
        )
        await expect(
            call(controller.status(), {}, { context })
        ).resolves.toEqual(STATUS)
        expect(buildServers.get).toHaveBeenCalledOnce()
        expect(buildServers.status).toHaveBeenCalledOnce()
    })

    it('refuses a viewer who tries to save or test and never reaches the service', async () => {
        const { buildServers, context } = makeWorld('viewer')

        await expect(
            call(controller.update(), BODY, { context })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('superAdmin, admin, operator'),
        })
        await expect(
            call(controller.test(), {}, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(buildServers.update).not.toHaveBeenCalled()
        expect(buildServers.test).not.toHaveBeenCalled()
    })

    it('lets an operator save and test, forwarding the exact body', async () => {
        const { buildServers, context } = makeWorld('operator')

        await expect(
            call(controller.update(), BODY, { context })
        ).resolves.toMatchObject({ name: 'builder-1' })
        await expect(
            call(controller.test(), {}, { context })
        ).resolves.toMatchObject({ reachable: true })
        expect(buildServers.update).toHaveBeenCalledWith(BODY)
        expect(buildServers.test).toHaveBeenCalledOnce()
    })

    it('refuses an anonymous caller with 401', async () => {
        const { buildServers, context } = makeWorld(null)

        await expect(
            call(controller.status(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(buildServers.status).not.toHaveBeenCalled()
    })
})
