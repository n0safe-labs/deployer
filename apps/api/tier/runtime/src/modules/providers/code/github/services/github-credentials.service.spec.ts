import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DbShape } from '@deployer/effect-infra'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    GitHubService,
    type GitHubServiceShape,
} from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { GithubCredentials } from './github-credentials.service'

/**
 * The fake statement runner answers with the queued result of each successive query; the service
 * yields `RuntimeDb` and `GitHubService`, so the spec provides both in place of the real ones.
 */
const service = (
    results: unknown[][],
    github: Partial<GitHubServiceShape> = {}
) => {
    const database = {
        use: () => Effect.succeed(results.shift() ?? []),
    } as unknown as DbShape<GlobalDatabase>
    const credentials = new GithubCredentials.live()
    return {
        forService: (serviceId: string) =>
            credentials
                .forService(serviceId)
                .pipe(
                    Effect.provideService(RuntimeDb, database as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never),
                    Effect.provideService(GitHubService, github as never)
                ),
    }
}

const githubService = () => ({
    registerInstallation: vi.fn(() => Effect.void),
    listInstallations: vi.fn(() => Effect.succeed([])),
    getInstallationAccessToken: vi.fn(() => Effect.succeed('ghs_minted')),
})

const serviceRow = (providerId = 'github', providerConfig = {}) => [
    { providerId, providerConfig },
]

const appRow = (overrides: Record<string, unknown> = {}) => [
    {
        id: 'app-1',
        appId: '123',
        privateKey: 'pem',
        clientId: 'cid',
        clientSecret: 'secret',
        webhookSecret: 'whsec',
        installationId: '7',
        isActive: true,
        ...overrides,
    },
]

describe('GithubCredentials', () => {
    it('stays anonymous for a service that is not a GitHub source', async () => {
        await expect(
            Effect.runPromise(
                service([serviceRow('gitlab')]).forService('svc-1')
            )
        ).resolves.toBeNull()
    })

    it('returns the PAT stored on a PAT app row', async () => {
        await expect(
            Effect.runPromise(
                service([
                    serviceRow('github', {
                        providerAppId: 'app-1',
                        sourceUrl: 'https://github.com/acme/repo',
                    }),
                    appRow({
                        appId: 'pat',
                        privateKey: '',
                        clientSecret: 'ghp_pat',
                    }),
                ]).forService('svc-1')
            )
        ).resolves.toEqual({ kind: 'token', token: 'ghp_pat' })
    })

    it('mints an installation token for an App row', async () => {
        const github = githubService()
        await expect(
            Effect.runPromise(
                service(
                    [
                        serviceRow('github', {
                            providerAppId: 'app-1',
                            sourceUrl: 'https://github.com/acme/private',
                        }),
                        appRow(),
                    ],
                    github
                ).forService('svc-1')
            )
        ).resolves.toEqual({ kind: 'token', token: 'ghs_minted' })
        expect(github.registerInstallation).toHaveBeenCalledWith('app-1', {
            appId: '123',
            privateKey: 'pem',
            clientId: 'cid',
            clientSecret: 'secret',
            webhookSecret: 'whsec',
        })
        expect(github.getInstallationAccessToken).toHaveBeenCalledWith(
            'app-1',
            7
        )
    })

    it('uses the operator deploy key for an ssh remote', async () => {
        vi.stubEnv('DEPLOYER_GIT_SSH_KEY_PATH', '/keys/deployer')
        try {
            await expect(
                Effect.runPromise(
                    service([
                        serviceRow('github', {
                            sourceUrl: 'git@github.com:acme/repo.git',
                        }),
                    ]).forService('svc-1')
                )
            ).resolves.toEqual({
                kind: 'sshKey',
                privateKeyPath: '/keys/deployer',
            })
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('is anonymous when no app is selected or the app is inactive', async () => {
        await expect(
            Effect.runPromise(
                service([
                    serviceRow('github', {
                        sourceUrl: 'https://github.com/acme/repo',
                    }),
                ]).forService('svc-1')
            )
        ).resolves.toBeNull()

        await expect(
            Effect.runPromise(
                service([
                    serviceRow('github', {
                        providerAppId: 'app-1',
                        sourceUrl: 'https://github.com/acme/repo',
                    }),
                    appRow({ isActive: false }),
                ]).forService('svc-1')
            )
        ).resolves.toBeNull()
    })

    it('is anonymous when the App has no installation yet', async () => {
        await expect(
            Effect.runPromise(
                service(
                    [
                        serviceRow('github', {
                            providerAppId: 'app-1',
                            sourceUrl: 'https://github.com/acme/repo',
                        }),
                        appRow({ installationId: null }),
                    ],
                    githubService()
                ).forService('svc-1')
            )
        ).resolves.toBeNull()
    })

    it('fails without echoing the GitHub payload when the token cannot be minted', async () => {
        const github = {
            registerInstallation: vi.fn(() => Effect.void),
            listInstallations: vi.fn(() => Effect.succeed([])),
            getInstallationAccessToken: vi.fn(() =>
                Effect.fail({
                    _tag: 'GitHubApiFailure',
                    message: 'private key ghsec_leaked',
                } as never)
            ),
        }
        const exit = await Effect.runPromiseExit(
            service(
                [
                    serviceRow('github', {
                        providerAppId: 'app-1',
                        sourceUrl: 'https://github.com/acme/repo',
                    }),
                    appRow(),
                ],
                github as never
            ).forService('svc-1')
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(String(exit)).toContain('Could not mint a GitHub')
        expect(String(exit)).not.toContain('ghsec_leaked')
    })
})
