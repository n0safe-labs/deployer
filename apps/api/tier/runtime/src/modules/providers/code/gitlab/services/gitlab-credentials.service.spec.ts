import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DbShape } from '@deployer/effect-infra'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { GitlabCredentials } from './gitlab-credentials.service'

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
    const credentials = new GitlabCredentials.live()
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
        url: 'https://gitlab.com',
        accessToken: 'glpat-secret',
        isActive: true,
        ...overrides,
    },
]

const token = { kind: 'token' as const, token: 'glpat-secret' }

describe('GitlabCredentials (DEPLOY-034)', () => {
    it('returns the stored token for a repository on that instance', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://gitlab.com/acme/private')
            )
        ).resolves.toEqual(token)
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
        ).resolves.toEqual(token)
    })

    it('is anonymous for a host with no account', async () => {
        const credentials = service([accountRow()])

        await expect(
            Effect.runPromise(
                credentials.forRepository(
                    'https://gitlab.example.com/acme/public'
                )
            )
        ).resolves.toBeNull()
    })

    it('ignores a disabled account instead of borrowing its token', async () => {
        const credentials = service([accountRow({ isActive: false })])

        await expect(
            Effect.runPromise(
                credentials.forRepository('https://gitlab.com/acme/private')
            )
        ).resolves.toBeNull()
    })

    it('is anonymous for an ssh remote (a key authenticates it, not this token)', async () => {
        const credentials = service([])

        await expect(
            Effect.runPromise(
                credentials.forRepository('git@gitlab.com:acme/repo.git')
            )
        ).resolves.toBeNull()
    })

    it('fails loudly when the account rows cannot be read', async () => {
        const failing = service([], true)

        const exit = await Effect.runPromiseExit(
            failing.forRepository('https://gitlab.com/acme/private')
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(String(exit)).toContain('Could not read the GitLab accounts')
    })
})
