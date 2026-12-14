import { Context, Effect } from 'effect'

import { getSession } from '../../../client/auth-http'
import { CredentialStore } from '../../../client/credential-store'
import { CliAuthError, CliError } from '../../../runtime/output-errors/errors'

import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type WhoamiView = {
    readonly apiUrl: string
    readonly profile: string | null
    readonly tokenKind: 'session' | 'api_token'
    readonly loggedInAt: string
    readonly expiresAt?: string
    readonly actor?: {
        readonly id: string
        readonly email: string
        readonly role: string
    }
    readonly verified?: boolean
}

export type WhoamiInput = {
    readonly apiUrl?: string
    readonly profile?: string
    readonly verify: boolean
}

export type WhoamiCommandServiceShape = {
    readonly run: (
        input: WhoamiInput
    ) => Effect.Effect<CommandResult<WhoamiView>, CliError, CredentialStore>
}

class WhoamiCommandServiceImpl implements WhoamiCommandServiceShape {
    run(input: WhoamiInput): ReturnType<WhoamiCommandServiceShape['run']> {
        return Effect.gen(function* () {
            const store = yield* CredentialStore
            const resolved = yield* store.resolve({
                ...(input.apiUrl === undefined ? {} : { apiUrl: input.apiUrl }),
                ...(input.profile === undefined
                    ? {}
                    : { profile: input.profile }),
                requireCredential: true,
            })
            const credential = resolved.credential
            if (credential === null) {
                return yield* new CliAuthError(
                    `Not logged in to ${resolved.apiUrl}.`,
                    `Run \`deployer login --api ${resolved.apiUrl}\`.`
                )
            }

            let actor = credential.actor
            let verified: boolean | undefined
            if (input.verify) {
                const session = yield* Effect.tryPromise({
                    try: () => getSession(resolved.apiUrl, credential.token),
                    catch: (cause) =>
                        new CliError({
                            code: 'SESSION_VERIFY_FAILED',
                            exitCode: 4,
                            reason:
                                cause instanceof Error
                                    ? cause.message
                                    : 'the session could not be verified',
                            cause,
                        }),
                })
                if (session.status === 401) {
                    return yield* new CliAuthError(
                        'The stored session is missing or expired.',
                        'Run `deployer login` again.'
                    )
                }
                if (session.ok && session.user !== undefined) {
                    verified = true
                    actor = {
                        id: session.user.id,
                        email: session.user.email,
                        role: actor?.role ?? 'unknown',
                    }
                } else {
                    verified = false
                }
            }

            const view: WhoamiView = {
                apiUrl: resolved.apiUrl,
                profile: resolved.profile,
                tokenKind: credential.tokenKind,
                loggedInAt: credential.loggedInAt,
                ...(credential.expiresAt === undefined
                    ? {}
                    : { expiresAt: credential.expiresAt }),
                ...(actor === undefined ? {} : { actor }),
                ...(verified === undefined ? {} : { verified }),
            }

            return {
                data: view,
                human: renderWhoami(view),
            }
        }).pipe(Effect.withSpan('cli.whoami'))
    }
}

function renderWhoami(view: WhoamiView): string {
    const lines = [
        `API: ${view.apiUrl}`,
        `Profile: ${view.profile ?? '(none)'}`,
        `Credential: ${view.tokenKind} · logged in ${view.loggedInAt.length === 0 ? '(unknown)' : view.loggedInAt}`,
    ]
    if (view.actor !== undefined) {
        lines.push(`Actor: ${view.actor.email} (${view.actor.role})`)
    }
    if (view.expiresAt !== undefined) {
        lines.push(`Expires: ${view.expiresAt}`)
    }
    if (view.verified !== undefined) {
        lines.push(`Verified: ${view.verified ? 'yes' : 'no'}`)
    }
    return lines.join('\n')
}

export class WhoamiCommandService extends Context.Service<
    WhoamiCommandService,
    WhoamiCommandServiceShape
>()('cli/commands/WhoamiCommandService') {
    static readonly live = WhoamiCommandServiceImpl
}
