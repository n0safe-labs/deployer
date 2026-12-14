import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { ServiceList } from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { ServicesCommandService } from './services.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const redeployInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        environment: z.string().min(1).max(128).optional(),
    }),
})

const createInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        group: z.string().trim().min(1),
        source: z.enum(['git', 'image']).default('image'),
        repository: z.string().trim().min(1).max(500).optional(),
        image: z.string().trim().min(1).max(500).optional(),
        branch: z.string().trim().min(1).max(200).optional(),
        port: z.coerce.number().int().min(1).max(65535).optional(),
        kind: z
            .enum(['application', 'worker', 'database'])
            .default('application'),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List services, optionally narrowed to one project',
})
@Injectable()
export class ServicesListCommand extends CliCommand<
    ServicesCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ServiceList>,
        CommandError,
        ServicesCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServicesCommandService
            return yield* service.list({
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.services.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only services of this project',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-100, default 20)',
    })
    parseLimit(value: string): string {
        return value
    }

    @Option({
        flags: '--offset <count>',
        description: 'Rows to skip (default 0)',
    })
    parseOffset(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'create',
    description: 'Create a service in a group',
})
@Injectable()
export class ServicesCreateCommand extends CliCommand<
    ServicesCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly id: string; readonly name: string }>,
        CommandError,
        ServicesCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [name] = parsed.data.args
            if (name === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a service name is required' },
                ])
            }
            if (
                parsed.data.options.source === 'git' &&
                parsed.data.options.repository === undefined
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'repository'],
                        message: '--repository is required for a git service',
                    },
                ])
            }
            if (
                parsed.data.options.source === 'image' &&
                parsed.data.options.image === undefined
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'image'],
                        message: '--image is required for an image service',
                    },
                ])
            }
            const service = yield* ServicesCommandService
            return yield* service.create({
                name,
                groupId: parsed.data.options.group,
                source: parsed.data.options.source,
                ...(parsed.data.options.repository === undefined
                    ? {}
                    : { repositoryUrl: parsed.data.options.repository }),
                ...(parsed.data.options.image === undefined
                    ? {}
                    : { image: parsed.data.options.image }),
                ...(parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }),
                ...(parsed.data.options.port === undefined
                    ? {}
                    : { port: parsed.data.options.port }),
                kind: parsed.data.options.kind,
            })
        }).pipe(Effect.withSpan('cli.services.create.command'))
    }

    @Option({
        flags: '--group <id>',
        description: 'Group (project) the service lives in',
    })
    parseGroup(value: string): string {
        return value
    }

    @Option({
        flags: '--source <source>',
        description: 'git | image (default image)',
    })
    parseSource(value: string): string {
        return value
    }

    @Option({
        flags: '--repository <url>',
        description: 'Git repository URL (git services)',
    })
    parseRepository(value: string): string {
        return value
    }

    @Option({
        flags: '--image <image>',
        description: 'Container image reference (image services)',
    })
    parseImage(value: string): string {
        return value
    }

    @Option({
        flags: '--branch <name>',
        description: 'Git branch (git services)',
    })
    parseBranch(value: string): string {
        return value
    }

    @Option({
        flags: '--port <port>',
        description: 'Container port',
    })
    parsePort(value: string): string {
        return value
    }

    @Option({
        flags: '--kind <kind>',
        description: 'application | worker | database',
    })
    parseKind(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'redeploy',
    description: 'Start a new release of one service',
})
@Injectable()
export class ServicesRedeployCommand extends CliCommand<
    ServicesCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{
            readonly releaseId: string
            readonly status: string
            readonly message: string
        }>,
        CommandError,
        ServicesCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = redeployInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId] = parsed.data.args
            if (serviceId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a service id is required' },
                ])
            }
            const service = yield* ServicesCommandService
            return yield* service.redeploy({
                serviceId,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
            })
        }).pipe(Effect.withSpan('cli.services.redeploy.command'))
    }

    @Option({
        flags: '--environment <name>',
        description: 'Release into this environment (name, slug or id)',
    })
    parseEnvironment(value: string): string {
        return value
    }
}

@Command({
    name: 'services',
    description: 'List and create services, and redeploy one',
    subCommands: [
        ServicesListCommand,
        ServicesCreateCommand,
        ServicesRedeployCommand,
    ],
})
@Injectable()
export class ServicesCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message: 'choose `services list` or `services redeploy`',
                },
            ])
        )
    }
}
