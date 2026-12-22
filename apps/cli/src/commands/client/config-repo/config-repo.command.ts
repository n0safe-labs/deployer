import { createInterface } from 'node:readline/promises'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import {
    CliError,
    CommandUsageError,
} from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { ConfigRepoCommandService } from './config-repo.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = ConfigRepoCommandService | BffClient | CredentialStore

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const branchOptions = globalOptions.extend({
    branch: z.string().trim().min(1).optional(),
})

const commitOptions = globalOptions.extend({
    commit: z
        .string()
        .trim()
        .min(7)
        .max(64)
        .regex(/^[0-9a-f]+$/, 'a git commit sha')
        .optional(),
})

const pullSchema = z.object({
    args: z.array(z.string()).max(0),
    options: branchOptions,
})

const planSchema = z.object({
    args: z.array(z.string()).max(0),
    options: commitOptions,
})

const driftSchema = z.object({
    args: z.array(z.string()).max(0),
    options: commitOptions,
})

const publishSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        file: z.string().trim().min(1),
        path: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .regex(/^[a-zA-Z0-9._/-]+$/, 'a repository path'),
        mode: z.enum(['push', 'pull-request']).default('push'),
        message: z.string().trim().min(1).max(500).default('Update config'),
        branch: z.string().trim().min(1).max(200).optional(),
    }),
})

const connectSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        name: z.string().trim().min(1).max(100),
        remoteUrl: z.string().trim().min(1).max(2000),
        provider: z
            .enum(['github', 'gitlab', 'bitbucket', 'gitea', 'generic'])
            .optional(),
        branch: z.string().trim().min(1).max(200).optional(),
        tokenEnv: z.string().trim().min(1).optional(),
    }),
})

const disconnectSchema = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const applySchema = z.object({
    args: z.array(z.string()).max(0),
    options: commitOptions.extend({
        commit: z
            .string()
            .trim()
            .min(7)
            .max(64)
            .regex(/^[0-9a-f]+$/, 'a git commit sha'),
        planHash: z.string().trim().min(1).max(500),
    }),
})

const rollbackSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        toCommit: z
            .string()
            .trim()
            .min(7)
            .max(64)
            .regex(/^[0-9a-f]+$/, 'a git commit sha'),
        planHash: z.string().trim().min(1).max(500).optional(),
    }),
})

const limitSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
})

/**
 * Interactive confirmation for a mutating config-repo action. In a non-TTY
 * session it refuses loudly (never guesses); `--yes` is the explicit opt-in.
 */
export async function confirmConfigRepoChange(label: string): Promise<boolean> {
    if (!process.stdin.isTTY) {
        throw new CliError({
            code: 'CONFIRMATION_REQUIRED',
            exitCode: 1,
            reason: 'this action needs confirmation, but stdin is not interactive',
            hint: 'Review the plan/preview, then re-run with --yes to confirm the exact hash/commit.',
        })
    }
    const readline = createInterface({
        input: process.stdin,
        output: process.stderr,
    })
    try {
        const answer = await readline.question(label)
        return /^y(es)?$/i.test(answer.trim())
    } finally {
        readline.close()
    }
}

@SubCommand({
    name: 'status',
    description: 'Show repository HEAD, redacted remote, dirty state and trust',
})
@Injectable()
export class ConfigRepoStatusCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.status()
        }).pipe(Effect.withSpan('cli.config-repo.status.command'))
    }
}

@SubCommand({
    name: 'connections',
    description: 'List active configuration repository connections',
})
@Injectable()
export class ConfigRepoConnectionsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.connections()
        }).pipe(Effect.withSpan('cli.config-repo.connections.command'))
    }
}

@SubCommand({
    name: 'connect',
    description:
        'Connect a tenant repository (proves remote with git; token is write-only)',
})
@Injectable()
export class ConfigRepoConnectCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = connectSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            let accessToken: string | undefined
            if (parsed.data.options.tokenEnv !== undefined) {
                const value = process.env[parsed.data.options.tokenEnv]
                if (value === undefined || value.trim() === '') {
                    return yield* new CommandUsageError([
                        {
                            path: ['options', 'tokenEnv'],
                            message:
                                'the named environment variable is not set or empty',
                        },
                    ])
                }
                accessToken = value.trim()
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.connect({
                name: parsed.data.options.name,
                remoteUrl: parsed.data.options.remoteUrl,
                ...(parsed.data.options.provider === undefined
                    ? {}
                    : { provider: parsed.data.options.provider }),
                ...(parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }),
                ...(accessToken === undefined ? {} : { accessToken }),
            })
        }).pipe(Effect.withSpan('cli.config-repo.connect.command'))
    }

    @Option({ flags: '--name <name>', description: 'Connection label' })
    parseName(value: string): string {
        return value
    }

    @Option({
        flags: '--remote-url <url>',
        description: 'Credential-free git remote URL',
    })
    parseRemoteUrl(value: string): string {
        return value
    }

    @Option({
        flags: '--provider <provider>',
        description: 'github | gitlab | bitbucket | gitea | generic',
    })
    parseProvider(value: string): string {
        return value
    }

    @Option({
        flags: '--branch <name>',
        description: 'Branch (default main)',
    })
    parseBranch(value: string): string {
        return value
    }

    @Option({
        flags: '--token-env <var>',
        description:
            'Environment variable holding the write-only access token (never echoed)',
    })
    parseTokenEnv(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'disconnect',
    description: 'Disconnect a repository connection (keeps revision history)',
})
@Injectable()
export class ConfigRepoDisconnectCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = disconnectSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [connectionId] = parsed.data.args
            if (connectionId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a connection id is required' },
                ])
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.disconnect(
                connectionId,
                parsed.data.options.yes,
                confirmConfigRepoChange
            )
        }).pipe(Effect.withSpan('cli.config-repo.disconnect.command'))
    }
}

@SubCommand({
    name: 'pull',
    description: 'Fast-forward the local repository from its remote (sync)',
})
@Injectable()
export class ConfigRepoPullCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = pullSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.pull(
                parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }
            )
        }).pipe(Effect.withSpan('cli.config-repo.pull.command'))
    }

    @Option({ flags: '--branch <name>', description: 'Remote branch' })
    parseBranch(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'plan',
    description: 'Diff a repository commit against live state (no effects)',
})
@Injectable()
export class ConfigRepoPlanCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = planSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.plan(
                parsed.data.options.commit === undefined
                    ? {}
                    : { commit: parsed.data.options.commit }
            )
        }).pipe(Effect.withSpan('cli.config-repo.plan.command'))
    }

    @Option({
        flags: '--commit <sha>',
        description: 'Commit sha (defaults to HEAD)',
    })
    parseCommit(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'drift',
    description: 'Show drift between the applied commit and live state',
})
@Injectable()
export class ConfigRepoDriftCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = driftSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.drift(
                parsed.data.options.commit === undefined
                    ? {}
                    : { commit: parsed.data.options.commit }
            )
        }).pipe(Effect.withSpan('cli.config-repo.drift.command'))
    }

    @Option({
        flags: '--commit <sha>',
        description: 'Commit sha (defaults to the last applied commit)',
    })
    parseCommit(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'apply',
    description:
        'Apply an approved plan (requires exact hash + --yes or confirm)',
})
@Injectable()
export class ConfigRepoApplyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = applySchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.apply({
                commit: parsed.data.options.commit,
                planHash: parsed.data.options.planHash,
                yes: parsed.data.options.yes,
                confirm: confirmConfigRepoChange,
            })
        }).pipe(Effect.withSpan('cli.config-repo.apply.command'))
    }

    @Option({ flags: '--commit <sha>', description: 'Approved commit sha' })
    parseCommit(value: string): string {
        return value
    }

    @Option({
        flags: '--plan-hash <hash>',
        description: 'Approved plan hash',
    })
    parsePlanHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'rollback',
    description: 'Roll back by re-applying a prior applied commit',
})
@Injectable()
export class ConfigRepoRollbackCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = rollbackSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.rollback({
                toCommit: parsed.data.options.toCommit,
                ...(parsed.data.options.planHash === undefined
                    ? {}
                    : { planHash: parsed.data.options.planHash }),
                yes: parsed.data.options.yes,
                confirm: confirmConfigRepoChange,
            })
        }).pipe(Effect.withSpan('cli.config-repo.rollback.command'))
    }

    @Option({
        flags: '--to-commit <sha>',
        description: 'Target applied commit sha',
    })
    parseToCommit(value: string): string {
        return value
    }

    @Option({
        flags: '--plan-hash <hash>',
        description: 'Expected rollback plan hash (optional)',
    })
    parsePlanHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'history',
    description: 'Show the applied/rolled-back config revision ledger',
})
@Injectable()
export class ConfigRepoHistoryCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = limitSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.history(parsed.data.options.limit)
        }).pipe(Effect.withSpan('cli.config-repo.history.command'))
    }

    @Option({ flags: '--limit <n>', description: 'Maximum revisions' })
    parseLimit(value: string): number {
        return Number(value)
    }
}

@SubCommand({
    name: 'publish',
    description:
        'Preview and publish one local file to a repository path (requires exact preview hash; push or pull-request)',
})
@Injectable()
export class ConfigRepoPublishCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = publishSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigRepoCommandService
            return yield* service.publish({
                file: parsed.data.options.file,
                path: parsed.data.options.path,
                mode: parsed.data.options.mode,
                message: parsed.data.options.message,
                ...(parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }),
                yes: parsed.data.options.yes,
                confirm: confirmConfigRepoChange,
            })
        }).pipe(Effect.withSpan('cli.config-repo.publish.command'))
    }

    @Option({
        flags: '-f, --file <path>',
        description: 'Local file to publish',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--path <repo-path>',
        description:
            'Repository-relative target path (projects/..., services/...)',
    })
    parsePath(value: string): string {
        return value
    }

    @Option({
        flags: '--mode <mode>',
        description: 'push | pull-request (default push)',
    })
    parseMode(value: string): string {
        return value
    }

    @Option({
        flags: '--message <text>',
        description: 'Commit message (default "Update config")',
    })
    parseMessage(value: string): string {
        return value
    }

    @Option({
        flags: '--branch <name>',
        description: 'Target branch (optional)',
    })
    parseBranch(value: string): string {
        return value
    }
}

@Command({
    name: 'config-repo',
    description:
        'Manage the git-backed configuration repository: status, connections, pull, plan, apply, rollback, drift, history and publish',
    subCommands: [
        ConfigRepoStatusCommand,
        ConfigRepoConnectionsCommand,
        ConfigRepoConnectCommand,
        ConfigRepoDisconnectCommand,
        ConfigRepoPullCommand,
        ConfigRepoPlanCommand,
        ConfigRepoDriftCommand,
        ConfigRepoApplyCommand,
        ConfigRepoRollbackCommand,
        ConfigRepoHistoryCommand,
        ConfigRepoPublishCommand,
    ],
})
@Injectable()
export class ConfigRepoCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `config-repo status`, `connections`, `connect`, `disconnect`, `pull`, `plan`, `drift`, `apply`, `rollback`, `history` or `publish`',
                },
            ])
        )
    }
}
