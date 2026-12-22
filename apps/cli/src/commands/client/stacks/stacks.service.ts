import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import type {
    BffStacksList,
    BffStacksLogs,
    BffStacksMutationResult,
    BffStacksOperationList,
    BffStacksStack,
    BffStacksStatusResult,
} from '@deployer/bff-contracts/modules/containers/stacks'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type StacksListOptions = {
    readonly projectId?: string
    readonly environment?: string
    readonly status?:
        'stopped' | 'deploying' | 'running' | 'degraded' | 'failed' | 'removing'
    readonly limit: number
    readonly offset: number
}

export type StackCreateOptions = {
    readonly projectId: string
    readonly environment: string
    readonly name: string
    readonly composePath: string
    readonly composeContent: string
    readonly profiles: readonly string[]
    readonly envRefs: readonly string[]
    readonly expectedComposeHash?: string
}

export type StackAdoptOptions = StackCreateOptions

export type StackUpdateOptions = {
    readonly stackId: string
    readonly expectedRowVersion: number
    readonly composePath?: string
    readonly composeContent?: string
    readonly profiles?: readonly string[]
    readonly envRefs?: readonly string[]
    readonly expectedComposeHash?: string
}

export type StackActionOptions = {
    readonly stackId: string
    readonly expectedRowVersion?: number
    readonly yes: boolean
    readonly confirm?: (prompt: string) => Promise<boolean>
}

export type StackLogsOptions = {
    readonly stackId: string
    readonly tail: number
    readonly service?: string
    readonly operationId?: string
}

export type StackGitSyncOptions = {
    readonly stackId: string
    readonly expectedRowVersion?: number
}

export type StacksCommandServiceShape = {
    readonly list: (
        options: StacksListOptions
    ) => Effect.Effect<
        CommandResult<BffStacksList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly show: (
        stackId: string
    ) => Effect.Effect<
        CommandResult<BffStacksStack>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly status: (
        stackId: string
    ) => Effect.Effect<
        CommandResult<BffStacksStatusResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly up: (
        options: StackActionOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly down: (
        options: StackActionOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly redeploy: (
        options: StackActionOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly logs: (
        options: StackLogsOptions
    ) => Effect.Effect<
        CommandResult<BffStacksLogs>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly operations: (
        stackId: string
    ) => Effect.Effect<
        CommandResult<BffStacksOperationList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: StackCreateOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly adopt: (
        options: StackAdoptOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly update: (
        options: StackUpdateOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly gitSync: (
        options: StackGitSyncOptions
    ) => Effect.Effect<
        CommandResult<BffStacksMutationResult>,
        CommandError,
        BffClient | CredentialStore
    >
}

type StackErrorData = {
    readonly code?: unknown
    readonly message?: unknown
    readonly dependency?: unknown
    readonly manualPath?: unknown
    readonly operationId?: unknown
    readonly succeeded?: unknown
    readonly failed?: unknown
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null
}

/** Typed custom refusals get an explicit CLI code, loud message and manual path hint. */
function translateStackFailure(error: unknown): CommandError {
    if (typeof error !== 'object' || error === null) return error
    const candidate = error as {
        code?: unknown
        message?: unknown
        data?: StackErrorData
    }
    const data = typeof candidate.data === 'object' ? candidate.data : undefined
    const code = text(data?.code)
    if (code === 'compose_runtime_unavailable') {
        const dependency = text(data?.dependency) ?? 'compose runtime'
        const manualPath = text(data?.manualPath)
        return new CliError({
            code: 'COMPOSE_RUNTIME_UNAVAILABLE',
            exitCode: 5,
            reason: `Compose runtime unavailable (${dependency}): ${text(data?.message) ?? 'dependency missing'}`,
            ...(manualPath === null ? {} : { hint: manualPath }),
            cause: error,
        })
    }
    if (code === 'compose_stack_partial_failure') {
        const succeeded = Array.isArray(data?.succeeded)
            ? data.succeeded.filter(
                  (entry): entry is string => typeof entry === 'string'
              )
            : []
        const failed = Array.isArray(data?.failed)
            ? data.failed
                  .map((entry) => {
                      if (typeof entry !== 'object' || entry === null)
                          return null
                      const service = text(
                          (entry as { service?: unknown }).service
                      )
                      const reason = text((entry as { error?: unknown }).error)
                      return service === null
                          ? reason
                          : reason === null
                            ? service
                            : `${service}: ${reason}`
                  })
                  .filter((entry): entry is string => entry !== null)
            : []
        return new CliError({
            code: 'COMPOSE_STACK_PARTIAL_FAILURE',
            exitCode: 1,
            reason: `Compose stack operation failed: ${text(data?.message) ?? 'partial failure'}`,
            details: {
                operationId: text(data?.operationId),
                succeeded,
                failed,
            },
            hint:
                failed.length > 0
                    ? `Failed: ${failed.join('; ')}. Inspect operations for this stack.`
                    : 'Inspect operations for this stack.',
            cause: error,
        })
    }
    if (code === 'compose_stack_ownership_conflict') {
        return new CliError({
            code: 'COMPOSE_STACK_OWNERSHIP_CONFLICT',
            exitCode: 1,
            reason: `Ownership conflict: ${text(data?.message) ?? 'resource owned elsewhere'}`,
            cause: error,
        })
    }
    if (code === 'compose_stack_git_sync_unsupported') {
        const manualPath = text(data?.manualPath)
        return new CliError({
            code: 'COMPOSE_STACK_GIT_SYNC_UNSUPPORTED',
            exitCode: 2,
            reason: `Git sync unsupported: ${text(data?.message) ?? 'provider cannot sync this stack'}`,
            ...(manualPath === null ? {} : { hint: manualPath }),
            cause: error,
        })
    }
    if (code === 'compose_stack_idempotency_conflict') {
        return new CliError({
            code: 'COMPOSE_STACK_IDEMPOTENCY_CONFLICT',
            exitCode: 1,
            reason: `Idempotency key conflict: ${text(data?.message) ?? 'key used for another action'}`,
            cause: error,
        })
    }
    return error
}

function stackLine(
    stack: BffStacksStack | BffStacksList['items'][number]
): string {
    const hash = 'composeHash' in stack ? stack.composeHash.slice(0, 12) : ''
    return `${stack.id}  ${stack.name}  ${stack.environment}  ${stack.status}  ${hash}`.trimEnd()
}

function renderStacks(page: BffStacksList): string {
    if (page.items.length === 0) return 'No compose stacks found.'
    return [
        `Compose stacks (${String(page.items.length)} of ${String(page.total)}):`,
        ...page.items.map((stack) => `  ${stackLine(stack)}`),
    ].join('\n')
}

function renderServices(result: BffStacksStatusResult): string {
    const header = `${result.stack.name} (${result.stack.id}) ${result.stack.status}`
    if (result.services.length === 0) {
        return `${header}\nNo owned engine services reported.`
    }
    return [
        header,
        ...result.services.map(
            (service) =>
                `  ${service.service}  ${service.status}${service.containerId === null ? '' : `  ${service.containerId}`}`
        ),
    ].join('\n')
}

function renderMutation(result: BffStacksMutationResult, verb: string): string {
    return `${verb} ${result.stack.name} (${result.stack.id}): ${result.stack.status} [operation ${result.operation.id} ${result.operation.status}]`
}

function actionBody(expectedRowVersion: number | undefined): {
    readonly expectedRowVersion?: number
} {
    return expectedRowVersion === undefined ? {} : { expectedRowVersion }
}

function withConfirmation(
    options: StackActionOptions,
    action: 'down' | 'redeploy'
): Effect.Effect<boolean, CommandError> {
    if (options.yes) return Effect.succeed(true)
    const confirm = options.confirm
    if (confirm === undefined) {
        return Effect.fail(
            new CliError({
                code: 'CONFIRMATION_REQUIRED',
                exitCode: 1,
                reason: `${action} on stack ${options.stackId} is destructive and needs confirmation, but stdin is non-interactive`,
                hint: `Re-run with --yes to confirm ${action}.`,
            })
        )
    }
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await confirm(
                `Confirm ${action} on stack ${options.stackId}? [y/N] `
            )
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof CliError
                ? cause
                : new CliError({
                      code: 'CONFIRMATION_REQUIRED',
                      exitCode: 1,
                      reason: `Could not read confirmation for ${action}`,
                      hint: 'Re-run with --yes to confirm.',
                      cause,
                  }),
    }).pipe(
        Effect.flatMap((accepted) =>
            accepted
                ? Effect.succeed(true)
                : Effect.fail(
                      new CliError({
                          code: 'ACTION_CANCELLED',
                          exitCode: 1,
                          reason: `${action} cancelled`,
                      })
                  )
        )
    )
}

async function readComposeFile(file: string): Promise<string> {
    try {
        return await readFile(file, 'utf8')
    } catch (cause) {
        throw new CliError({
            code: 'FILE_READ_FAILED',
            exitCode: 2,
            reason: `Could not read compose file '${file}'`,
            cause,
        })
    }
}

export function readComposeFileForStack(
    file: string
): Effect.Effect<string, CliError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await readComposeFile(file)
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof CliError
                ? cause
                : new CliError({
                      code: 'FILE_READ_FAILED',
                      exitCode: 2,
                      reason: `Could not read compose file '${file}'`,
                      cause,
                  }),
    })
}

class StacksCommandServiceImpl implements StacksCommandServiceShape {
    private connect() {
        return Effect.gen({ self: this }, function* () {
            const bff = yield* BffClient
            return (yield* bff.connect()).client
        })
    }

    list(
        options: StacksListOptions
    ): ReturnType<StacksCommandServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const page = yield* client.stacks
                .list({
                    query: {
                        limit: options.limit,
                        offset: options.offset,
                        ...(options.projectId === undefined
                            ? {}
                            : { projectId: options.projectId }),
                        ...(options.environment === undefined
                            ? {}
                            : { environment: options.environment }),
                        ...(options.status === undefined
                            ? {}
                            : { status: options.status }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: page, human: renderStacks(page) }
        }).pipe(Effect.withSpan('cli.stacks.list'))
    }

    show(stackId: string): ReturnType<StacksCommandServiceShape['show']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const stack = yield* client.stacks
                .get({ params: { stackId } })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return {
                data: stack,
                human: `${stackLine(stack)}\ncompose hash: ${stack.composeHash}\ndeployed hash: ${stack.deployedHash ?? '-'}\nrow version: ${String(stack.rowVersion)}\nlast error: ${stack.lastError ?? '-'}`,
            }
        }).pipe(Effect.withSpan('cli.stacks.show'))
    }

    status(stackId: string): ReturnType<StacksCommandServiceShape['status']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .status({ params: { stackId } })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderServices(result) }
        }).pipe(Effect.withSpan('cli.stacks.status'))
    }

    up(
        options: StackActionOptions
    ): ReturnType<StacksCommandServiceShape['up']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .up({
                    params: { stackId: options.stackId },
                    body: actionBody(options.expectedRowVersion),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Up') }
        }).pipe(Effect.withSpan('cli.stacks.up'))
    }

    down(
        options: StackActionOptions
    ): ReturnType<StacksCommandServiceShape['down']> {
        return Effect.gen({ self: this }, function* () {
            const confirmed = yield* withConfirmation(options, 'down')
            if (!confirmed)
                return yield* new CliError({
                    code: 'ACTION_CANCELLED',
                    exitCode: 1,
                    reason: 'down cancelled',
                })
            const client = yield* this.connect()
            const result = yield* client.stacks
                .down({
                    params: { stackId: options.stackId },
                    body: actionBody(options.expectedRowVersion),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Down') }
        }).pipe(Effect.withSpan('cli.stacks.down'))
    }

    redeploy(
        options: StackActionOptions
    ): ReturnType<StacksCommandServiceShape['redeploy']> {
        return Effect.gen({ self: this }, function* () {
            const confirmed = yield* withConfirmation(options, 'redeploy')
            if (!confirmed)
                return yield* new CliError({
                    code: 'ACTION_CANCELLED',
                    exitCode: 1,
                    reason: 'redeploy cancelled',
                })
            const client = yield* this.connect()
            const result = yield* client.stacks
                .redeploy({
                    params: { stackId: options.stackId },
                    body: actionBody(options.expectedRowVersion),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Redeploy') }
        }).pipe(Effect.withSpan('cli.stacks.redeploy'))
    }

    logs(
        options: StackLogsOptions
    ): ReturnType<StacksCommandServiceShape['logs']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .logs({
                    params: { stackId: options.stackId },
                    query: {
                        tail: options.tail,
                        ...(options.service === undefined
                            ? {}
                            : { service: options.service }),
                        ...(options.operationId === undefined
                            ? {}
                            : { operationId: options.operationId }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            const human =
                result.lines.length === 0
                    ? 'No logs available.'
                    : result.lines
                          .map((line) => {
                              const clean = line.line.replace(
                                  /\b(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|APIKEY)=([^\s"']+)/gi,
                                  '$1=[redacted]'
                              )
                              return line.service === null
                                  ? clean
                                  : `[${line.service}] ${clean}`
                          })
                          .join('\n')
            return { data: result, human }
        }).pipe(Effect.withSpan('cli.stacks.logs'))
    }

    operations(
        stackId: string
    ): ReturnType<StacksCommandServiceShape['operations']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .operations({
                    params: { stackId },
                    query: { limit: 20 },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            const human =
                result.items.length === 0
                    ? 'No operations recorded.'
                    : result.items
                          .map(
                              (operation) =>
                                  `${operation.id}  ${operation.action}  ${operation.status}  ${operation.actorLabel}  ${operation.startedAt}`
                          )
                          .join('\n')
            return { data: result, human }
        }).pipe(Effect.withSpan('cli.stacks.operations'))
    }

    create(
        options: StackCreateOptions
    ): ReturnType<StacksCommandServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .create({
                    body: {
                        projectId: options.projectId,
                        environment: options.environment,
                        name: options.name,
                        composePath: options.composePath,
                        composeContent: options.composeContent,
                        profiles: [...options.profiles],
                        envRefs: [...options.envRefs],
                        ...(options.expectedComposeHash === undefined
                            ? {}
                            : {
                                  expectedComposeHash:
                                      options.expectedComposeHash,
                              }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Created') }
        }).pipe(Effect.withSpan('cli.stacks.create'))
    }

    adopt(
        options: StackAdoptOptions
    ): ReturnType<StacksCommandServiceShape['adopt']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .adopt({
                    body: {
                        projectId: options.projectId,
                        environment: options.environment,
                        name: options.name,
                        adoptExisting: true,
                        composePath: options.composePath,
                        composeContent: options.composeContent,
                        profiles: [...options.profiles],
                        envRefs: [...options.envRefs],
                        ...(options.expectedComposeHash === undefined
                            ? {}
                            : {
                                  expectedComposeHash:
                                      options.expectedComposeHash,
                              }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Adopted') }
        }).pipe(Effect.withSpan('cli.stacks.adopt'))
    }

    update(
        options: StackUpdateOptions
    ): ReturnType<StacksCommandServiceShape['update']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .update({
                    params: { stackId: options.stackId },
                    body: {
                        expectedRowVersion: options.expectedRowVersion,
                        ...(options.composePath === undefined
                            ? {}
                            : { composePath: options.composePath }),
                        ...(options.composeContent === undefined
                            ? {}
                            : { composeContent: options.composeContent }),
                        ...(options.profiles === undefined
                            ? {}
                            : { profiles: [...options.profiles] }),
                        ...(options.envRefs === undefined
                            ? {}
                            : { envRefs: [...options.envRefs] }),
                        ...(options.expectedComposeHash === undefined
                            ? {}
                            : {
                                  expectedComposeHash:
                                      options.expectedComposeHash,
                              }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Updated') }
        }).pipe(Effect.withSpan('cli.stacks.update'))
    }

    gitSync(
        options: StackGitSyncOptions
    ): ReturnType<StacksCommandServiceShape['gitSync']> {
        return Effect.gen({ self: this }, function* () {
            const client = yield* this.connect()
            const result = yield* client.stacks
                .gitSync({
                    params: { stackId: options.stackId },
                    body: actionBody(options.expectedRowVersion),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(translateStackFailure(error))
                    )
                )
            return { data: result, human: renderMutation(result, 'Synced') }
        }).pipe(Effect.withSpan('cli.stacks.gitSync'))
    }
}

export class StacksCommandService extends Context.Service<
    StacksCommandService,
    StacksCommandServiceShape
>()('cli/commands/StacksCommandService') {
    static readonly live = StacksCommandServiceImpl
}
