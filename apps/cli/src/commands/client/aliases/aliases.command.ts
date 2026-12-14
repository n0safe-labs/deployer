import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ReleaseStarted,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import {
    CliOutput,
    type CommandResult,
} from '../../../runtime/output-errors/cli-output'
import { Command, Option } from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    ContainersCommandService,
    type ContainerExecView,
} from '../containers/containers.service'
import { DeploymentsCommandService } from '../deployments/deployments.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CliOutputShape } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type DeployRequirements =
    DeploymentsCommandService | BffClient | CredentialStore | CliOutput

type ExecRequirements =
    ContainersCommandService | BffClient | CredentialStore | CliOutput

const deployInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        environment: z.string().trim().min(1).max(128).optional(),
        branch: z.string().trim().min(1).max(255).optional(),
        commit: z.string().trim().min(4).max(64).optional(),
        tag: z.string().trim().min(1).max(255).optional(),
    }),
})

const rollbackInput = z.object({
    args: z.array(z.string()).min(1).max(2),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

const shells = ['bash', 'sh', 'zsh', 'ash'] as const

const execInput = z.object({
    args: z.array(z.string()).min(2),
    options: globalOptions.extend({
        shell: z.enum(shells).default('sh'),
        user: z.string().trim().min(1).max(128).optional(),
        workdir: z.string().trim().min(1).max(4096).optional(),
    }),
})

@Command({
    name: 'deploy',
    description: 'Deprecated alias of `deployments create`',
})
@Injectable()
export class DeployAliasCommand extends CliCommand<DeployRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseTriggerResult>,
        CommandError,
        DeployRequirements
    > {
        return Effect.gen(function* () {
            const parsed = deployInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId] = parsed.data.args
            if (serviceId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a service id is required',
                    },
                ])
            }
            const output = yield* CliOutput
            yield* deprecate(output, 'deploy', 'deployments create')
            const service = yield* DeploymentsCommandService
            return yield* service.create({
                serviceId,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
                ...(parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }),
                ...(parsed.data.options.commit === undefined
                    ? {}
                    : { commit: parsed.data.options.commit }),
                ...(parsed.data.options.tag === undefined
                    ? {}
                    : { tag: parsed.data.options.tag }),
            })
        }).pipe(Effect.withSpan('cli.deploy.alias.command'))
    }

    @Option({
        flags: '-e, --environment <name>',
        description: 'Application environment (name, slug or id)',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--branch <name>',
        description: 'Git branch to deploy (git services only)',
    })
    parseBranch(value: string): string {
        return value
    }

    @Option({
        flags: '--commit <sha>',
        description: 'Git commit to deploy (git services only)',
    })
    parseCommit(value: string): string {
        return value
    }

    @Option({
        flags: '--tag <name>',
        description: 'Git tag to deploy (git services only)',
    })
    parseTag(value: string): string {
        return value
    }
}

@Command({
    name: 'rollback',
    description: 'Deprecated alias of `deployments rollback`',
})
@Injectable()
export class RollbackAliasCommand extends CliCommand<DeployRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        DeployRequirements
    > {
        return Effect.gen(function* () {
            const parsed = rollbackInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId, targetId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a release id is required',
                    },
                ])
            }
            const output = yield* CliOutput
            yield* deprecate(output, 'rollback', 'deployments rollback')
            const service = yield* DeploymentsCommandService
            return yield* service.rollback({
                releaseId,
                ...(targetId === undefined ? {} : { targetId }),
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.rollback.alias.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Record why the rollback was started',
    })
    parseReason(value: string): string {
        return value
    }
}

@Command({
    name: 'exec',
    description: 'Deprecated alias of `containers exec`',
})
@Injectable()
export class ExecAliasCommand extends CliCommand<ExecRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ContainerExecView>,
        CommandError,
        ExecRequirements
    > {
        return Effect.gen(function* () {
            const parsed = execInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [containerId, ...command] = parsed.data.args
            if (containerId === undefined || command.length === 0) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a container id and a command are required: `exec <id> -- <cmd...>`',
                    },
                ])
            }
            const output = yield* CliOutput
            yield* deprecate(output, 'exec', 'containers exec')
            const service = yield* ContainersCommandService
            return yield* service.exec({
                containerId,
                command,
                shell: parsed.data.options.shell,
                ...(parsed.data.options.user === undefined
                    ? {}
                    : { user: parsed.data.options.user }),
                ...(parsed.data.options.workdir === undefined
                    ? {}
                    : { workingDir: parsed.data.options.workdir }),
            })
        }).pipe(Effect.withSpan('cli.exec.alias.command'))
    }

    @Option({
        flags: '--shell <shell>',
        description: `Shell to open: ${shells.join(' | ')} (default sh)`,
    })
    parseShell(value: string): string {
        return value
    }

    @Option({
        flags: '--user <name>',
        description: 'Run the command as this container user',
    })
    parseUser(value: string): string {
        return value
    }

    @Option({
        flags: '--workdir <path>',
        description: 'Working directory inside the container',
    })
    parseWorkdir(value: string): string {
        return value
    }
}

function deprecate(
    output: CliOutputShape,
    alias: string,
    replacement: string
): Effect.Effect<void> {
    return output.log({
        level: 'warn',
        message: `\`${alias}\` is deprecated; use \`${replacement}\`.`,
    })
}
