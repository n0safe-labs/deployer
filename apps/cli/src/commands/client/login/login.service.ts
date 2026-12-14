import { Context, Effect } from 'effect'

import {
    CredentialStore,
    normaliseOrigin,
} from '../../../client/credential-store'
import { loginWithDeviceFlow } from '../../../device-flow'
import { CliAuthError, CliError } from '../../../runtime/output-errors/errors'

import type { DeviceCodeGrant } from '../../../device-flow'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type LoginView = {
    readonly apiUrl: string
    readonly profile: string
    readonly tokenKind: 'session'
}

export type LoginInput = {
    readonly apiUrl?: string
    readonly profile?: string
    readonly noBrowser?: boolean
    readonly onPrompt?: (prompt: string) => void
}

export type LoginCommandServiceShape = {
    readonly run: (
        input: LoginInput
    ) => Effect.Effect<CommandResult<LoginView>, CliError, CredentialStore>
}

class LoginCommandServiceImpl implements LoginCommandServiceShape {
    run(input: LoginInput): ReturnType<LoginCommandServiceShape['run']> {
        return Effect.gen(function* () {
            const store = yield* CredentialStore
            const resolved = yield* store.resolve({ requireCredential: false })
            const apiUrl = normaliseOrigin(input.apiUrl ?? resolved.apiUrl)

            const credentials = yield* Effect.tryPromise({
                try: () =>
                    loginWithDeviceFlow({
                        apiUrl,
                        onPrompt: (grant: DeviceCodeGrant) => {
                            input.onPrompt?.(loginPrompt(grant))
                        },
                    }),
                catch: (cause) => {
                    const message =
                        cause instanceof Error ? cause.message : String(cause)
                    return /denied|expired|refused/i.test(message)
                        ? new CliAuthError(
                              message,
                              'Run `deployer login` again when the browser approval is ready.'
                          )
                        : new CliError({
                              code: 'LOGIN_FAILED',
                              exitCode: 5,
                              reason: message,
                              cause,
                          })
                },
            })

            if (credentials.token === undefined) {
                return yield* new CliAuthError(
                    'The API approved the login but returned no bearer token.',
                    'The API must expose RFC 8628 device tokens; a cookie-only grant cannot be stored by this CLI.'
                )
            }

            const saved = yield* store.save(
                {
                    apiUrl,
                    token: credentials.token,
                    tokenKind: 'session',
                    obtainedVia: 'device',
                    loggedInAt: credentials.loggedInAt,
                },
                input.profile
            )

            const view: LoginView = {
                apiUrl,
                profile: saved.profile,
                tokenKind: 'session',
            }
            return {
                data: view,
                human: `Logged in to ${apiUrl} (profile ${saved.profile}, credentials ${store.path})`,
            }
        }).pipe(Effect.withSpan('cli.login'))
    }
}

function loginPrompt(grant: DeviceCodeGrant): string {
    const complete =
        grant.verification_uri_complete === undefined
            ? ''
            : ` or open ${grant.verification_uri_complete}`
    return `Open ${grant.verification_uri} and enter code ${grant.user_code}${complete}`
}

export class LoginCommandService extends Context.Service<
    LoginCommandService,
    LoginCommandServiceShape
>()('cli/commands/LoginCommandService') {
    static readonly live = LoginCommandServiceImpl
}
