import { Context, Effect } from 'effect'

import type {
    FeatureFlagDelegation,
    FeatureFlagDelegationCreate,
    FeatureFlagDelegationList,
    FeatureFlagSchedule,
    FeatureFlagScheduleCreate,
    FeatureFlagScheduleList,
} from '@deployer/bff-contracts/modules/flags'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

/**
 * The generated SDK client is regenerated from the OpenAPI snapshot; until
 * that regeneration lands these leaves are typed structurally from the same
 * contract schemas, so the service is already typed against the real shapes.
 */
type FlagsClientShape = {
    readonly schedule: (input: {
        readonly params: { readonly id: string }
        readonly body: FeatureFlagScheduleCreate
    }) => Effect.Effect<FeatureFlagSchedule, unknown>
    readonly schedules: (input: {
        readonly params: { readonly id: string }
    }) => Effect.Effect<FeatureFlagScheduleList, unknown>
    readonly approve: (input: {
        readonly params: { readonly scheduleId: string }
        readonly body: { readonly note?: string }
    }) => Effect.Effect<FeatureFlagSchedule, unknown>
    readonly reject: (input: {
        readonly params: { readonly scheduleId: string }
        readonly body: { readonly reason: string }
    }) => Effect.Effect<FeatureFlagSchedule, unknown>
    readonly cancel: (input: {
        readonly params: { readonly scheduleId: string }
        readonly body: { readonly note?: string }
    }) => Effect.Effect<FeatureFlagSchedule, unknown>
    readonly listDue: (input: {
        readonly query: { readonly flagId?: string }
    }) => Effect.Effect<FeatureFlagScheduleList, unknown>
    readonly listDelegations: (input: {
        readonly query?: Record<string, never>
    }) => Effect.Effect<FeatureFlagDelegationList, unknown>
    readonly createDelegation: (input: {
        readonly body: FeatureFlagDelegationCreate
    }) => Effect.Effect<FeatureFlagDelegation, unknown>
    readonly revokeDelegation: (input: {
        readonly params: { readonly id: string }
    }) => Effect.Effect<FeatureFlagDelegation, unknown>
}

function flagsOf(client: unknown): FlagsClientShape {
    return (client as { readonly flags: FlagsClientShape }).flags
}

function scheduleLine(item: FeatureFlagSchedule): string {
    const fields = Object.keys(item.patch).sort().join(',')
    return `${item.id}  ${item.status}  flag ${item.flagId}  due ${item.scheduledFor}  base v${String(item.baseRowVersion)}  fields ${fields === '' ? 'none' : fields}`
}

function renderScheduleList(list: FeatureFlagScheduleList): string {
    if (list.items.length === 0) return 'No scheduled changes.'
    return list.items.map(scheduleLine).join('\n')
}

function scheduleResult(
    schedule: FeatureFlagSchedule,
    human: string
): CommandResult<FeatureFlagSchedule> {
    return { data: schedule, human }
}

function delegationLine(item: FeatureFlagDelegation): string {
    const scope =
        item.scopeKind === 'organization'
            ? 'organization'
            : `flag ${item.flagId ?? ''}`
    const state =
        item.revokedAt === null
            ? `expires ${item.expiresAt}`
            : `revoked ${item.revokedAt}`
    return `${item.id}  ${item.delegatorId} -> ${item.delegateId}  ${scope}  ${state}`
}

export type FlagsCommandServiceShape = {
    readonly listSchedules: (
        flagId: string
    ) => Effect.Effect<
        CommandResult<FeatureFlagScheduleList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly listDue: () => Effect.Effect<
        CommandResult<FeatureFlagScheduleList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly schedule: (
        flagId: string,
        input: FeatureFlagScheduleCreate
    ) => Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly approve: (
        scheduleId: string,
        note?: string
    ) => Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly reject: (
        scheduleId: string,
        reason: string
    ) => Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly cancel: (
        scheduleId: string,
        note?: string
    ) => Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly listDelegations: () => Effect.Effect<
        CommandResult<FeatureFlagDelegationList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly createDelegation: (
        input: FeatureFlagDelegationCreate
    ) => Effect.Effect<
        CommandResult<FeatureFlagDelegation>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revokeDelegation: (
        delegationId: string
    ) => Effect.Effect<
        CommandResult<FeatureFlagDelegation>,
        CommandError,
        BffClient | CredentialStore
    >
}

class FlagsCommandServiceImpl implements FlagsCommandServiceShape {
    listSchedules(
        flagId: string
    ): ReturnType<FlagsCommandServiceShape['listSchedules']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const list = yield* flagsOf(client).schedules({
                params: { id: flagId },
            })
            return { data: list, human: renderScheduleList(list) }
        }).pipe(Effect.withSpan('cli.flags.list'))
    }

    listDue(): ReturnType<FlagsCommandServiceShape['listDue']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const list = yield* flagsOf(client).listDue({ query: {} })
            return { data: list, human: renderScheduleList(list) }
        }).pipe(Effect.withSpan('cli.flags.listDue'))
    }

    schedule(
        flagId: string,
        input: FeatureFlagScheduleCreate
    ): ReturnType<FlagsCommandServiceShape['schedule']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const scheduled = yield* flagsOf(client).schedule({
                params: { id: flagId },
                body: input,
            })
            return scheduleResult(scheduled, scheduleLine(scheduled))
        }).pipe(Effect.withSpan('cli.flags.schedule'))
    }

    approve(
        scheduleId: string,
        note?: string
    ): ReturnType<FlagsCommandServiceShape['approve']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const approved = yield* flagsOf(client).approve({
                params: { scheduleId },
                body: note === undefined ? {} : { note },
            })
            return scheduleResult(approved, scheduleLine(approved))
        }).pipe(Effect.withSpan('cli.flags.approve'))
    }

    reject(
        scheduleId: string,
        reason: string
    ): ReturnType<FlagsCommandServiceShape['reject']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const rejected = yield* flagsOf(client).reject({
                params: { scheduleId },
                body: { reason },
            })
            return scheduleResult(rejected, scheduleLine(rejected))
        }).pipe(Effect.withSpan('cli.flags.reject'))
    }

    cancel(
        scheduleId: string,
        note?: string
    ): ReturnType<FlagsCommandServiceShape['cancel']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const cancelled = yield* flagsOf(client).cancel({
                params: { scheduleId },
                body: note === undefined ? {} : { note },
            })
            return scheduleResult(cancelled, scheduleLine(cancelled))
        }).pipe(Effect.withSpan('cli.flags.cancel'))
    }

    listDelegations(): ReturnType<FlagsCommandServiceShape['listDelegations']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const list = yield* flagsOf(client).listDelegations({})
            return {
                data: list,
                human:
                    list.items.length === 0
                        ? 'No approval delegations.'
                        : list.items.map(delegationLine).join('\n'),
            }
        }).pipe(Effect.withSpan('cli.flags.delegations.list'))
    }

    createDelegation(
        input: FeatureFlagDelegationCreate
    ): ReturnType<FlagsCommandServiceShape['createDelegation']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const delegation = yield* flagsOf(client).createDelegation({
                body: input,
            })
            return {
                data: delegation,
                human: delegationLine(delegation),
            }
        }).pipe(Effect.withSpan('cli.flags.delegations.create'))
    }

    revokeDelegation(
        delegationId: string
    ): ReturnType<FlagsCommandServiceShape['revokeDelegation']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const delegation = yield* flagsOf(client).revokeDelegation({
                params: { id: delegationId },
            })
            return {
                data: delegation,
                human: delegationLine(delegation),
            }
        }).pipe(Effect.withSpan('cli.flags.delegations.revoke'))
    }
}

export class FlagsCommandService extends Context.Service<
    FlagsCommandService,
    FlagsCommandServiceShape
>()('cli/commands/FlagsCommandService') {
    static readonly live = FlagsCommandServiceImpl
}
