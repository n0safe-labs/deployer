import { Context, Effect } from 'effect'

import { gitlabApps } from '@deployer/schema/global/fleet/gitlab-provider'
import type { GitCredential } from '@deployer/shared/core/modules/git/git/services/git-credential/git-credential'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../../core/runtime.errors'

/** The columns this resolver needs from a `gitlab_apps` row; the token decrypts on read. */
type GitlabAccount = {
    url: string
    accessToken: string
    isActive: boolean
}

/**
 * The GitLab account token a clone runs with (DEPLOY-034).
 *
 * Fleet owns the rows (`Providers → Code → GitLab`: an instance URL plus a personal/project access
 * token) and never exposes the token; the build happens in this service, so the read happens here,
 * over the SAME global database, against the same `gitlab_apps` table — exactly like
 * `RegistryCredentials` reads `registries`. The database is yielded when a method runs.
 *
 * It returns a `GitCredential`, the shape the git service already consumes (DEPLOY-028): the token
 * travels in the child process environment, never the URL, the argv or a log line.
 */
export type GitlabCredentialsShape = {
    /**
     * The credential for `repositoryUrl`, or null when the repository is not on a host with a stored,
     * active GitLab account (a public repository then clones anonymously, as before).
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

class GitlabCredentialsImpl implements GitlabCredentialsShape {
    private rows(): Effect.Effect<
        GitlabAccount[],
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(async (db) =>
                db
                    .select({
                        url: gitlabApps.url,
                        accessToken: gitlabApps.accessToken,
                        isActive: gitlabApps.isActive,
                    })
                    .from(gitlabApps)
            )
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: `Could not read the GitLab accounts: ${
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
    ): ReturnType<GitlabCredentialsShape['forRepository']> {
        return Effect.gen({ self: this }, function* () {
            const host = httpHostOf(repositoryUrl)
            if (host === null) return null
            const rows = yield* this.rows()
            const account = rows.find(
                (row) => row.isActive && httpHostOf(row.url) === host
            )
            // A disabled account is not used: the clone then fails anonymously and names the
            // repository, which is a clearer outcome than silently borrowing a token the operator
            // switched off.
            if (!account || account.accessToken.length === 0) return null
            return { kind: 'token' as const, token: account.accessToken }
        })
    }
}

/** `live` yields the global database when a method runs, so callers consume the tag alone. */
export class GitlabCredentials extends Context.Service<
    GitlabCredentials,
    GitlabCredentialsShape
>()('runtime/GitlabCredentials') {
    static readonly live = GitlabCredentialsImpl
}
