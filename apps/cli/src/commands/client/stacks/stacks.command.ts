import { createInterface } from 'node:readline/promises'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    StacksCommandService,
    readComposeFileForStack,
    type StackActionOptions,
} from './stacks.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = StacksCommandService | BffClient | CredentialStore

const STACK_STATUSES = [
    'stopped',
    'deploying',
    'running',
    'degraded',
    'failed',
    'removing',
] as const

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().trim().min(1).max(128).optional(),
        environment: z.string().trim().min(1).max(128).optional(),
        status: z.enum(STACK_STATUSES).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const idInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const actionInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        expectedRowVersion: z.coerce.number().int().min(1).optional(),
    }),
})

const logsInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        tail: z.coerce.number().int().min(1).max(1000).default(200),
        service: z.string().trim().min(1).max(128).optional(),
        operation: z.uuid().optional(),
    }),
})

const createInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.uuid(),
        environment: z.string().trim().min(1).max(128),
        name: z
            .string()
            .trim()
            .min(1)
            .max(63)
            .regex(/^[a-z0-9][a-z0-9-]*$/),
        file: z.string().trim().min(1).default('compose.yaml'),
        composePath: z.string().trim().min(1).max(255).default('compose.yaml'),
        profiles: z.string().trim().max(1000).optional(),
        envRefs: z.string().trim().max(4000).optional(),
        expectedHash: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .optional(),
    }),
})

const updateInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        expectedRowVersion: z.coerce.number().int().min(1),
        file: z.string().trim().min(1).optional(),
        composePath: z.string().trim().min(1).max(255).optional(),
        profiles: z.string().trim().max(1000).optional(),
        envRefs: z.string().trim().max(4000).optional(),
        expectedHash: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .optional(),
    }),
})

const syncInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        expectedRowVersion: z.coerce.number().int().min(1).optional(),
    }),
})

function csv(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

function singleId(
    args: readonly string[],
    label: string
): Effect.Effect<string, CommandUsageError> {
    const value = args[0]
    if (value === undefined || value.trim() === '') {
        return Effect.fail(
            new CommandUsageError([
                { path: ['args'], message: `a ${label} id is required` },
            ])
        )
    }
    return Effect.succeed(value)
}

async function confirmStackAction(prompt: string): Promise<boolean> {
    const readline = createInterface({
        input: process.stdin,
        output: process.stderr,
    })
    try {
        const answer = await readline.question(prompt)
        return /^y(es)?$/i.test(answer.trim())
    } finally {
        readline.close()
    }
}

function actionOptions(
    stackId: string,
    expectedRowVersion: number | undefined,
    yes: boolean
): StackActionOptions {
    return {
        stackId,
        yes,
        ...(expectedRowVersion === undefined ? {} : { expectedRowVersion }),
        ...(process.stdin.isTTY ? { confirm: confirmStackAction } : {}),
    }
}

@SubCommand({
    name: 'list',
    description: 'List persisted compose stacks',
})
@Injectable()
export class StacksListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* StacksCommandService
            return yield* service.list({
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
                ...(parsed.data.options.status === undefined
                    ? {}
                    : { status: parsed.data.options.status }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.stacks.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only stacks of this project',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description: 'Only stacks of this environment',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--status <status>',
        description: `Only stacks in status: ${STACK_STATUSES.join(' | ')}`,
    })
    parseStatus(value: string): string {
        return value
    }

    @Option({ flags: '--limit <count>', description: 'Page size (1-100)' })
    parseLimit(value: string): string {
        return value
    }

    @Option({ flags: '--offset <count>', description: 'Rows to skip' })
    parseOffset(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'show',
    description: 'Show one compose stack with its persisted compose hash',
})
@Injectable()
export class StacksShowCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.show(stackId)
        }).pipe(Effect.withSpan('cli.stacks.show.command'))
    }
}

@SubCommand({
    name: 'status',
    description: 'Intersect persisted stack state with live engine services',
})
@Injectable()
export class StacksStatusCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.status(stackId)
        }).pipe(Effect.withSpan('cli.stacks.status.command'))
    }
}

@SubCommand({
    name: 'up',
    description: 'Apply the persisted compose file and start owned services',
})
@Injectable()
export class StacksUpCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = actionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.up(
                actionOptions(
                    stackId,
                    parsed.data.options.expectedRowVersion,
                    parsed.data.options.yes
                )
            )
        }).pipe(Effect.withSpan('cli.stacks.up.command'))
    }

    @Option({
        flags: '--expected-row-version <n>',
        description: 'Fail if the stack row version changed',
    })
    parseExpectedRowVersion(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'down',
    description:
        'Stop and remove owned stack resources (requires --yes or TTY confirm)',
})
@Injectable()
export class StacksDownCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = actionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.down(
                actionOptions(
                    stackId,
                    parsed.data.options.expectedRowVersion,
                    parsed.data.options.yes
                )
            )
        }).pipe(Effect.withSpan('cli.stacks.down.command'))
    }

    @Option({
        flags: '--expected-row-version <n>',
        description: 'Fail if the stack row version changed',
    })
    parseExpectedRowVersion(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'redeploy',
    description:
        'Re-apply the persisted compose file (requires --yes or TTY confirm)',
})
@Injectable()
export class StacksRedeployCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = actionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.redeploy(
                actionOptions(
                    stackId,
                    parsed.data.options.expectedRowVersion,
                    parsed.data.options.yes
                )
            )
        }).pipe(Effect.withSpan('cli.stacks.redeploy.command'))
    }

    @Option({
        flags: '--expected-row-version <n>',
        description: 'Fail if the stack row version changed',
    })
    parseExpectedRowVersion(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'logs',
    description: 'Read bounded stack logs (tail max 1000)',
})
@Injectable()
export class StacksLogsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = logsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.logs({
                stackId,
                tail: parsed.data.options.tail,
                ...(parsed.data.options.service === undefined
                    ? {}
                    : { service: parsed.data.options.service }),
                ...(parsed.data.options.operation === undefined
                    ? {}
                    : { operationId: parsed.data.options.operation }),
            })
        }).pipe(Effect.withSpan('cli.stacks.logs.command'))
    }

    @Option({
        flags: '--tail <count>',
        description: 'Tail lines (1-1000, default 200)',
    })
    parseTail(value: string): string {
        return value
    }

    @Option({ flags: '--service <name>', description: 'Only this service' })
    parseService(value: string): string {
        return value
    }

    @Option({
        flags: '--operation <id>',
        description: 'Include the excerpt of one operation',
    })
    parseOperation(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'operations',
    description: 'List the stack operation ledger',
})
@Injectable()
export class StacksOperationsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.operations(stackId)
        }).pipe(Effect.withSpan('cli.stacks.operations.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Create a persisted compose stack from a local file',
})
@Injectable()
export class StacksCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const composeContent = yield* readComposeFileForStack(
                parsed.data.options.file
            )
            const service = yield* StacksCommandService
            return yield* service.create({
                projectId: parsed.data.options.project,
                environment: parsed.data.options.environment,
                name: parsed.data.options.name,
                composePath: parsed.data.options.composePath,
                composeContent,
                profiles: csv(parsed.data.options.profiles),
                envRefs: csv(parsed.data.options.envRefs),
                ...(parsed.data.options.expectedHash === undefined
                    ? {}
                    : {
                          expectedComposeHash: parsed.data.options.expectedHash,
                      }),
            })
        }).pipe(Effect.withSpan('cli.stacks.create.command'))
    }

    @Option({ flags: '--project <id>', description: 'Project UUID' })
    parseProject(value: string): string {
        return value
    }

    @Option({ flags: '--environment <name>', description: 'Environment name' })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({ flags: '--name <name>', description: 'Lowercase stack name' })
    parseName(value: string): string {
        return value
    }

    @Option({
        flags: '--file <path>',
        description: 'Local compose file to read (default compose.yaml)',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--compose-path <path>',
        description: 'In-stack compose path',
    })
    parseComposePath(value: string): string {
        return value
    }

    @Option({ flags: '--profiles <csv>', description: 'Compose profiles' })
    parseProfiles(value: string): string {
        return value
    }

    @Option({
        flags: '--env-refs <csv>',
        description: 'Env ref names (never values)',
    })
    parseEnvRefs(value: string): string {
        return value
    }

    @Option({
        flags: '--expected-hash <sha256>',
        description: 'Expected content hash',
    })
    parseExpectedHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'adopt',
    description:
        'Adopt existing compose resources by label into a persisted stack',
})
@Injectable()
export class StacksAdoptCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const composeContent = yield* readComposeFileForStack(
                parsed.data.options.file
            )
            const service = yield* StacksCommandService
            return yield* service.adopt({
                projectId: parsed.data.options.project,
                environment: parsed.data.options.environment,
                name: parsed.data.options.name,
                composePath: parsed.data.options.composePath,
                composeContent,
                profiles: csv(parsed.data.options.profiles),
                envRefs: csv(parsed.data.options.envRefs),
                ...(parsed.data.options.expectedHash === undefined
                    ? {}
                    : {
                          expectedComposeHash: parsed.data.options.expectedHash,
                      }),
            })
        }).pipe(Effect.withSpan('cli.stacks.adopt.command'))
    }

    @Option({ flags: '--project <id>', description: 'Project UUID' })
    parseProject(value: string): string {
        return value
    }

    @Option({ flags: '--environment <name>', description: 'Environment name' })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--name <name>',
        description: 'Compose project name to adopt',
    })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--file <path>', description: 'Local compose file' })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--compose-path <path>',
        description: 'In-stack compose path',
    })
    parseComposePath(value: string): string {
        return value
    }

    @Option({ flags: '--profiles <csv>', description: 'Compose profiles' })
    parseProfiles(value: string): string {
        return value
    }

    @Option({
        flags: '--env-refs <csv>',
        description: 'Env ref names (never values)',
    })
    parseEnvRefs(value: string): string {
        return value
    }

    @Option({
        flags: '--expected-hash <sha256>',
        description: 'Expected content hash',
    })
    parseExpectedHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'update',
    description: 'Update a stack compose file using its expected row version',
})
@Injectable()
export class StacksUpdateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = updateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const composeContent =
                parsed.data.options.file === undefined
                    ? undefined
                    : yield* readComposeFileForStack(parsed.data.options.file)
            const service = yield* StacksCommandService
            return yield* service.update({
                stackId,
                expectedRowVersion: parsed.data.options.expectedRowVersion,
                ...(parsed.data.options.composePath === undefined
                    ? {}
                    : { composePath: parsed.data.options.composePath }),
                ...(composeContent === undefined ? {} : { composeContent }),
                ...(parsed.data.options.profiles === undefined
                    ? {}
                    : { profiles: csv(parsed.data.options.profiles) }),
                ...(parsed.data.options.envRefs === undefined
                    ? {}
                    : { envRefs: csv(parsed.data.options.envRefs) }),
                ...(parsed.data.options.expectedHash === undefined
                    ? {}
                    : {
                          expectedComposeHash: parsed.data.options.expectedHash,
                      }),
            })
        }).pipe(Effect.withSpan('cli.stacks.update.command'))
    }

    @Option({
        flags: '--expected-row-version <n>',
        description: 'Required current stack row version',
    })
    parseExpectedRowVersion(value: string): string {
        return value
    }

    @Option({
        flags: '--file <path>',
        description: 'Local compose file to upload',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--compose-path <path>',
        description: 'In-stack compose path',
    })
    parseComposePath(value: string): string {
        return value
    }

    @Option({ flags: '--profiles <csv>', description: 'Compose profiles' })
    parseProfiles(value: string): string {
        return value
    }

    @Option({
        flags: '--env-refs <csv>',
        description: 'Env ref names (never values)',
    })
    parseEnvRefs(value: string): string {
        return value
    }

    @Option({
        flags: '--expected-hash <sha256>',
        description: 'Expected content hash',
    })
    parseExpectedHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'git-sync',
    description:
        'Request a git sync; refuses unsupported providers with the paste manual path',
})
@Injectable()
export class StacksGitSyncCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = syncInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const stackId = yield* singleId(parsed.data.args, 'stack')
            const service = yield* StacksCommandService
            return yield* service.gitSync({
                stackId,
                ...(parsed.data.options.expectedRowVersion === undefined
                    ? {}
                    : {
                          expectedRowVersion:
                              parsed.data.options.expectedRowVersion,
                      }),
            })
        }).pipe(Effect.withSpan('cli.stacks.gitSync.command'))
    }

    @Option({
        flags: '--expected-row-version <n>',
        description: 'Fail if the stack row version changed',
    })
    parseExpectedRowVersion(value: string): string {
        return value
    }
}

@Command({
    name: 'stacks',
    description: 'Manage persisted compose stacks and their lifecycle',
    subCommands: [
        StacksListCommand,
        StacksShowCommand,
        StacksStatusCommand,
        StacksUpCommand,
        StacksDownCommand,
        StacksRedeployCommand,
        StacksLogsCommand,
        StacksOperationsCommand,
        StacksCreateCommand,
        StacksAdoptCommand,
        StacksUpdateCommand,
        StacksGitSyncCommand,
    ],
})
@Injectable()
export class StacksCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `stacks list|show|status|up|down|redeploy|logs|operations|create|adopt|update|git-sync`',
                },
            ])
        )
    }
}
