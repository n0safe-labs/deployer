import { Context, Effect } from 'effect'

import type { GitCredential } from '@deployer/shared/core/modules/git/services/git-credential/git-credential'
import {
    fleetInternalReadsContract,
    PeerReads,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'

/** A token credential that also names the git username Basic auth must use. */
export type BitbucketGitCredential = GitCredential & {
    /**
     * Bitbucket requires `x-token-auth` for an access token and the real
     * username for an app password. The git service ignores this until the
     * one-line `git-credential.ts` wiring lands; it never enters a URL.
     */
    readonly username: string
}

/** The columns this resolver needs from a `bitbucket_apps` row; the token decrypts on read. */
type BitbucketAccount = {
    workspace: string
    username: string | null
    authType: string
    accessToken: string
    isActive: boolean
}

const BITBUCKET_HOST = 'bitbucket.org'

function normalizeWorkspace(workspace: string): string {
    return workspace.trim().toLowerCase().replace(/^@/, '')
}

/** `https://bitbucket.org/<workspace>/<repo>(.git)` → the workspace slug. */
function workspaceOf(repositoryUrl: string): string | null {
    try {
        const parsed = new URL(repositoryUrl)
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return null
        }
        if (parsed.host.toLowerCase() !== BITBUCKET_HOST) return null
        const [workspace] = parsed.pathname.split('/').filter(Boolean)
        return workspace === undefined || workspace === ''
            ? null
            : normalizeWorkspace(decodeURIComponent(workspace))
    } catch {
        return null
    }
}

/** The git username the stored secret authenticates as. */
export function bitbucketGitUsername(account: {
    authType: string
    username: string | null
}): string {
    if (account.authType === 'access_token') return 'x-token-auth'
    return account.username ?? 'x-token-auth'
}

/**
 * The Bitbucket Cloud account credential a clone runs with.
 *
 * Fleet owns the rows (`Providers → Code → Bitbucket`) and never exposes the
 * token; the build happens in this service, so the read happens here, over the
 * SAME global database, against the same `bitbucket_apps` table — exactly like
 * `GitlabCredentials` reads `gitlab_apps`. The workspace is the account
 * identity on bitbucket.org, so a repository matches the account whose
 * workspace is the URL's first path segment.
 *
 * The credential travels in the child process environment, never the URL, the
 * argv or a log line.
 */
export type BitbucketCredentialsShape = {
    /**
     * The credential for `repositoryUrl`, or null when the repository is not on
     * bitbucket.org or no stored, active account covers its workspace (a public
     * repository then clones anonymously).
     */
    readonly forRepository: (
        repositoryUrl: string
    ) => Effect.Effect<BitbucketGitCredential | null, RuntimeInvalid>
}

class BitbucketCredentialsImpl implements BitbucketCredentialsShape {
    constructor(private readonly peer?: PeerReads) {}

    private rows(): Effect.Effect<BitbucketAccount[], RuntimeInvalid> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { apps } = yield* peer.call(
                'fleet',
                fleetInternalReadsContract,
                (client) => client.bitbucketApps({})
            )
            return apps.map((row) => ({
                workspace: row.workspace,
                username: row.username,
                authType: row.authType,
                accessToken: row.accessToken,
                isActive: row.isActive,
            }))
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: `Could not read the Bitbucket accounts: ${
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
    ): ReturnType<BitbucketCredentialsShape['forRepository']> {
        return Effect.gen({ self: this }, function* () {
            const workspace = workspaceOf(repositoryUrl)
            if (workspace === null) return null
            const rows = yield* this.rows()
            const account = rows.find(
                (row) =>
                    row.isActive &&
                    normalizeWorkspace(row.workspace) === workspace
            )
            // A disabled account is not used: the clone then fails anonymously
            // and names the repository, which is clearer than silently borrowing
            // a credential the operator switched off.
            if (!account || account.accessToken.length === 0) return null
            return {
                kind: 'token' as const,
                token: account.accessToken,
                username: bitbucketGitUsername(account),
            } satisfies BitbucketGitCredential
        })
    }
}

/** `live` yields the global database when a method runs, so callers consume the tag alone. */
export class BitbucketCredentials extends Context.Service<
    BitbucketCredentials,
    BitbucketCredentialsShape
>()('runtime/BitbucketCredentials') {
    static readonly live = BitbucketCredentialsImpl
}
