import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { githubApps } from '@deployer/schema/global/fleet/github-provider'
import { services } from '@deployer/schema/global/project/deployment'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import type { GitCredential } from '@deployer/shared/core/modules/git/git/services/git-credential/git-credential'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'

/**
 * The owner of a GitHub repository URL: `https://github.com/acme/api(.git)` or
 * `git@github.com:acme/api.git`. Null when the URL is not a GitHub remote.
 */
function repositoryOwner(url: string | null): string | null {
    if (url === null) return null
    const match =
        /github\.com[/:]([^/]+)\//i.exec(url) ??
        /^([A-Za-z0-9_.-]+)\//.exec(url)
    return match?.[1]?.trim() ?? null
}

/**
 * The GitHub credential a clone runs with (DEPLOY-028): the App installation token for the service's
 * `providerAppId`, or the PAT stored on that app row.
 *
 * A GitHub App is installed once per account, so a personal account and every organisation has its
 * own installation id. The one stored on the app row is a fallback: this resolves the installation
 * that actually owns the repository being cloned.
 *
 * Fleet owns the rows (`Providers → Code → GitHub`) and never exposes a token; the build happens in
 * this service, so the read happens here, over the SAME global database, against the same
 * `github_apps` table — exactly like `RegistryCredentials` reads `registries`.
 *
 * It returns a `GitCredential`, the shape the git service consumes: the token travels in the child
 * process environment, never the URL, the argv or a log line.
 */
export type GithubCredentialsShape = {
    /**
     * The credential for the service's saved source, or null when the service is not a GitHub source,
     * names no app, or the app cannot mint a token (a public repository then clones anonymously).
     */
    readonly forService: (
        serviceId: string
    ) => Effect.Effect<
        GitCredential | null,
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort | GitHubService
    >
}

const stringField = (
    record: Record<string, unknown> | null,
    key: string
): string | null => {
    const value = record?.[key]
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

/** `ssh://git@host/path` and `git@host:path` are served by a deploy key, not by an HTTP token. */
const isSshRemote = (url: string): boolean =>
    url.startsWith('ssh://') || /^[^/@]+@[^/:]+:/.test(url)

const mintFailure = (serviceId: string) =>
    Effect.fail(
        new RuntimeInvalid({
            reason: `Could not mint a GitHub installation token for service '${serviceId}'; check the app installation and private key`,
        })
    )

class GithubCredentialsImpl implements GithubCredentialsShape {
    private read<A>(
        what: string,
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, RuntimeInvalid, RuntimeDb | RuntimeDatabasePort> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: `Could not read the ${what}: ${
                            cause instanceof Error
                                ? cause.message
                                : String(cause)
                        }`,
                    })
                )
            )
        )
    }

    forService(
        serviceId: string
    ): ReturnType<GithubCredentialsShape['forService']> {
        return Effect.gen({ self: this }, function* () {
            if (serviceId.length === 0) return null

            const rows = yield* this.read('service source', async (db) =>
                db
                    .select({
                        providerId: services.providerId,
                        providerConfig: services.providerConfig,
                    })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
            )
            const service = rows[0]
            if (service?.providerId !== 'github') {
                return null
            }
            const providerConfig = service.providerConfig ?? null

            // An ssh remote is authorised by the operator-provisioned deploy key.
            const repositoryUrl = stringField(providerConfig, 'sourceUrl')
            if (repositoryUrl !== null && isSshRemote(repositoryUrl)) {
                const privateKeyPath = process.env.DEPLOYER_GIT_SSH_KEY_PATH
                return privateKeyPath
                    ? { kind: 'sshKey' as const, privateKeyPath }
                    : null
            }

            const providerAppId = stringField(providerConfig, 'providerAppId')
            if (providerAppId === null) return null

            const apps = yield* this.read(
                'GitHub app credentials',
                async (db) =>
                    db
                        .select({
                            id: githubApps.id,
                            appId: githubApps.appId,
                            privateKey: githubApps.privateKey,
                            clientId: githubApps.clientId,
                            clientSecret: githubApps.clientSecret,
                            webhookSecret: githubApps.webhookSecret,
                            installationId: githubApps.installationId,
                            isActive: githubApps.isActive,
                        })
                        .from(githubApps)
                        .where(eq(githubApps.id, providerAppId))
                        .limit(1)
            )
            const app = apps[0]
            if (!app?.isActive) return null

            // A PAT row keeps the token in `clientSecret` and has no App installation.
            if (app.appId === 'pat') {
                return app.clientSecret.length > 0
                    ? { kind: 'token' as const, token: app.clientSecret }
                    : null
            }

            const installationId = Number(app.installationId)
            const github = yield* GitHubService
            yield* github.registerInstallation(app.id, {
                appId: app.appId,
                privateKey: app.privateKey,
                ...(app.clientId ? { clientId: app.clientId } : {}),
                ...(app.clientSecret ? { clientSecret: app.clientSecret } : {}),
                ...(app.webhookSecret
                    ? { webhookSecret: app.webhookSecret }
                    : {}),
            })
            // Resolve by the repository's owner first: an organisation's installation is a
            // different id from the personal one stored on the row.
            const owner = repositoryOwner(repositoryUrl)
            let installations: {
                id: number
                accountLogin: string
                accountType: string
            }[] = []
            yield* Effect.catch(
                Effect.map(github.listInstallations(app.id), (list) => {
                    installations = list
                }),
                () => Effect.void
            )
            const match =
                owner === null
                    ? undefined
                    : installations.find(
                          (entry) =>
                              entry.accountLogin.trim().toLowerCase() ===
                              owner.toLowerCase()
                      )
            const chosen = match?.id ?? installationId
            if (!Number.isFinite(chosen) || chosen <= 0) {
                return null
            }
            const token = yield* github.getInstallationAccessToken(
                app.id,
                chosen
            )
            return { kind: 'token' as const, token }
        }).pipe(
            // An app that is missing or cannot register is not a deploy failure: the clone falls
            // back to anonymous (a public repository then works, a private one fails at fetch).
            Effect.catchTags({
                GitHubAppConfigInvalid: () => Effect.succeed(null),
                GitHubAppNotRegistered: () => Effect.succeed(null),
                // The GitHub API itself failing is a deploy failure; its payload stays server-side.
                GitHubApiFailure: () => mintFailure(serviceId),
            })
        )
    }
}

/** `live` yields the global database and the App registry when a method runs, so callers consume the tag alone. */
export class GithubCredentials extends Context.Service<
    GithubCredentials,
    GithubCredentialsShape
>()('runtime/GithubCredentials') {
    static readonly live = GithubCredentialsImpl
}
