import { Context, Effect } from 'effect'

import type {
    RetentionPolicy,
    RetentionPolicyInput,
    RetentionRun,
    RetentionSelection,
    RetentionStatus,
} from '@deployer/bff-contracts/modules/retention/retention'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = BffClient | CredentialStore

export type RetentionCommandServiceShape = {
    readonly status: () => Effect.Effect<
        CommandResult<RetentionStatus>,
        CommandError,
        Requirements
    >
    readonly policies: () => Effect.Effect<
        CommandResult<{ readonly items: readonly RetentionPolicy[] }>,
        CommandError,
        Requirements
    >
    readonly runs: (
        policyId?: string,
        limit?: number
    ) => Effect.Effect<
        CommandResult<{ readonly items: readonly RetentionRun[] }>,
        CommandError,
        Requirements
    >
    readonly upsertPolicy: (
        input: RetentionPolicyInput
    ) => Effect.Effect<
        CommandResult<RetentionPolicy>,
        CommandError,
        Requirements
    >
    readonly enforce: (
        selection: RetentionSelection
    ) => Effect.Effect<CommandResult<RetentionRun>, CommandError, Requirements>
    readonly dryRun: (
        selection: RetentionSelection
    ) => Effect.Effect<CommandResult<RetentionRun>, CommandError, Requirements>
}

function renderRun(run: RetentionRun): string {
    const lines = [
        `${run.status}  ${run.trigger}${run.dryRun ? ' (dry run)' : ''}  ${run.scopeKey}`,
        `eligible=${String(run.eligible)} (${String(run.eligibleBytes)} bytes) deleted=${String(run.deleted)} archived=${String(run.archived)} batches=${String(run.batches)}`,
    ]
    if (run.checkpoint !== null) {
        lines.push(
            `checkpoint cursor=${run.checkpoint.cursorOccurredAt ?? 'none'}`
        )
    }
    if (run.dependency !== null) lines.push(`dependency=${run.dependency}`)
    if (run.error !== null) lines.push(`error=${run.error}`)
    return lines.join('\n')
}

function renderPolicy(policy: RetentionPolicy): string {
    return [
        `${policy.id}  ${policy.scopeKey}  ${policy.name}`,
        `enabled=${String(policy.enabled)} days=${String(policy.retentionDays ?? 'none')} bytes=${String(policy.maxBytes ?? 'none')} entries=${String(policy.maxEntries ?? 'none')} archiveBeforeDelete=${String(policy.archiveBeforeDelete)}`,
    ].join('\n')
}

class RetentionCommandServiceImpl implements RetentionCommandServiceShape {
    status(): ReturnType<RetentionCommandServiceShape['status']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const status = yield* client.retention.status({})
            return {
                data: status,
                human: [
                    `Archive sink: ${status.archive.available ? 'available' : 'unavailable'} (${status.archive.dependency})`,
                    status.archive.available
                        ? status.archive.detail
                        : `Manual path: ${status.archive.manualPath}`,
                    status.lastRun === null
                        ? 'No retention runs recorded.'
                        : renderRun(status.lastRun),
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.retention.status'))
    }

    policies(): ReturnType<RetentionCommandServiceShape['policies']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.retention.policies.list({})
            return {
                data: result,
                human:
                    result.items.length === 0
                        ? 'No runtime-log retention policies.'
                        : result.items.map(renderPolicy).join('\n'),
            }
        }).pipe(Effect.withSpan('cli.retention.policies'))
    }

    runs(
        policyId?: string,
        limit = 50
    ): ReturnType<RetentionCommandServiceShape['runs']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.retention.runs.list({
                query: {
                    limit,
                    ...(policyId === undefined ? {} : { policyId }),
                },
            })
            return {
                data: result,
                human:
                    result.items.length === 0
                        ? 'No runtime-log retention runs.'
                        : result.items.map(renderRun).join('\n\n'),
            }
        }).pipe(Effect.withSpan('cli.retention.runs'))
    }

    upsertPolicy(
        input: RetentionPolicyInput
    ): ReturnType<RetentionCommandServiceShape['upsertPolicy']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const policy = yield* client.retention.policies.upsert(input)
            return { data: policy, human: renderPolicy(policy) }
        }).pipe(Effect.withSpan('cli.retention.policies.upsert'))
    }

    enforce(
        selection: RetentionSelection
    ): ReturnType<RetentionCommandServiceShape['enforce']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const run = yield* client.retention.enforce(selection)
            return { data: run, human: renderRun(run) }
        }).pipe(Effect.withSpan('cli.retention.enforce'))
    }

    dryRun(
        selection: RetentionSelection
    ): ReturnType<RetentionCommandServiceShape['dryRun']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const run = yield* client.retention.dryRun(selection)
            return { data: run, human: renderRun(run) }
        }).pipe(Effect.withSpan('cli.retention.dry-run'))
    }
}

export class RetentionCommandService extends Context.Service<
    RetentionCommandService,
    RetentionCommandServiceShape
>()('cli/RetentionCommandService') {
    static readonly live = RetentionCommandServiceImpl
}
