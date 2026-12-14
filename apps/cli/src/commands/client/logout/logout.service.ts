import { Context, Effect } from 'effect'

import { revokeSessions, signOut } from '../../../client/auth-http'
import {
    CredentialStore,
    normaliseOrigin,
} from '../../../client/credential-store'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type LogoutView = {
    readonly apiUrl: string
    readonly loggedOut: boolean
    readonly profile: string | null
    readonly revoked: boolean
    readonly warning?: string
}

export type LogoutInput = {
    readonly apiUrl?: string
    readonly profile?: string
    readonly all: boolean
}

export type LogoutCommandServiceShape = {
    readonly run: (
        input: LogoutInput
    ) => Effect.Effect<CommandResult<LogoutView>, CliError, CredentialStore>
}

class LogoutCommandServiceImpl implements LogoutCommandServiceShape {
    run(input: LogoutInput): ReturnType<LogoutCommandServiceShape['run']> {
        return Effect.gen(function* () {
            const store = yield* CredentialStore
            const resolved = yield* store.resolve({
                ...(input.apiUrl === undefined ? {} : { apiUrl: input.apiUrl }),
                ...(input.profile === undefined
                    ? {}
                    : { profile: input.profile }),
                requireCredential: false,
            })
            const apiUrl = normaliseOrigin(resolved.apiUrl)

            const credential = resolved.credential
            if (credential === null) {
                return {
                    data: {
                        apiUrl,
                        loggedOut: false,
                        profile: resolved.profile,
                        revoked: false,
                    },
                    human: `Not logged in to ${apiUrl}; nothing to do.`,
                }
            }

            let revoked = false
            let warning: string | undefined
            if (credential.tokenKind === 'api_token') {
                warning =
                    'DEPLOYER_TOKEN / API keys cannot be revoked by logout; remove the key in Access → API keys.'
            } else {
                const result = yield* Effect.tryPromise({
                    try: () =>
                        input.all
                            ? revokeSessions(apiUrl, credential.token)
                            : signOut(apiUrl, credential.token),
                    catch: (cause) =>
                        new CliError({
                            code: 'LOGOUT_REVOKE_FAILED',
                            exitCode: 4,
                            reason:
                                cause instanceof Error
                                    ? cause.message
                                    : 'the server session could not be revoked',
                            cause,
                        }),
                }).pipe(Effect.result)

                if (result._tag === 'Success') {
                    revoked = result.success.ok
                    if (!result.success.ok) {
                        warning = `The server refused the revoke (HTTP ${String(result.success.status)}); the local credential is gone.`
                    }
                } else {
                    warning =
                        'The server could not be reached; the local credential was removed but the session remains valid until it expires.'
                }
            }

            if (input.all) {
                yield* store.removeOrigin(apiUrl)
            } else if (resolved.profile !== null) {
                yield* store.remove(resolved.profile)
            }

            return {
                data: {
                    apiUrl,
                    loggedOut: true,
                    profile: resolved.profile,
                    revoked,
                    ...(warning === undefined ? {} : { warning }),
                },
                human: `Logged out of ${apiUrl}${resolved.profile === null ? '' : ` (profile ${resolved.profile})`}${warning === undefined ? '' : `\nwarning: ${warning}`}`,
            }
        }).pipe(Effect.withSpan('cli.logout'))
    }
}

export class LogoutCommandService extends Context.Service<
    LogoutCommandService,
    LogoutCommandServiceShape
>()('cli/commands/LogoutCommandService') {
    static readonly live = LogoutCommandServiceImpl
}
