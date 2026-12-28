import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { GitHubAppsController } from './github/controllers/github-account.controller'
import { GitlabAppsController } from './gitlab/controllers/gitlab-account.controller'

// The session is already resolved at the BFF boundary; only the role gate (SEC-002) is under test.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        return {
            ...actual,
            requireAuth: () => os.$context().middleware(({ next }) => next()),
        }
    }
)

const asRole = (role: string) => ({
    ...effectContext(
        Context.make(AccessPolicy, {
            store: {
                capabilities: () =>
                    Effect.succeed({ permissions: [], sources: [] }),
            },
            mode: 'off' as const,
        }).pipe(Context.add(CurrentActor, Actor.user('u1', role)))
    ),
    auth: {
        isLoggedIn: true,
        session: { id: 's1' },
        user: { id: 'u1', role },
    },
})

const call = (implementation: unknown, input: unknown, role: string) =>
    callProcedure(implementation, input, asRole(role))

const github = new GitHubAppsController()
const gitlab = new GitlabAppsController()

/** The credential-bearing procedures: a provider app stores a private key, a client secret and a webhook secret. */
const credentialCalls: [string, () => unknown, unknown][] = [
    ['github.list', () => github.list(), {}],
    [
        'github.create',
        () => github.create(),
        {
            name: 'app',
            appId: '1',
            clientId: 'c',
            clientSecret: 's',
            privateKey: 'k',
            webhookSecret: 'w',
        },
    ],
    [
        'github.update',
        () => github.update(),
        { params: { id: 'a1' }, body: { clientSecret: 's' } },
    ],
    ['github.delete', () => github.delete(), { params: { id: 'a1' } }],
    [
        'github.createFromPat',
        () => github.createFromPat(),
        { name: 'app', pat: 'p' },
    ],
    [
        'github.manifestCallback',
        () => github.manifestCallback(),
        { code: 'c', state: 's' },
    ],
    [
        'github.installCallback',
        () => github.installCallback(),
        { appName: 'app', installationId: '1', state: 's' },
    ],
    ['gitlab.list', () => gitlab.list(), {}],
    [
        'gitlab.create',
        () => gitlab.create(),
        { name: 'gl', url: 'https://gitlab.com', accessToken: 't' },
    ],
    ['gitlab.delete', () => gitlab.delete(), { params: { id: 'g1' } }],
]

describe('code provider authorization', () => {
    it.each(credentialCalls)(
        'refuses %s to a viewer (403)',
        async (_name, build, input) => {
            await expect(call(build(), input, 'viewer')).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it.each(credentialCalls)(
        'refuses %s to a developer (403)',
        async (_name, build, input) => {
            await expect(
                call(build(), input, 'developer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )
})
