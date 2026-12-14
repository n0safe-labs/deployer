import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NotificationDigest } from './digest.service'

import type {
    NotificationControlRepositoryShape,
    NotificationDigestRow,
} from '../control.repository'
import type { NotificationDispatcherShape } from '../dispatcher/dispatcher'
import type { NotificationChannelRow } from '../repository'
import type { DeliveryOutcome, NotificationMessage } from '../types'

const NOW = new Date('2026-11-16T10:00:00.000Z')

const channel = (): NotificationChannelRow => ({
    id: 'personal-channel',
    scope: 'platform',
    projectId: null,
    kind: 'email',
    name: 'user-email:user-1',
    target: null,
    signingSecret: null,
    secrets: null,
    config: { recipients: ['person@example.com'] },
    eventTypes: [],
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
})

const row = (
    overrides: Partial<NotificationDigestRow> = {}
): NotificationDigestRow => ({
    id: 'digest-1',
    userId: 'user-1',
    channelId: 'personal-channel',
    eventId: '11111111-1111-4111-8111-111111111111',
    eventType: 'deployment.failed',
    severity: 'critical',
    title: 'Deployment failed — api',
    body: 'environment: production',
    resourceKey: 'deployment:1',
    projectId: 'project-1',
    link: '/dashboard/deployments?deploymentId=1',
    occurredAt: NOW,
    dueAt: NOW,
    status: 'pending',
    attempts: 0,
    lastError: null,
    deliveredAt: null,
    createdAt: NOW,
    ...overrides,
})

function makeRepository(rows: NotificationDigestRow[]) {
    const delivered = vi.fn<(ids: readonly string[], at: Date) => void>()
    const bumped =
        vi.fn<(ids: readonly string[], error: string, dueAt: Date) => void>()
    const failed = vi.fn<(ids: readonly string[], error: string) => void>()
    const repository: NotificationControlRepositoryShape = {
        getPreferences: () => Effect.succeed(null),
        findUserEmail: () => Effect.succeed(null),
        upsertPreferences: () => Effect.die('unused'),
        listMaintenanceWindows: () => Effect.succeed([]),
        findMaintenanceWindow: () => Effect.succeed(null),
        createMaintenanceWindow: () => Effect.die('unused'),
        updateMaintenanceWindow: () => Effect.succeed(null),
        deleteMaintenanceWindow: () => Effect.succeed(false),
        evaluateMaintenance: () =>
            Effect.succeed({
                active: [],
                notificationsSuppressed: false,
                suppressUntil: null,
                deployment: {
                    decision: 'allow',
                    window: null,
                    until: null,
                    reason: null,
                },
            }),
        recordMaintenanceSuppression: () => Effect.void,
        listMaintenanceSuppressionsSince: () => Effect.succeed([]),
        resolvePreferenceTargets: () => Effect.succeed([]),
        enqueueDigest: () => Effect.void,
        listDueDigests: () => Effect.succeed(rows),
        findChannel: () => Effect.succeed(channel()),
        markDigestDelivered: (ids, at) =>
            Effect.sync(() => {
                delivered(ids, at)
            }),
        bumpDigestAttempt: (ids, error, dueAt) =>
            Effect.sync(() => {
                bumped(ids, error, dueAt)
            }),
        markDigestFailed: (ids, error) =>
            Effect.sync(() => {
                failed(ids, error)
            }),
    }
    return { repository, delivered, bumped, failed }
}

function makeDispatcher(outcome: DeliveryOutcome = { delivered: true }) {
    const send =
        vi.fn<
            (input: {
                channelId: string
                eventId: string
                incidentId: string | null
                message: NotificationMessage
            }) => void
        >()
    const dispatcher: NotificationDispatcherShape = {
        handle: () => Effect.void,
        dispatchAlert: () => Effect.void,
        testChannel: () => Effect.succeed({ delivered: true }),
        deliverToChannel: (input) =>
            Effect.sync(() => {
                send(input)
                return outcome
            }),
    }
    return { dispatcher, send }
}

describe('NotificationDigest', () => {
    it('groups one person’s due events into one email and marks them delivered', async () => {
        const { repository, delivered } = makeRepository([
            row(),
            row({
                id: 'digest-2',
                eventId: '22222222-2222-4222-8222-222222222222',
                eventType: 'service.down',
                severity: 'warning',
                title: 'Service down — api',
            }),
        ])
        const { dispatcher, send } = makeDispatcher()
        const digest = new NotificationDigest.live(repository, dispatcher, {
            now: () => NOW,
        })

        await Effect.runPromise(digest.flushDue(NOW))

        expect(send).toHaveBeenCalledTimes(1)
        const message = send.mock.calls[0]?.[0].message
        expect(message?.title).toBe('2 Deployer notifications')
        expect(message?.severity).toBe('critical')
        expect(message?.body).toContain('Service down — api')
        expect(delivered).toHaveBeenCalledWith(['digest-1', 'digest-2'], NOW)
    })

    it('retries a failed digest with backoff instead of losing it', async () => {
        const { repository, bumped, failed } = makeRepository([row()])
        const { dispatcher } = makeDispatcher({
            delivered: false,
            error: 'smtp unavailable',
        })
        const digest = new NotificationDigest.live(repository, dispatcher, {
            now: () => NOW,
        })

        await Effect.runPromise(digest.flushDue(NOW))

        expect(failed).not.toHaveBeenCalled()
        expect(bumped).toHaveBeenCalledWith(
            ['digest-1'],
            'smtp unavailable',
            new Date('2026-11-16T10:05:00.000Z')
        )
    })

    it('fails a digest whose attempt budget is exhausted', async () => {
        const { repository, failed } = makeRepository([row({ attempts: 4 })])
        const { dispatcher } = makeDispatcher({
            delivered: false,
            error: 'smtp unavailable',
        })
        const digest = new NotificationDigest.live(repository, dispatcher, {
            now: () => NOW,
        })

        await Effect.runPromise(digest.flushDue(NOW))

        expect(failed).toHaveBeenCalledWith(['digest-1'], 'smtp unavailable')
    })
})
