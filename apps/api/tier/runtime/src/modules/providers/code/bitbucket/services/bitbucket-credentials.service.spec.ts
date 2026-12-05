import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DbShape } from '@deployer/effect-infra'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { BitbucketCredentials } from './bitbucket-credentials.service'

/**
 * The fake statement runner answers with the queued result of each successive
 * query; the service yields `RuntimeDb`, so the spec provides it in place of
 * the global database.
 */
const service = (results: unknown[][], failing = false) => {
    const database = {
        use: () =>
            failing
                ? Effect.fail(new Error('connection refused'))
                : Effect.succeed(results.shift() ?? []),
    } as unknown as DbShape<GlobalDatabase>
    const credentials = new BitbucketCredentials.live()
    return {
        forRepository: (repositoryUrl: string) =>
            credentials
                .forRepository(repositoryUrl)
                .pipe(
                    Effect.provideService(RuntimeDb, database as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                ),
    }
}

const accountRow = (overrides: Record<string, unknown> = {}) => [
    {
        workspace: 'acme',
        username: 'deploy-bot',
        authType: 'app_password',
        accessToken: 'app-password',
        isActive: true,
        ...overrides,
    },
]

describe('BitbucketCredentials', () => {
    it('returns the app password with the Bitbucket username', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://bitbucket.org/acme/private')
            )
        ).resolves.toEqual({
            kind: 'token',
            token: 'app-password',
            username: 'deploy-bot',
        })
    })

    it('uses x-token-auth for an access token', async () => {
        const credentials = service([
            accountRow({
                authType: 'access_token',
                username: null,
                accessToken: 'workspace-token',
            }),
        ])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://bitbucket.org/acme/private.git'
                )
            )
        ).resolves.toEqual({
            kind: 'token',
            token: 'workspace-token',
            username: 'x-token-auth',
        })
    })

    it('matches the workspace case-insensitively', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://bitbucket.org/ACME/private')
            )
        ).resolves.toMatchObject({ token: 'app-password' })
    })

    it('is anonymous for a workspace with no account', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://bitbucket.org/other/public')
            )
        ).resolves.toBeNull()
    })

    it('ignores a disabled account instead of borrowing its token', async () => {
        const credentials = service([accountRow({ isActive: false })])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://bitbucket.org/acme/private')
            )
        ).resolves.toBeNull()
    })

    it('is anonymous for an ssh remote (a key authenticates it, not this token)', async () => {
        const credentials = service([])

        await expect(
            Effect.runPromise(
                credentials.forRepository('git@bitbucket.org:acme/repo.git')
            )
        ).resolves.toBeNull()
    })

    it('fails loudly when the account rows cannot be read', async () => {
        const failing = service([], true)

        const exit = await Effect.runPromiseExit(
            failing.forRepository('https://bitbucket.org/acme/private')
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(String(exit)).toContain('Could not read the Bitbucket accounts')
    })
})
