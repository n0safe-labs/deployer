import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import {
    FlagsApproveCommand,
    FlagsCancelCommand,
    FlagsDelegationsCreateCommand,
    FlagsDelegationsListCommand,
    FlagsDelegationsRevokeCommand,
    FlagsListCommand,
    FlagsRejectCommand,
    FlagsScheduleCommand,
} from './flags.command'
import { FlagsCommandService } from './flags.service'

const emptyStore = {} as CredentialStoreShape
const FLAG_ID = '11111111-1111-4111-8111-111111111111'
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'
const DELEGATION_ID = '33333333-3333-4333-8333-333333333333'
const FUTURE = '2026-12-17T12:00:00.000Z'
const LATER = '2026-12-20T12:00:00.000Z'

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        FlagsCommandService | BffClient | CredentialStore
    >,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore),
            Effect.provideService(
                FlagsCommandService,
                new FlagsCommandService.live() as never
            )
        )
    )
}

const scheduleFixture = {
    id: SCHEDULE_ID,
    flagId: FLAG_ID,
    flagScopeKind: 'platform',
    scopeRef: 'platform',
    patch: { enabled: false },
    baseRowVersion: 2,
    scheduledFor: FUTURE,
    status: 'pending_approval',
    requestedBy: 'user-1',
    approvedBy: null,
    approvedAt: null,
    appliedAt: null,
    appliedBy: null,
    failureCode: null,
    failureReason: null,
    cancelledBy: null,
    cancelledAt: null,
    cancelNote: '',
    note: '',
    createdAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

const delegationFixture = {
    id: DELEGATION_ID,
    delegatorId: 'admin-1',
    delegateId: 'member-1',
    scopeKind: 'organization',
    flagId: null,
    startsAt: '2026-12-16T12:00:00.000Z',
    expiresAt: LATER,
    revokedAt: null,
    revokedBy: null,
    note: '',
    createdBy: 'admin-1',
    createdAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

function fakeClient(overrides: Record<string, unknown> = {}) {
    const calls: { method: string; input: unknown }[] = []
    const record = (method: string, result: unknown) => (input: unknown) => {
        calls.push({ method, input })
        return Effect.succeed(result)
    }
    const flags = {
        schedules: record('schedules', {
            items: [scheduleFixture],
            generatedAt: '2026-12-16T12:00:00.000Z',
        }),
        listDue: record('listDue', {
            items: [scheduleFixture],
            generatedAt: '2026-12-16T12:00:00.000Z',
        }),
        schedule: record('schedule', scheduleFixture),
        approve: record('approve', {
            ...scheduleFixture,
            status: 'approved',
            approvedBy: 'admin-1',
        }),
        reject: record('reject', {
            ...scheduleFixture,
            status: 'rejected',
        }),
        cancel: record('cancel', {
            ...scheduleFixture,
            status: 'cancelled',
        }),
        listDelegations: record('listDelegations', {
            items: [delegationFixture],
            generatedAt: '2026-12-16T12:00:00.000Z',
        }),
        createDelegation: record('createDelegation', delegationFixture),
        revokeDelegation: record('revokeDelegation', {
            ...delegationFixture,
            revokedAt: '2026-12-16T13:00:00.000Z',
            revokedBy: 'admin-1',
        }),
        ...overrides,
    }
    return { client: { flags }, calls }
}

describe('FlagsCommandService', () => {
    it('schedules a change with the typed body and does not print patch values', async () => {
        const { client, calls } = fakeClient()
        const service = new FlagsCommandService.live()
        const input = {
            rowVersion: 2,
            scheduledFor: FUTURE,
            patch: { description: 'super-secret-sentinel' },
            note: 'window',
        }

        const result = await run(service.schedule(FLAG_ID, input), client)

        expect(calls).toEqual([
            {
                method: 'schedule',
                input: { params: { id: FLAG_ID }, body: input },
            },
        ])
        expect(result.human).toContain(SCHEDULE_ID)
        expect(result.human).toContain('pending_approval')
        expect(result.human).not.toContain('super-secret-sentinel')
    })

    it('approves, rejects and cancels by schedule id', async () => {
        const { client, calls } = fakeClient()
        const service = new FlagsCommandService.live()

        await run(service.approve(SCHEDULE_ID, 'ok'), client)
        await run(service.reject(SCHEDULE_ID, 'freeze'), client)
        await run(service.cancel(SCHEDULE_ID), client)

        expect(calls.map((call) => call.method)).toEqual([
            'approve',
            'reject',
            'cancel',
        ])
        expect(calls[1]?.input).toEqual({
            params: { scheduleId: SCHEDULE_ID },
            body: { reason: 'freeze' },
        })
        expect(calls[2]?.input).toEqual({
            params: { scheduleId: SCHEDULE_ID },
            body: {},
        })
    })

    it('lists flag schedules and due schedules', async () => {
        const { client, calls } = fakeClient()
        const service = new FlagsCommandService.live()

        const flagList = await run(service.listSchedules(FLAG_ID), client)
        const due = await run(service.listDue(), client)

        expect(flagList.data.items).toHaveLength(1)
        expect(due.human).toContain('pending_approval')
        expect(calls).toEqual([
            { method: 'schedules', input: { params: { id: FLAG_ID } } },
            { method: 'listDue', input: { query: {} } },
        ])
    })

    it('lists, creates and revokes delegations', async () => {
        const { client, calls } = fakeClient()
        const service = new FlagsCommandService.live()

        const list = await run(service.listDelegations(), client)
        const created = await run(
            service.createDelegation({
                delegatorId: 'admin-1',
                delegateId: 'member-1',
                scopeKind: 'organization',
                flagId: null,
                expiresAt: LATER,
            }),
            client
        )
        const revoked = await run(
            service.revokeDelegation(DELEGATION_ID),
            client
        )

        expect(list.human).toContain('admin-1 -> member-1')
        expect(created.human).toContain('organization')
        expect(revoked.data.revokedAt).not.toBeNull()
        expect(calls.map((call) => call.method)).toEqual([
            'listDelegations',
            'createDelegation',
            'revokeDelegation',
        ])
    })

    it('surfaces a typed BFF refusal unchanged', async () => {
        const refusal = {
            code: 'flag_schedule_conflict',
            data: { reason: 'flag_schedule_conflict' },
        }
        const { client } = fakeClient({
            approve: () => Effect.fail(refusal),
        })
        const service = new FlagsCommandService.live()

        await expect(run(service.approve(SCHEDULE_ID), client)).rejects.toBe(
            refusal
        )
    })
})

describe('flags commands', () => {
    it('parses the schedule patch JSON and rejects invalid usage', async () => {
        const { client, calls } = fakeClient()

        const result = await run(
            new FlagsScheduleCommand().execute([FLAG_ID], {
                rowVersion: '2',
                scheduledFor: FUTURE,
                patch: '{"enabled":false}',
            }),
            client
        )
        expect(result.data.id).toBe(SCHEDULE_ID)
        expect(calls[0]?.input).toMatchObject({
            params: { id: FLAG_ID },
            body: {
                rowVersion: 2,
                scheduledFor: FUTURE,
                patch: { enabled: false },
            },
        })

        await expect(
            run(
                new FlagsScheduleCommand().execute([FLAG_ID], {
                    rowVersion: '2',
                    scheduledFor: FUTURE,
                    patch: 'not-json',
                }),
                client
            )
        ).rejects.toBeInstanceOf(CommandUsageError)
    })

    it('list uses --due or requires a flag id and reject requires reason', async () => {
        const { client, calls } = fakeClient()

        await run(new FlagsListCommand().execute([], { due: true }), client)
        await run(new FlagsListCommand().execute([FLAG_ID], {}), client)
        expect(calls.map((call) => call.method)).toEqual([
            'listDue',
            'schedules',
        ])

        await expect(
            run(new FlagsListCommand().execute([], {}), client)
        ).rejects.toBeInstanceOf(CommandUsageError)
        await expect(
            run(new FlagsRejectCommand().execute([SCHEDULE_ID], {}), client)
        ).rejects.toBeInstanceOf(CommandUsageError)
    })

    it('approve/cancel/delegation commands map options to service calls', async () => {
        const { client, calls } = fakeClient()

        await run(
            new FlagsApproveCommand().execute([SCHEDULE_ID], {
                note: 'looks good',
            }),
            client
        )
        await run(new FlagsCancelCommand().execute([SCHEDULE_ID], {}), client)
        await run(new FlagsDelegationsListCommand().execute([], {}), client)
        await run(
            new FlagsDelegationsCreateCommand().execute([], {
                delegator: 'admin-1',
                delegate: 'member-1',
                scope: 'flag',
                flag: FLAG_ID,
                expires: LATER,
                note: 'incident cover',
            }),
            client
        )
        await run(
            new FlagsDelegationsRevokeCommand().execute([DELEGATION_ID], {}),
            client
        )

        expect(calls.map((call) => call.method)).toEqual([
            'approve',
            'cancel',
            'listDelegations',
            'createDelegation',
            'revokeDelegation',
        ])
        expect(calls[3]?.input).toEqual({
            body: {
                delegatorId: 'admin-1',
                delegateId: 'member-1',
                scopeKind: 'flag',
                flagId: FLAG_ID,
                expiresAt: LATER,
                note: 'incident cover',
            },
        })
    })
})
