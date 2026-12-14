import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import { BuildsService } from '../services/builds.service'

import { BuildsController } from './builds.controller'

const PROJECT = '22222222-2222-4222-8222-222222222222'

const CREDENTIAL = {
    id: '11111111-1111-4111-8111-111111111111',
    projectId: PROJECT,
    name: 'GHCR',
    host: 'ghcr.io',
    username: 'deployer',
    hasPassword: true,
    isActive: true,
    lastUsedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const builds = {
        attempts: vi.fn(() =>
            Effect.succeed({
                attempts: [],
                nextCursor: null,
                hasMore: false,
                generatedAt: '2026-12-13T10:00:00.000Z',
            })
        ),
        registryCredentials: vi.fn(() =>
            Effect.succeed({ credentials: [CREDENTIAL] })
        ),
        saveRegistryCredential: vi.fn(() => Effect.succeed(CREDENTIAL)),
        registryGc: vi.fn(() =>
            Effect.succeed({
                dryRun: true,
                candidates: [],
                deleted: [],
                refused: [],
                reclaimedBytes: null,
                registryError: null,
                completedAt: '2026-12-13T10:00:00.000Z',
            })
        ),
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
        }).pipe(Context.add(BuildsService, builds as never)),
    }
    return { builds, context }
}

const controller = new BuildsController()

describe('builds controller access', () => {
    it('refuses an anonymous caller with 401', async () => {
        const { builds, context } = makeWorld(null)

        await expect(
            call(
                controller.registryCredentials(),
                {
                    query: { projectId: PROJECT },
                },
                { context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(builds.registryCredentials).not.toHaveBeenCalled()
    })

    it('lets an authenticated viewer read the registry credentials', async () => {
        const { builds, context } = makeWorld('viewer')

        await expect(
            call(
                controller.registryCredentials(),
                {
                    query: { projectId: PROJECT },
                },
                { context }
            )
        ).resolves.toEqual({ credentials: [CREDENTIAL] })
        expect(builds.registryCredentials).toHaveBeenCalledWith(PROJECT)
    })

    it('forwards the save body unchanged to the service', async () => {
        const { builds, context } = makeWorld('viewer')
        const body = {
            projectId: PROJECT,
            name: 'GHCR',
            host: 'ghcr.io',
            username: 'deployer',
            password: 'token',
        }

        await expect(
            call(controller.saveRegistryCredential(), body, { context })
        ).resolves.toMatchObject({ host: 'ghcr.io' })
        expect(builds.saveRegistryCredential).toHaveBeenCalledWith(body)
    })

    it('forwards a dry-run GC body unchanged', async () => {
        const { builds, context } = makeWorld('operator')
        const body = {
            projectId: PROJECT,
            dryRun: true,
            keepLast: 5,
            olderThanDays: null,
        }

        await expect(
            call(controller.registryGc(), body, { context })
        ).resolves.toMatchObject({ dryRun: true })
        expect(builds.registryGc).toHaveBeenCalledWith(body)
    })
})
