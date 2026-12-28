import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { NotificationRouteCreate } from '@deployer/bff-contracts/modules/notifications'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AlertRuleRepository } from '../../alerts/remote/alert-rule.repository'
import type { AlertRuleRepositoryShape } from '../../alerts/remote/alert-rule.repository'
import type { AlertRuleRow, AlertRuleWrite } from '../../alerts/remote/types'
import { OnCallRepository } from '../../on-call/remote/on-call.repository'
import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { NotificationEnvPort } from '../notifications.ports'
import { NotificationRepository } from '../remote/notification.repository'
import type { NotificationRepositoryShape } from '../remote/notification.repository'
import {
    NotificationRouteRepository,
    type NotificationRouteRepositoryShape,
    type NotificationRouteRow,
    type NotificationRouteRuleLink,
} from '../repositories/notification-route.repository'

import { NotificationRoutesService } from './notification-route.service'

const NOW = new Date('2026-01-01T00:00:00.000Z')
const ROUTE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const ENVIRONMENT_ID = '44444444-4444-4444-8444-444444444444'

const actor = { userId: 'user-1', label: 'operator@example.com' }

const createInput = (
    overrides: Partial<NotificationRouteCreate> = {}
): NotificationRouteCreate => ({
    name: 'Production pages',
    description: null,
    enabled: true,
    scope: 'service',
    projectId: null,
    serviceId: SERVICE_ID,
    environmentId: null,
    eventTypes: ['deployment.failed', 'node.down'],
    severities: ['warning', 'critical'],
    channelIds: ['channel-1', 'channel-2'],
    cooldownSeconds: 300,
    escalationPolicyId: null,
    acknowledgeWithinMinutes: 0,
    digestWindowMinutes: 0,
    ...overrides,
})

function auditService() {
    return { recordQuietly: () => Effect.void } as never
}

function ruleRowOf(write: AlertRuleWrite, id: string): AlertRuleRow {
    return {
        id,
        name: write.name,
        description: write.description,
        scope: write.scope,
        projectId: write.projectId,
        serviceId: write.serviceId,
        environmentId: write.environmentId,
        conditionKind: write.conditionKind,
        eventType: write.eventType,
        metric: write.metric,
        comparator: write.comparator,
        threshold: write.threshold,
        durationSeconds: write.durationSeconds,
        severity: write.severity,
        routing: { ...write.routing },
        labels: { ...write.labels },
        cooldownSeconds: write.cooldownSeconds,
        enabled: write.enabled,
        createdBy: write.createdBy,
        createdAt: NOW,
        updatedAt: NOW,
    }
}

function makeRuleRepository() {
    const rules = new Map<string, AlertRuleRow>()
    let next = 1
    const created: AlertRuleWrite[] = []
    const updated: { id: string; write: AlertRuleWrite }[] = []
    const deleted: string[] = []
    const shape: AlertRuleRepositoryShape = {
        listAlertRules: () => Effect.succeed([...rules.values()]),
        findAlertRule: (id) => Effect.succeed(rules.get(id) ?? null),
        createAlertRule: (write) =>
            Effect.sync(() => {
                const row = ruleRowOf(write, `rule-${String(next)}`)
                next += 1
                created.push(write)
                rules.set(row.id, row)
                return row
            }),
        updateAlertRule: (id, patch) =>
            Effect.sync(() => {
                const existing = rules.get(id)
                if (existing === undefined) return null
                const row: AlertRuleRow = {
                    ...existing,
                    ...(patch as Partial<AlertRuleRow>),
                    updatedAt: NOW,
                }
                updated.push({ id, write: patch as AlertRuleWrite })
                rules.set(id, row)
                return row
            }),
        deleteAlertRule: (id) =>
            Effect.sync(() => {
                deleted.push(id)
                return rules.delete(id)
            }),
        listAlertSilences: () => Effect.succeed([]),
        findAlertSilence: () => Effect.succeed(null),
        createAlertSilence: () => Effect.die('unused'),
        updateAlertSilence: () => Effect.succeed(null),
        deleteAlertSilence: () => Effect.succeed(false),
        listAlertRuleStates: () => Effect.succeed([]),
        reconcileAlertRuleStates: () => Effect.void,
        listOpenIncidentsByResourcePrefix: () => Effect.succeed([]),
        resolveIncident: () => Effect.void,
    }
    return { shape, rules, created, updated, deleted }
}

type MutableRouteRepositoryShape = {
    -readonly [
        K in keyof NotificationRouteRepositoryShape
    ]: NotificationRouteRepositoryShape[K]
}

function makeRouteRepository(seed: NotificationRouteRow | null = null) {
    const routes = new Map<string, NotificationRouteRow>()
    if (seed !== null) routes.set(seed.id, seed)
    const links = new Map<string, NotificationRouteRuleLink[]>()
    const bindings = new Map<string, string>()
    const deletedRoutes: string[] = []
    const shape: MutableRouteRepositoryShape = {
        listRoutes: () => Effect.succeed([...routes.values()]),
        findRoute: (id) => Effect.succeed(routes.get(id) ?? null),
        createRoute: (input) => {
            const row = {
                id: ROUTE_ID,
                name: input.name,
                description: input.description,
                enabled: input.enabled,
                scope: input.scope,
                projectId: input.projectId,
                serviceId: input.serviceId,
                environmentId: input.environmentId,
                eventTypes: [...input.eventTypes],
                severities: [...input.severities],
                channelIds: [...input.channelIds],
                cooldownSeconds: input.cooldownSeconds,
                escalationPolicyId: input.escalationPolicyId,
                acknowledgeWithinMinutes: input.acknowledgeWithinMinutes,
                digestWindowMinutes: input.digestWindowMinutes,
                createdBy: input.createdBy,
                createdAt: NOW,
                updatedAt: NOW,
            }
            routes.set(row.id, row)
            return Effect.succeed(row)
        },
        updateRoute: (id, patch) =>
            Effect.sync(() => {
                const existing = routes.get(id)
                if (existing === undefined) return null
                const row: NotificationRouteRow = {
                    ...existing,
                    ...(patch as Partial<NotificationRouteRow>),
                    updatedAt: NOW,
                }
                routes.set(id, row)
                return row
            }),
        deleteRoute: (id) =>
            Effect.sync(() => {
                deletedRoutes.push(id)
                return routes.delete(id)
            }),
        listRouteAlertRules: (routeId) =>
            Effect.succeed(
                (links.get(routeId) ?? []).map((link, index) => ({
                    id: `link-${routeId}-${String(index)}`,
                    routeId,
                    eventType: link.eventType,
                    alertRuleId: link.alertRuleId,
                    createdAt: NOW,
                }))
            ),
        replaceRouteAlertRules: (routeId, next) =>
            Effect.sync(() => {
                links.set(routeId, [...next])
            }),
        setEscalationBinding: (ruleId, escalationPolicyId) =>
            Effect.sync(() => {
                bindings.set(ruleId, escalationPolicyId)
            }),
        deleteEscalationBindingsForRules: (ruleIds) =>
            Effect.sync(() => {
                for (const ruleId of ruleIds) bindings.delete(ruleId)
            }),
        createAck: () => Effect.succeed(null),
        listPendingAcks: () => Effect.succeed([]),
        findAck: () => Effect.succeed(null),
        acknowledgeAck: () => Effect.succeed(null),
        cancelPendingAcksForResource: () => Effect.succeed(0),
        createDigest: () => Effect.succeed(null),
        listDigests: () => Effect.succeed([]),
        listDueDigests: () => Effect.succeed([]),
        markDigestFlushed: () => Effect.void,
        markDigestFailed: () => Effect.void,
        markDigestNotConfigured: () => Effect.void,
        markDigestSuppressed: () => Effect.void,
    }
    return { shape, routes, links, bindings, deletedRoutes }
}

function run(
    program: Effect.Effect<
        unknown,
        unknown,
        | AlertRuleRepository
        | NotificationRepository
        | OnCallRepository
        | NotificationEnvPort
        | NotificationRouteRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients
        | PlatformSecret
    >,
    options: {
        rules: AlertRuleRepositoryShape
        routes: NotificationRouteRepositoryShape
    }
) {
    const channels: NotificationRepositoryShape = {
        findChannel: () => Effect.succeed(null),
        listChannels: () => Effect.succeed([]),
        createChannel: () => Effect.die('unused'),
        updateChannel: () => Effect.succeed(null),
        recordDelivery: () => Effect.void,
        listDeliveries: () => Effect.succeed([]),
        resolveEventContext: () =>
            Effect.succeed({
                projectId: null,
                serviceId: null,
                environment: null,
                environmentId: null,
                serviceName: null,
            }),
    }
    const onCall = {
        listSchedulesWithMembers: () => Effect.succeed([]),
        findScheduleWithMembers: () => Effect.succeed(null),
        createSchedule: () => Effect.die('unused'),
        updateSchedule: () => Effect.succeed(null),
        deleteSchedule: () => Effect.succeed(false),
        listOverrides: () => Effect.succeed([]),
        createOverride: () => Effect.die('unused'),
        deleteOverride: () => Effect.succeed(false),
        listPoliciesWithSteps: () => Effect.succeed([]),
        findPolicyWithSteps: () => Effect.succeed(null),
        createPolicy: () => Effect.die('unused'),
        updatePolicy: () => Effect.succeed(null),
        deletePolicy: () => Effect.succeed(false),
        listUsers: () => Effect.succeed([]),
        findUsersByIds: () => Effect.succeed([]),
        listChannels: () => Effect.succeed([]),
        listEscalationStates: () => Effect.succeed([]),
        listEscalationEvents: () => Effect.succeed([]),
        acknowledgeEscalationsForResource: () => Effect.succeed(0),
    } as never
    return Effect.runPromise(
        program.pipe(
            Effect.provideService(AlertRuleRepository, options.rules),
            Effect.provideService(NotificationRouteRepository, options.routes),
            Effect.provideService(NotificationRepository, channels),
            Effect.provideService(OnCallRepository, onCall),
            Effect.provideService(NotificationEnvPort, {
                get: () => undefined,
            }),
            Effect.provideService(PlatformAuditService, auditService()),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    )
}

describe('NotificationRoutesService projection', () => {
    it('creates one event rule per event type and records the map', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        await run(service.create(actor, createInput()), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })

        expect(ruleRepository.created).toHaveLength(2)
        const rules = [...ruleRepository.rules.values()]
        expect(rules.map((rule) => rule.eventType ?? '')).toEqual(
            expect.arrayContaining(['deployment.failed', 'node.down'])
        )
        for (const rule of rules) {
            expect(rule.conditionKind).toBe('event')
            expect(rule.routing).toEqual({
                channelIds: ['channel-1', 'channel-2'],
                allChannels: false,
            })
            expect(rule.severity).toBe('warning')
            expect(rule.cooldownSeconds).toBe(300)
            expect(rule.scope).toBe('service')
            expect(rule.serviceId).toBe(SERVICE_ID)
            expect(rule.labels.notification_route).toBe(ROUTE_ID)
        }
        expect(routeRepository.links.get(ROUTE_ID)).toHaveLength(2)
    })

    it('updates the existing rules, removes the dropped event and adds the new one', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()
        await run(service.create(actor, createInput()), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })
        const firstLinks = routeRepository.links.get(ROUTE_ID) ?? []
        const failedRule = firstLinks.find(
            (link) => link.eventType === 'deployment.failed'
        )

        await run(
            service.update(actor, ROUTE_ID, {
                name: 'Production pages v2',
                eventTypes: ['deployment.failed', 'mesh.link.down'],
                severities: ['critical'],
                channelIds: ['channel-3'],
            }),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        const links = routeRepository.links.get(ROUTE_ID) ?? []
        expect(links.map((link) => link.eventType).sort()).toEqual([
            'deployment.failed',
            'mesh.link.down',
        ])
        expect(
            links.find((link) => link.eventType === 'deployment.failed')
                ?.alertRuleId
        ).toBe(failedRule?.alertRuleId)
        const updated = ruleRepository.updated.find(
            (entry) => entry.id === failedRule?.alertRuleId
        )
        expect(updated?.write.name).toContain('Production pages v2')
        expect(updated?.write.routing.channelIds).toEqual(['channel-3'])
        expect(ruleRepository.deleted).toHaveLength(1)
        expect(ruleRepository.created).toHaveLength(3)
    })

    it('does not project a duplicate rule when the same route is saved twice', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()
        await run(service.create(actor, createInput()), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })
        await run(
            service.update(actor, ROUTE_ID, {
                eventTypes: ['deployment.failed', 'node.down'],
            }),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        expect(ruleRepository.created).toHaveLength(2)
        expect(ruleRepository.rules.size).toBe(2)
        expect(routeRepository.links.get(ROUTE_ID)).toHaveLength(2)
    })

    it('projects the lowest selected severity as the exact alert-rule floor', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        await run(
            service.create(
                actor,
                createInput({
                    eventTypes: ['deployment.failed'],
                    severities: ['warning', 'critical'],
                })
            ),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect([...ruleRepository.rules.values()][0]?.severity).toBe('warning')

        await run(
            service.update(actor, ROUTE_ID, {
                severities: ['critical'],
            }),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect([...ruleRepository.rules.values()][0]?.severity).toBe('critical')
    })

    it('refuses a non-contiguous severity set', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        const outcome = await run(
            service
                .create(
                    actor,
                    createInput({
                        eventTypes: ['deployment.failed'],
                        severities: ['info', 'critical'],
                    })
                )
                .pipe(Effect.flip),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        expect(outcome).toMatchObject({
            _tag: 'NotificationRouteInvalidError',
        })
        expect(ruleRepository.created).toHaveLength(0)
    })

    it("disables a digest route's projected rules until its window returns to 0", async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        await run(
            service.create(actor, createInput({ digestWindowMinutes: 15 })),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect(
            [...ruleRepository.rules.values()].every((rule) => !rule.enabled)
        ).toBe(true)

        await run(service.update(actor, ROUTE_ID, { digestWindowMinutes: 0 }), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })
        expect(
            [...ruleRepository.rules.values()].every((rule) => rule.enabled)
        ).toBe(true)
    })

    it('writes one policy binding per projected rule and clears it on delete', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()
        const policyId = '77777777-7777-4777-8777-777777777777'

        await run(
            service.create(
                actor,
                createInput({ escalationPolicyId: policyId })
            ),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect(routeRepository.bindings.size).toBe(2)
        for (const binding of routeRepository.bindings.values())
            expect(binding).toBe(policyId)

        await run(service.remove(actor, ROUTE_ID), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })
        expect(routeRepository.bindings.size).toBe(0)
    })

    it('replaces the binding when the policy changes and clears it when cleared', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()
        const firstPolicy = '77777777-7777-4777-8777-777777777777'
        const secondPolicy = '88888888-8888-4888-8888-888888888888'
        await run(
            service.create(
                actor,
                createInput({ escalationPolicyId: firstPolicy })
            ),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        await run(
            service.update(actor, ROUTE_ID, {
                escalationPolicyId: secondPolicy,
            }),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect([...routeRepository.bindings.values()]).toEqual([
            secondPolicy,
            secondPolicy,
        ])

        await run(
            service.update(actor, ROUTE_ID, { escalationPolicyId: null }),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )
        expect(routeRepository.bindings.size).toBe(0)
    })

    it('deletes only the rules the route created', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()
        await run(service.create(actor, createInput()), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })

        await run(service.remove(actor, ROUTE_ID), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })

        expect(ruleRepository.rules.size).toBe(0)
        expect(ruleRepository.deleted).toHaveLength(2)
        expect(routeRepository.deletedRoutes).toEqual([ROUTE_ID])
    })

    it('refuses a deadline without an escalation policy', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        const outcome = await run(
            service
                .create(actor, createInput({ acknowledgeWithinMinutes: 10 }))
                .pipe(Effect.flip),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        expect(outcome).toMatchObject({
            _tag: 'NotificationRouteInvalidError',
        })
        expect(ruleRepository.created).toHaveLength(0)
    })

    it('computes overdue from the stored deadline when listing acknowledgements', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        routeRepository.shape.listPendingAcks = () =>
            Effect.succeed([
                {
                    id: 'ack-1',
                    routeId: ROUTE_ID,
                    eventId: '55555555-5555-4555-8555-555555555555',
                    resourceKey: 'deployment:deployment-1',
                    escalationPolicyId: null,
                    dueAt: NOW,
                    acknowledgedAt: null,
                    acknowledgedBy: null,
                    state: 'pending',
                    createdAt: NOW,
                    updatedAt: NOW,
                    routeName: 'Production pages',
                    escalationPolicyName: null,
                },
            ])
        const service = new NotificationRoutesService.live()

        const view = (await run(service.acks(), {
            rules: ruleRepository.shape,
            routes: routeRepository.shape,
        })) as { acks: { overdue: boolean }[]; overdueCount: number }

        expect(view.acks[0]?.overdue).toBe(true)
        expect(view.overdueCount).toBe(1)
    })

    it('copies the project target and environment into the projected rule', async () => {
        const ruleRepository = makeRuleRepository()
        const routeRepository = makeRouteRepository()
        const service = new NotificationRoutesService.live()

        await run(
            service.create(
                actor,
                createInput({
                    scope: 'project',
                    projectId: PROJECT_ID,
                    serviceId: null,
                    environmentId: ENVIRONMENT_ID,
                    eventTypes: ['deployment.failed'],
                })
            ),
            { rules: ruleRepository.shape, routes: routeRepository.shape }
        )

        const [rule] = [...ruleRepository.rules.values()]
        expect(rule?.scope).toBe('project')
        expect(rule?.projectId).toBe(PROJECT_ID)
        expect(rule?.environmentId).toBe(ENVIRONMENT_ID)
        expect(rule?.serviceId).toBeNull()
    })
})
