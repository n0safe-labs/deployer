import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DbShape } from '@deployer/effect-infra'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { GiteaCredentials } from './gitea-credentials.service'

/**
 * The fake statement runner answers with the queued result of each successive query; the service
 * yields `RuntimeDb`, so the spec provides it in place of the global database.
 */
const service = (results: unknown[][], failing = false) => {
    const database = {
        use: () =>
            failing
                ? Effect.fail(new Error('connection refused'))
                : Effect.succeed(results.shift() ?? []),
    } as unknown as DbShape<GlobalDatabase>
    const credentials = new GiteaCredentials.live()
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
        url: 'https://gitea.example.com',
        username: 'acme',
        accessToken: 'gitea-secret',
        isActive: true,
        ...overrides,
    },
]

const credential = {
    kind: 'token' as const,
    token: 'gitea-secret',
    username: 'acme',
}

describe('GiteaCredentials', () => {
    it('returns the stored token with the validated login for a repository on that instance', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://gitea.example.com/acme/private'
                )
            )
        ).resolves.toEqual(credential)
    })

    it('matches a self-hosted instance by host, not by path', async () => {
        const credentials = service([
            accountRow({ url: 'https://git.acme.internal:8443' }),
        ])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://git.acme.internal:8443/team/repo'
                )
            )
        ).resolves.toEqual(credential)
    })

    it('falls back to the oauth2 username for an account recorded before the login was stored', async () => {
        const credentials = service([accountRow({ username: null })])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://gitea.example.com/acme/repo')
            )
        ).resolves.toEqual({ ...credential, username: 'oauth2' })
    })

    it('picks the most specific subpath when one host serves several instances', async () => {
        const credentials = service([
            [
                {
                    url: 'https://example.com',
                    username: 'root',
                    accessToken: 'root-secret',
                    isActive: true,
                },
                {
                    url: 'https://example.com/gitea',
                    username: 'acme',
                    accessToken: 'gitea-secret',
                    isActive: true,
                },
            ],
        ])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://example.com/gitea/acme/private'
                )
            )
        ).resolves.toEqual({
            kind: 'token',
            token: 'gitea-secret',
            username: 'acme',
        })
    })

    it('is anonymous for a host with no account', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://gitea.example.org/acme/public'
                )
            )
        ).resolves.toBeNull()
    })

    it('ignores a disabled account instead of borrowing its token', async () => {
        const credentials = service([accountRow({ isActive: false })])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://gitea.example.com/acme/private'
                )
            )
        ).resolves.toBeNull()
    })

    it('is anonymous for an ssh remote (a key authenticates it, not this token)', async () => {
        const credentials = service([])

        await expect(
            Effect.runPromise(
                credentials.forRepository('git@gitea.example.com:acme/repo.git')
            )
        ).resolves.toBeNull()
    })

    it('fails loudly when the account rows cannot be read', async () => {
        const failing = service([], true)

        const exit = await Effect.runPromiseExit(
            failing.forRepository('https://gitea.example.com/acme/private')
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(String(exit)).toContain('Could not read the Gitea accounts')
    })
})
