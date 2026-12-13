import { Context, Effect } from 'effect'

import { giteaApps } from '@deployer/schema/global/fleet/gitea-provider'
import type { GitCredential } from '@deployer/shared/core/modules/git/git/services/git-credential/git-credential'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'

/** The columns this resolver needs from a `gitea_apps` row; the token decrypts on read. */
type GiteaAccount = {
    url: string
    username: string | null
    accessToken: string
    isActive: boolean
}

/**
 * The Gitea account token a clone runs with.
 *
 * Fleet owns the rows (`Providers → Code → Gitea`: an instance URL plus a personal/project access
 * token) and never exposes the token; the build happens in this service, so the read happens here,
 * over the SAME global database, against the same `gitea_apps` table — exactly like
 * `RegistryCredentials` reads `registries` and `GitlabCredentials` reads `gitlab_apps`.
 *
 * Gitea authenticates git-over-HTTP with Basic auth: a real login (recorded by account validation)
 * and the token as the password. `oauth2` is Gitea's documented fallback for token-only setups and
 * is used when an older row has no login. The token travels in the child process environment, never
 * the URL, the argv or a log line.
 */
export type GiteaCredentialsShape = {
    /**
     * The credential for `repositoryUrl`, or null when the repository is not on a host with a stored,
     * active Gitea account (a public repository then clones anonymously, as before).
     */
    readonly forRepository: (
        repositoryUrl: string
    ) => Effect.Effect<
        GitCredential | null,
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort
    >
}

/** The host of an http(s) URL, lowercased; null for anything else (an ssh remote authenticates by key). */
function httpHostOf(url: string): string | null {
    try {
        const parsed = new URL(url)
        return parsed.protocol === 'https:' || parsed.protocol === 'http:'
            ? parsed.host.toLowerCase()
            : null
    } catch {
        return null
    }
}

/** Trailing slashes and host case never identify a different Gitea instance. */
function normalizeUrl(url: string): string {
    return url.trim().toLowerCase().replace(/\/+$/, '')
}

/** True when `repositoryUrl` is on the account's instance (or under its subpath). */
function isUnderInstance(repositoryUrl: string, accountUrl: string): boolean {
    const repository = normalizeUrl(repositoryUrl)
    const account = normalizeUrl(accountUrl)
    return repository === account || repository.startsWith(`${account}/`)
}

class GiteaCredentialsImpl implements GiteaCredentialsShape {
    private rows(): Effect.Effect<
        GiteaAccount[],
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(async (db) =>
                db
                    .select({
                        url: giteaApps.url,
                        username: giteaApps.username,
                        accessToken: giteaApps.accessToken,
                        isActive: giteaApps.isActive,
                    })
                    .from(giteaApps)
            )
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: `Could not read the Gitea accounts: ${
                            cause instanceof Error
                                ? cause.message
                                : String(cause)
                        }`,
                    })
                )
            )
        )
    }

    forRepository(
        repositoryUrl: string
    ): ReturnType<GiteaCredentialsShape['forRepository']> {
        return Effect.gen({ self: this }, function* () {
            const host = httpHostOf(repositoryUrl)
            if (host === null) return null
            const rows = yield* this.rows()
            const account = [...rows]
                .filter(
                    (row) =>
                        row.isActive &&
                        httpHostOf(row.url) === host &&
                        isUnderInstance(repositoryUrl, row.url)
                )
                // The most specific instance wins when one host serves several subpaths.
                .sort((a, b) => b.url.length - a.url.length)[0]
            // A disabled account is not used: the clone then fails anonymously and names the
            // repository, which is a clearer outcome than silently borrowing a token the operator
            // switched off.
            if (!account || account.accessToken.length === 0) return null
            return {
                kind: 'token' as const,
                token: account.accessToken,
                username:
                    account.username !== null && account.username !== ''
                        ? account.username
                        : 'oauth2',
            }
        })
    }
}

/** `live` yields the global database when a method runs, so callers consume the tag alone. */
export class GiteaCredentials extends Context.Service<
    GiteaCredentials,
    GiteaCredentialsShape
>()('runtime/GiteaCredentials') {
    static readonly live = GiteaCredentialsImpl
}
