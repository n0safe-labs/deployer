import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ChannelAdapterRegistry } from '../channels/registry'
import { NotificationChannelNotFound } from '../errors'

import { NotificationEscalation } from './escalation.service'

import type { DeliveryOutcome, NotificationMessage } from '../types'
import type { NotificationEscalationShape } from './escalation.service'
import type {
    EscalationEventRow,
    EscalationPolicyRow,
    EscalationRuntimeRepositoryShape,
    EscalationStepRow,
    IncidentEscalationRow,
    OnCallPolicyView,
    OnCallScheduleForResolution,
    OpenIncidentAnchor,
} from './on-call.repository'

const OPENED = new Date('2026-01-05T14:00:00.000Z')

const at = (minutes: number): Date =>
    new Date(OPENED.getTime() + minutes * 60 * 1000)

const policyRow = (
    overrides: Partial<EscalationPolicyRow> = {}
): EscalationPolicyRow => ({
    id: 'policy-1',
    name: 'Default',
    description: null,
    enabled: true,
    isDefault: true,
    scheduleId: 'schedule-1',
    repeatCount: 0,
    repeatAfterMinutes: 0,
    createdAt: OPENED,
    updatedAt: OPENED,
    ...overrides,
})

const stepRow = (
    id: string,
    position: number,
    afterMinutes: number,
    overrides: Partial<EscalationStepRow> = {}
): EscalationStepRow => ({
    id,
    policyId: 'policy-1',
    position,
    afterMinutes,
    channelIds: [],
    userIds: [],
    createdAt: OPENED,
    ...overrides,
})

const escalationRow = (
    overrides: Partial<IncidentEscalationRow> = {}
): IncidentEscalationRow => ({
    id: 'escalation-1',
    notificationIncidentId: 'incident-1',
    resourceKey: 'service:api',
    eventType: 'service.down',
    policyId: 'policy-1',
    scheduleId: 'schedule-1',
    status: 'active',
    cycle: 0,
    cycleStartedAt: OPENED,
    nextDueAt: null,
    lastDispatchedAt: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    stoppedAt: null,
    stopReason: null,
    createdAt: OPENED,
    updatedAt: OPENED,
    ...overrides,
})

const schedule = (): OnCallScheduleForResolution => ({
    schedule: {
        timezone: 'America/New_York',
        enabled: true,
        rotationAnchor: '2026-01-05',
        handoffWeekday: 1,
        handoffTime: '09:00',
    },
    members: [{ userId: 'alice', position: 0 }],
    overrides: [],
})

type Harness = {
    readonly repository: EscalationRuntimeRepositoryShape
    readonly escalation: NotificationEscalationShape
    readonly sendPush: ReturnType<typeof vi.fn>
    readonly deliverChannel: ReturnType<typeof vi.fn>
    readonly events: EscalationEventRow[]
    readonly escalations: Map<string, IncidentEscalationRow>
    setIncidentState: (state: 'open' | 'resolved') => void
    setPolicy: (policy: OnCallPolicyView | null) => void
    setBoundPolicy: (policyId: string | null) => void
    setSchedule: (value: OnCallScheduleForResolution | null) => void
}

function harness(input: {
    readonly steps: readonly EscalationStepRow[]
    readonly policy?: Partial<EscalationPolicyRow>
    readonly schedule?: OnCallScheduleForResolution | null
    readonly channelOutcomes?: Record<string, DeliveryOutcome | Error>
}): Harness {
    let currentPolicy: OnCallPolicyView | null = {
        policy: policyRow(input.policy),
        steps: [...input.steps],
    }
    let currentSchedule =
        input.schedule === undefined ? schedule() : input.schedule
    let incidentState: 'open' | 'resolved' = 'open'
    let boundPolicyId: string | null = null
    const events: EscalationEventRow[] = []
    const escalations = new Map<string, IncidentEscalationRow>()
    let sequence = 0

    const anchors = (): OpenIncidentAnchor[] => [
        {
            incidentId: 'incident-1',
            resourceKey: 'service:api',
            eventType: 'service.down',
            openedAt: OPENED,
        },
    ]

    const repository: EscalationRuntimeRepositoryShape = {
        findScheduleForResolution: () => Effect.succeed(currentSchedule),
        listOpenIncidentAnchors: () => Effect.succeed(anchors()),
        findEscalationByIncidentId: (id) =>
            Effect.succeed(
                [...escalations.values()].find(
                    (row) => row.notificationIncidentId === id
                ) ?? null
            ),
        findOpenEscalationForResource: (resourceKey) =>
            Effect.succeed(
                [...escalations.values()].find(
                    (row) =>
                        row.resourceKey === resourceKey &&
                        (row.status === 'active' ||
                            row.status === 'acknowledged')
                ) ?? null
            ),
        listEscalationsAwaitingResolution: () =>
            Effect.succeed(
                [...escalations.values()]
                    .filter(
                        (row) =>
                            row.status === 'active' ||
                            row.status === 'acknowledged'
                    )
                    .map((row) => ({
                        escalation: row,
                        resourceOpen: incidentState === 'open',
                    }))
            ),
        // With a bound policy, the default is deliberately null: only the
        // binding can produce the campaign, so the test can tell them apart.
        findDefaultPolicyWithSteps: () =>
            Effect.succeed(boundPolicyId === null ? currentPolicy : null),
        findRuleEscalationPolicyForIncident: () =>
            Effect.succeed(boundPolicyId),
        // `advance` resolves the policy it is already running by id; the bound
        // test distinguishes the DEFAULT lookup, not this one.
        findPolicyWithSteps: () => Effect.succeed(currentPolicy),
        createEscalation: (row) =>
            Effect.sync(() => {
                const created = escalationRow({
                    notificationIncidentId: row.notificationIncidentId,
                    resourceKey: row.resourceKey,
                    eventType: row.eventType,
                    policyId: row.policyId,
                    scheduleId: row.scheduleId,
                    cycleStartedAt: row.cycleStartedAt,
                })
                escalations.set(created.id, created)
                return created
            }),
        updateEscalation: (id, patch) =>
            Effect.sync(() => {
                const current = escalations.get(id)
                if (current === undefined) return
                escalations.set(id, { ...current, ...patch })
            }),
        listStepAttempts: (escalationId) =>
            Effect.succeed(
                events
                    .filter(
                        (event) =>
                            event.escalationId === escalationId &&
                            event.stepId !== null
                    )
                    .flatMap((event) =>
                        event.stepId === null
                            ? []
                            : [{ stepId: event.stepId, cycle: event.cycle }]
                    )
            ),
        claimEscalationEvent: (claim) =>
            Effect.sync(() => {
                const duplicate = events.some(
                    (event) =>
                        event.escalationId === claim.escalationId &&
                        event.stepId === claim.stepId &&
                        event.cycle === claim.cycle
                )
                if (duplicate) return null
                sequence += 1
                const event: EscalationEventRow = {
                    id: `event-${String(sequence)}`,
                    escalationId: claim.escalationId,
                    stepId: claim.stepId,
                    stepPosition: claim.stepPosition,
                    cycle: claim.cycle,
                    status: 'delivering',
                    scheduledFor: claim.scheduledFor,
                    attemptedAt: null,
                    channelIds: [...claim.channelIds],
                    userIds: [...claim.userIds],
                    error: null,
                    createdAt: claim.scheduledFor,
                }
                events.push(event)
                return { id: event.id }
            }),
        finishEscalationEvent: (id, result) =>
            Effect.sync(() => {
                const event = events.find((entry) => entry.id === id)
                if (event === undefined) return
                event.status = result.status
                event.error = result.error
                event.channelIds = [...result.channelIds]
                event.userIds = [...result.userIds]
                event.attemptedAt = OPENED
            }),
        acknowledgeEscalationsForResource: (resourceKey, userId, resourceAt) =>
            Effect.sync(() => {
                let count = 0
                for (const [id, row] of escalations) {
                    if (
                        row.resourceKey === resourceKey &&
                        row.status === 'active'
                    ) {
                        escalations.set(id, {
                            ...row,
                            status: 'acknowledged',
                            acknowledgedAt: resourceAt,
                            acknowledgedBy: userId,
                            nextDueAt: null,
                        })
                        count += 1
                    }
                }
                return count
            }),
        resolveEscalationsForResource: (resourceKey, resourceAt) =>
            Effect.sync(() => {
                let count = 0
                for (const [id, row] of escalations) {
                    if (
                        row.resourceKey === resourceKey &&
                        (row.status === 'active' ||
                            row.status === 'acknowledged')
                    ) {
                        escalations.set(id, {
                            ...row,
                            status: 'resolved',
                            resolvedAt: resourceAt,
                            nextDueAt: null,
                        })
                        count += 1
                    }
                }
                return count
            }),
        pruneEscalationEvents: (before) =>
            Effect.sync(() => {
                let removed = 0
                for (let index = events.length - 1; index >= 0; index -= 1) {
                    const event = events[index]
                    if (event !== undefined && event.createdAt < before) {
                        events.splice(index, 1)
                        removed += 1
                    }
                }
                return removed
            }),
    }

    const sendPush = vi.fn((_userIds: readonly string[], _message: unknown) =>
        Effect.succeed({
            success: 1,
            failed: 0,
            total: 1,
            configured: true,
        })
    )
    const adapters = new ChannelAdapterRegistry.live()
    Effect.runSync(
        adapters.register({
            kind: 'push',
            send: (target, message) =>
                Effect.map(
                    sendPush(target.userIds, message),
                    () => ({ delivered: true }) satisfies DeliveryOutcome
                ),
        })
    )
    const deliverChannel = vi.fn(
        (_input: {
            channelId: string
            message: NotificationMessage
        }): undefined => undefined
    )
    const escalation = new NotificationEscalation.live(
        repository,
        {
            handle: () => Effect.void,
            dispatchAlert: () => Effect.void,
            testChannel: () => Effect.succeed({ delivered: true }),
            deliverToChannel: (delivery) => {
                const configuredOutcome =
                    input.channelOutcomes?.[delivery.channelId]
                if (configuredOutcome instanceof Error) {
                    return Effect.fail(
                        configuredOutcome as NotificationChannelNotFound
                    )
                }
                deliverChannel(delivery)
                return Effect.succeed(configuredOutcome ?? { delivered: true })
            },
        },
        adapters,
        { now: () => OPENED, historyRetentionMs: 365 * 24 * 60 * 60 * 1000 }
    )

    return {
        repository,
        escalation,
        sendPush,
        deliverChannel,
        events,
        escalations,
        setIncidentState: (state) => {
            incidentState = state
        },
        setPolicy: (policy) => {
            currentPolicy = policy
        },
        setBoundPolicy: (policyId) => {
            boundPolicyId = policyId
        },
        setSchedule: (value) => {
            currentSchedule = value
        },
    }
}

describe('NotificationEscalation', () => {
    it('waits for the first step delay', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 5, { channelIds: ['channel-1'] })],
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.events).toHaveLength(0)
        expect(h.deliverChannel).not.toHaveBeenCalled()
        const escalation = [...h.escalations.values()][0]
        expect(escalation?.nextDueAt?.toISOString()).toBe(at(5).toISOString())
    })

    it('uses the policy a rule bound to the incident', async () => {
        const h = harness({ steps: [] })
        // The default is null while a binding exists (see the fake), so only
        // the rule-bound lookup can create the campaign.
        h.setBoundPolicy('policy-1')

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        const escalation = [...h.escalations.values()][0]
        expect(escalation?.policyId).toBe('policy-1')
    })

    it('pages the current on-call member and an explicit channel when due', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 0, { channelIds: ['channel-1'] })],
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.deliverChannel).toHaveBeenCalledTimes(1)
        expect(h.sendPush).toHaveBeenCalledTimes(1)
        expect(h.sendPush.mock.calls[0]?.[0]).toEqual(['alice'])
        expect(h.events[0]?.status).toBe('delivered')
        expect(h.events[0]?.userIds).toEqual(['alice'])
    })

    it('resolves the override instead of the rotation', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 0, { userIds: [] })],
            schedule: {
                ...schedule(),
                overrides: [
                    {
                        id: 'override-1',
                        userId: 'bob',
                        startsAt: OPENED,
                        endsAt: at(60),
                        createdAt: OPENED,
                        reason: 'swap',
                    },
                ],
            },
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.sendPush.mock.calls[0]?.[0]).toEqual(['bob'])
        expect(h.events[0]?.status).toBe('delivered')
    })

    it('fires ordered steps at their absolute afterMinutes and repeats bounded cycles', async () => {
        const h = harness({
            steps: [
                stepRow('step-1', 0, 0, { userIds: ['dave'] }),
                stepRow('step-2', 1, 10, { userIds: ['dave'] }),
            ],
            policy: { repeatCount: 1, repeatAfterMinutes: 5 },
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))
        await Effect.runPromise(h.escalation.reconcile(at(5)))
        await Effect.runPromise(h.escalation.reconcile(at(10)))
        // The first cycle is complete; the repeat starts 5 min after the last
        // step's scheduled time (10 + 5).
        await Effect.runPromise(h.escalation.reconcile(at(15)))
        await Effect.runPromise(h.escalation.reconcile(at(15)))
        await Effect.runPromise(h.escalation.reconcile(at(25)))
        await Effect.runPromise(h.escalation.reconcile(at(30)))

        expect(
            h.events.map((event) => ({
                step: event.stepPosition,
                cycle: event.cycle,
                status: event.status,
            }))
        ).toEqual([
            { step: 0, cycle: 0, status: 'delivered' },
            { step: 1, cycle: 0, status: 'delivered' },
            { step: 0, cycle: 1, status: 'delivered' },
            { step: 1, cycle: 1, status: 'delivered' },
        ])
        const escalation = [...h.escalations.values()][0]
        expect(escalation?.status).toBe('exhausted')
    })

    it('an acknowledgement stops the remaining steps', async () => {
        const h = harness({
            steps: [
                stepRow('step-1', 0, 0, { userIds: ['dave'] }),
                stepRow('step-2', 1, 10, { userIds: ['dave'] }),
            ],
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))
        await Effect.runPromise(
            h.escalation.acknowledge({
                resourceKey: 'service:api',
                userId: 'operator-1',
                at: at(1),
            })
        )
        await Effect.runPromise(h.escalation.reconcile(at(10)))

        expect(h.events).toHaveLength(1)
        const escalation = [...h.escalations.values()][0]
        expect(escalation?.status).toBe('acknowledged')
        expect(escalation?.acknowledgedBy).toBe('operator-1')
    })

    it('recovery resolves the escalation and stops future steps', async () => {
        const h = harness({
            steps: [
                stepRow('step-1', 0, 0, { userIds: ['dave'] }),
                stepRow('step-2', 1, 10, { userIds: ['dave'] }),
            ],
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))
        h.setIncidentState('resolved')
        await Effect.runPromise(h.escalation.reconcile(at(10)))

        expect(h.events).toHaveLength(1)
        const escalation = [...h.escalations.values()][0]
        expect(escalation?.status).toBe('resolved')
        expect(escalation?.resolvedAt?.toISOString()).toBe(at(10).toISOString())
    })

    it('deduplicates a pass and a second pass at the same instant', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 0, { userIds: ['dave'] })],
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))
        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.events).toHaveLength(1)
        expect(h.sendPush).toHaveBeenCalledTimes(1)
    })

    it('records a missing channel as a failed attempt without throwing', async () => {
        const h = harness({
            steps: [
                stepRow('step-1', 0, 0, { channelIds: ['missing-channel'] }),
            ],
            // No schedule: the only target is the missing channel, so the outcome
            // is `failed`, not a successful on-call push beside a failed channel.
            schedule: null,
            channelOutcomes: {
                'missing-channel': new NotificationChannelNotFound({
                    channelId: 'missing-channel',
                }),
            },
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.events[0]?.status).toBe('failed')
        expect(h.events[0]?.error).toContain('missing-channel')
        // The anchor is still open, so the state is not silently `resolved`.
        expect([...h.escalations.values()][0]?.status).toBe('active')
    })

    it('isolates a failed channel from a successful user page', async () => {
        const h = harness({
            steps: [
                stepRow('step-1', 0, 0, {
                    channelIds: ['bad-channel'],
                    userIds: ['dave'],
                }),
            ],
            channelOutcomes: {
                'bad-channel': new NotificationChannelNotFound({
                    channelId: 'bad-channel',
                }),
            },
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.events[0]?.status).toBe('partial')
        expect(h.sendPush).toHaveBeenCalledTimes(1)
        expect(h.events[0]?.error).toContain('bad-channel')
    })

    it('records no_target when a step names nothing and no schedule resolves a member', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 0)],
            schedule: null,
        })

        await Effect.runPromise(h.escalation.reconcile(at(0)))

        expect(h.events[0]?.status).toBe('no_target')
        expect(h.sendPush).not.toHaveBeenCalled()
    })

    it('stops an active escalation when its policy is disabled', async () => {
        const h = harness({
            steps: [stepRow('step-1', 0, 0, { userIds: ['dave'] })],
        })
        await Effect.runPromise(h.escalation.reconcile(at(0)))
        const policy = [...h.escalations.values()][0]
        expect(policy).toBeDefined()
        h.setPolicy({
            policy: policyRow({ enabled: false }),
            steps: [stepRow('step-1', 0, 0, { userIds: ['dave'] })],
        })
        // The next step would be due at 60, but the policy is disabled first.
        h.setPolicy({
            policy: policyRow({ enabled: false }),
            steps: [
                stepRow('step-1', 0, 0, { userIds: ['dave'] }),
                stepRow('step-2', 1, 60, { userIds: ['dave'] }),
            ],
        })
        await Effect.runPromise(h.escalation.reconcile(at(60)))

        const escalation = [...h.escalations.values()][0]
        expect(escalation?.status).toBe('stopped')
        expect(escalation?.stopReason).toBe('the policy is disabled')
    })
})
