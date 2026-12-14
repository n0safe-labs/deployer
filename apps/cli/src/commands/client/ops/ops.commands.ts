import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { platformStatusSchema } from '@deployer/bff-contracts/modules/health'

import { BffClient } from '../../../client/bff-client'
import { Command } from '../../../runtime/command/effect-command'
import {
    CliUnavailableError,
    CommandUsageError,
} from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

type ClientRequirements = BffClient | CredentialStore

@Command({
    name: 'health',
    description: 'Show the platform health roll-up',
})
@Injectable()
export class HealthCommand extends CliCommand<ClientRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, ClientRequirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const bff = yield* BffClient
            const { client, credential, apiUrl } = yield* bff.connect({
                requireCredential: false,
            })
            if (credential !== null) {
                const health = yield* client.platform.health({})
                return {
                    data: health,
                    human: `Platform ${health.state}.`,
                    ...(health.state === 'healthy'
                        ? {}
                        : { exitCode: 4 as const }),
                }
            }
            const endpoint = `${apiUrl}/health/status`
            const status = yield* Effect.tryPromise({
                try: async () => {
                    const response = await fetch(endpoint, {
                        method: 'GET',
                        signal: AbortSignal.timeout(5_000),
                    })
                    if (!response.ok) {
                        throw new Error(
                            `public platform status answered ${String(response.status)}`
                        )
                    }
                    const body: unknown = await response.json()
                    return platformStatusSchema.parse(body)
                },
                catch: () =>
                    new CliUnavailableError(
                        `Could not read the public platform status from ${endpoint}.`
                    ),
            })
            return {
                data: status,
                human: `Platform ${status.status}.`,
                ...(status.status === 'healthy'
                    ? {}
                    : status.status === 'degraded'
                      ? { exitCode: 4 as const }
                      : { exitCode: 5 as const }),
            }
        }).pipe(Effect.withSpan('cli.health.command'))
    }
}

@Command({
    name: 'nodes',
    description: 'List the fleet and each node’s reachability',
})
@Injectable()
export class NodesCommand extends CliCommand<ClientRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, ClientRequirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const overview = yield* client.fleet.overview({})
            return {
                data: overview,
                human: summarizeOverview(overview),
            }
        }).pipe(Effect.withSpan('cli.nodes.command'))
    }
}

@Command({
    name: 'users',
    description: 'List platform accounts',
})
@Injectable()
export class UsersCommand extends CliCommand<ClientRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, ClientRequirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const users = yield* client.access.users.list({
                query: { limit: 100, offset: 0 },
            })
            return {
                data: users,
                human: `${String(users.items.length)} account(s).`,
            }
        }).pipe(Effect.withSpan('cli.users.command'))
    }
}

function summarizeOverview(overview: unknown): string {
    if (typeof overview !== 'object' || overview === null) {
        return 'No fleet overview returned.'
    }
    const record = overview as {
        readonly nodes?: readonly {
            readonly name?: string
            readonly health?: string
        }[]
        readonly total?: number
    }
    const nodes = record.nodes ?? []
    if (nodes.length === 0) return 'No nodes in the fleet.'
    return nodes
        .map((node) => `${node.name ?? 'node'}  ${node.health ?? 'unknown'}`)
        .join('\n')
}
