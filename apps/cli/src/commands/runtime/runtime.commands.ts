import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    Command,
    Option,
    SubCommand,
} from '../../runtime/command/effect-command'
import { CliError, CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import {
    normalizeRuntimePath,
    parseJsonBody,
    runtimeRequest,
} from './runtime.client'

import type { CommandResult } from '../../runtime/output-errors/cli-output'

type RuntimeOptionsShape = {
    readonly socket?: string
    readonly token?: string
    readonly tokenFile?: string
    readonly timeoutMs?: number
}

const runtimeOptions = globalOptions.extend({
    socket: z.string().min(1).optional(),
    token: z.string().min(1).optional(),
    tokenFile: z.string().min(1).optional(),
    timeoutMs: z.coerce.number().int().min(1).max(600_000).optional(),
})

const noArgsInput = z.object({
    args: z.array(z.string()).max(0),
    options: runtimeOptions,
})

const callInput = z.object({
    args: z.array(z.string()).length(2),
    options: runtimeOptions.extend({
        body: z.string().optional(),
    }),
})

type RuntimeArgs = RuntimeOptionsShape & {
    readonly body?: string
}

function toRuntimeOptions(options: RuntimeArgs) {
    return {
        ...(options.socket === undefined ? {} : { socket: options.socket }),
        ...(options.token === undefined ? {} : { token: options.token }),
        ...(options.tokenFile === undefined
            ? {}
            : { tokenFile: options.tokenFile }),
        ...(options.timeoutMs === undefined
            ? {}
            : { timeoutMs: options.timeoutMs }),
    }
}

function asCliError(error: unknown): CliError {
    if (error instanceof CliError) return error
    return new CliError({
        code: 'RUNTIME_ERROR',
        exitCode: 1,
        reason: error instanceof Error ? error.message : String(error),
    })
}

function displayScalar(value: unknown): string {
    return typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
        ? String(value)
        : '?'
}

const runtimeOptionDecorators = {
    parseSocket(value: string): string {
        return value
    },
    parseToken(value: string): string {
        return value
    },
    parseTokenFile(value: string): string {
        return value
    },
    parseTimeoutMs(value: string): string {
        return value
    },
}

@SubCommand({
    name: 'info',
    description: 'Read /api/v1/meta from the local runtime socket',
})
@Injectable()
export class RuntimeInfoCommand extends CliCommand {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandUsageError | CliError> {
        return Effect.gen(function* () {
            const parsed = noArgsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const result = yield* fromAbortable(async (signal) => {
                // runtimeRequest is socket-bound and takes no signal; check
                // before and after so an aborted fiber stops here.
                signal.throwIfAborted()
                const response = await runtimeRequest(
                    toRuntimeOptions(parsed.data.options),
                    'GET',
                    '/api/v1/meta'
                )
                signal.throwIfAborted()
                return response
            }, asCliError)
            const info = (result.body ?? {}) as Record<string, unknown>
            const features = Array.isArray(info.features)
                ? info.features.join(', ')
                : '(none)'
            return {
                data: result.body,
                human: `Runtime protocol v${displayScalar(info.protocolVersion)} (${displayScalar(info.minProtocolVersion)}..${displayScalar(info.maxProtocolVersion)})\nFeatures: ${features}`,
            }
        }).pipe(Effect.withSpan('cli.runtime.info.command'))
    }

    @Option({
        flags: '--socket <path>',
        description: 'Runtime Unix socket path',
    })
    parseSocket(value: string): string {
        return runtimeOptionDecorators.parseSocket(value)
    }

    @Option({ flags: '--token <token>', description: 'Workload bearer token' })
    parseToken(value: string): string {
        return runtimeOptionDecorators.parseToken(value)
    }

    @Option({
        flags: '--token-file <path>',
        description: 'Workload token file path',
    })
    parseTokenFile(value: string): string {
        return runtimeOptionDecorators.parseTokenFile(value)
    }

    @Option({
        flags: '--timeout-ms <ms>',
        description: 'Request deadline in milliseconds',
    })
    parseTimeoutMs(value: string): string {
        return runtimeOptionDecorators.parseTimeoutMs(value)
    }
}

@SubCommand({
    name: 'whoami',
    description: 'Read /api/v1/meta/whoami from the local runtime socket',
})
@Injectable()
export class RuntimeWhoamiCommand extends CliCommand {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandUsageError | CliError> {
        return Effect.gen(function* () {
            const parsed = noArgsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const result = yield* fromAbortable(async (signal) => {
                // runtimeRequest is socket-bound and takes no signal; check
                // before and after so an aborted fiber stops here.
                signal.throwIfAborted()
                const response = await runtimeRequest(
                    toRuntimeOptions(parsed.data.options),
                    'GET',
                    '/api/v1/meta/whoami'
                )
                signal.throwIfAborted()
                return response
            }, asCliError)
            const me = (result.body ?? {}) as Record<string, unknown>
            const scopes = Array.isArray(me.scopes)
                ? me.scopes.join(', ')
                : '(none)'
            return {
                data: result.body,
                human: [
                    `Workload: ${displayScalar(me.workloadId)}`,
                    `Service: ${displayScalar(me.serviceId)}`,
                    `Deployment: ${displayScalar(me.deploymentId)}`,
                    `Environment: ${displayScalar(me.environment)}`,
                    `Node: ${displayScalar(me.node)}`,
                    `Scopes: ${scopes}`,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.runtime.whoami.command'))
    }

    @Option({
        flags: '--socket <path>',
        description: 'Runtime Unix socket path',
    })
    parseSocket(value: string): string {
        return runtimeOptionDecorators.parseSocket(value)
    }

    @Option({ flags: '--token <token>', description: 'Workload bearer token' })
    parseToken(value: string): string {
        return runtimeOptionDecorators.parseToken(value)
    }

    @Option({
        flags: '--token-file <path>',
        description: 'Workload token file path',
    })
    parseTokenFile(value: string): string {
        return runtimeOptionDecorators.parseTokenFile(value)
    }

    @Option({
        flags: '--timeout-ms <ms>',
        description: 'Request deadline in milliseconds',
    })
    parseTimeoutMs(value: string): string {
        return runtimeOptionDecorators.parseTimeoutMs(value)
    }
}

@SubCommand({
    name: 'call',
    description: 'Call one runtime procedure over the local Unix socket',
})
@Injectable()
export class RuntimeCallCommand extends CliCommand {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandUsageError | CliError> {
        return Effect.gen(function* () {
            const parsed = callInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [rawMethod, rawPath] = parsed.data.args
            const method = (rawMethod ?? '').toUpperCase()
            if (!['GET', 'POST', 'DELETE'].includes(method)) {
                return yield* new CommandUsageError([
                    {
                        path: ['args', 0],
                        message: 'method must be GET, POST or DELETE',
                    },
                ])
            }
            const path = normalizeRuntimePath(rawPath ?? '')
            if (path === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args', 1],
                        message: 'path must start with /api/v1/ or /v1/',
                    },
                ])
            }
            let body: unknown
            if (parsed.data.options.body !== undefined) {
                try {
                    body = parseJsonBody(parsed.data.options.body)
                } catch {
                    return yield* new CommandUsageError([
                        {
                            path: ['options', 'body'],
                            message: '--body must be valid JSON',
                        },
                    ])
                }
            }
            const result = yield* fromAbortable(async (signal) => {
                // runtimeRequest is socket-bound and takes no signal; check
                // before and after so an aborted fiber stops here.
                signal.throwIfAborted()
                const response = await runtimeRequest(
                    toRuntimeOptions(parsed.data.options),
                    method,
                    path,
                    body
                )
                signal.throwIfAborted()
                return response
            }, asCliError)
            const human =
                result.text.trim() === ''
                    ? `HTTP ${String(result.status)} (empty body)`
                    : JSON.stringify(result.body, null, 2)
            return {
                data: { status: result.status, body: result.body },
                human,
            }
        }).pipe(Effect.withSpan('cli.runtime.call.command'))
    }

    @Option({
        flags: '--socket <path>',
        description: 'Runtime Unix socket path',
    })
    parseSocket(value: string): string {
        return runtimeOptionDecorators.parseSocket(value)
    }

    @Option({ flags: '--token <token>', description: 'Workload bearer token' })
    parseToken(value: string): string {
        return runtimeOptionDecorators.parseToken(value)
    }

    @Option({
        flags: '--token-file <path>',
        description: 'Workload token file path',
    })
    parseTokenFile(value: string): string {
        return runtimeOptionDecorators.parseTokenFile(value)
    }

    @Option({
        flags: '--timeout-ms <ms>',
        description: 'Request deadline in milliseconds',
    })
    parseTimeoutMs(value: string): string {
        return runtimeOptionDecorators.parseTimeoutMs(value)
    }

    @Option({ flags: '--body <json>', description: 'JSON request body' })
    parseBody(value: string): string {
        return value
    }
}

@Command({
    name: 'runtime',
    description:
        'Debug the local Deployer Runtime API over its Unix socket (info, whoami, call)',
    subCommands: [RuntimeInfoCommand, RuntimeWhoamiCommand, RuntimeCallCommand],
})
@Injectable()
export class RuntimeCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `runtime info`, `runtime whoami` or `runtime call <method> <path>`',
                },
            ])
        )
    }
}
