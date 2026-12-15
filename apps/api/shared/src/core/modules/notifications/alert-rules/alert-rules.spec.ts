import { describe, expect, it } from 'vitest'

import {
    PROJECT_SETTINGS_CHANNEL,
    PROJECT_SETTINGS_EMAIL_CHANNEL,
    SERVICE_HEALTH_CHANNEL_PREFIX,
    SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX,
    alertRuleProblems,
    alertSilenceProblems,
    evaluateAlertRules,
    evaluateAlertSilences,
    evaluateMetricCondition,
    evaluateMetricConditions,
    metricConditionProblems,
    parseEmailRecipients,
    planAlertRuleChannels,
    selectAlertRule,
} from './alert-rules'

import type {
    AlertRuleDefinition,
    AlertRuleState,
    AlertSignal,
    AlertSilenceDefinition,
    MetricCondition,
} from './alert-rules'

const slack = 'https://hooks.slack.com/services/T/B/SECRET'

describe('planAlertRuleChannels', () => {
    it('turns the persisted project toggles into one slack channel', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {
                enableSlackNotifications: true,
                slackWebhookUrl: slack,
                notifyOnDeploymentFailure: true,
                notifyOnDeploymentSuccess: false,
                notifyOnServiceDown: true,
                emailRecipients: ['ops@example.com'],
            },
        })

        const channel = plan.channels.find(
            (row) => row.name === PROJECT_SETTINGS_CHANNEL
        )
        expect(channel).toEqual({
            name: PROJECT_SETTINGS_CHANNEL,
            kind: 'slack',
            target: slack,
            eventTypes: [
                'deployment.failed',
                'deployment.recovered',
                'service.down',
                'service.up',
            ],
            enabled: true,
        })
        expect(plan.emailRecipients).toBe(1)
    })

    it('disables the channel when the failure toggle is off and no other event is on', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {
                enableSlackNotifications: true,
                slackWebhookUrl: slack,
                notifyOnDeploymentFailure: false,
                notifyOnDeploymentSuccess: false,
                notifyOnServiceDown: false,
            },
        })

        expect(plan.channels[0]?.eventTypes).toEqual([])
        expect(plan.channels[0]?.enabled).toBe(false)
    })

    it('never enables the project channel without a URL', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: { enableSlackNotifications: true },
        })

        expect(plan.channels[0]?.target).toBeNull()
        expect(plan.channels[0]?.enabled).toBe(false)
    })

    it('adds a service health channel only when the service opted in', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {},
            serviceId: 'service-1',
            health: {
                alertOnFailure: true,
                alertWebhookUrl: 'https://health.example.com/hook',
            },
        })

        expect(plan.channels).toContainEqual({
            name: `${SERVICE_HEALTH_CHANNEL_PREFIX}service-1`,
            kind: 'webhook',
            target: 'https://health.example.com/hook',
            eventTypes: ['service.down', 'service.up'],
            enabled: true,
        })
    })

    it('does not report email recipients when email delivery is off', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {
                enableEmailNotifications: false,
                emailRecipients: ['ops@example.com'],
            },
        })

        expect(plan.emailRecipients).toBe(0)
    })

    it('materializes the project email recipients as a real email channel', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {
                enableEmailNotifications: true,
                emailRecipients: ['ops@example.com', 'OPS@example.com'],
                notifyOnDeploymentSuccess: true,
            },
        })

        expect(
            plan.channels.find(
                (channel) => channel.name === PROJECT_SETTINGS_EMAIL_CHANNEL
            )
        ).toEqual({
            name: PROJECT_SETTINGS_EMAIL_CHANNEL,
            kind: 'email',
            target: null,
            eventTypes: [
                'deployment.failed',
                'deployment.recovered',
                'deployment.succeeded',
                'service.down',
                'service.up',
            ],
            enabled: true,
            config: { recipients: ['ops@example.com'] },
        })
    })

    it('disables the project email channel instead of dropping it when email is off', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {
                enableEmailNotifications: false,
                emailRecipients: ['ops@example.com'],
            },
        })

        const email = plan.channels.find(
            (channel) => channel.name === PROJECT_SETTINGS_EMAIL_CHANNEL
        )
        expect(email?.enabled).toBe(false)
        expect(email?.config?.recipients).toEqual(['ops@example.com'])
    })

    it('materializes the service alert_email list without a hand-created channel', () => {
        const plan = planAlertRuleChannels({
            projectId: 'project-1',
            settings: {},
            serviceId: 'service-1',
            health: {
                alertOnFailure: true,
                alertEmail: 'oncall@example.com, second@example.com',
            },
        })

        expect(
            plan.channels.find(
                (channel) =>
                    channel.name ===
                    `${SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX}service-1`
            )
        ).toMatchObject({
            kind: 'email',
            enabled: true,
            eventTypes: ['service.down', 'service.up'],
            config: {
                recipients: ['oncall@example.com', 'second@example.com'],
            },
        })
    })

    it('parses a pasted alert_email list and drops invalid addresses', () => {
        expect(
            parseEmailRecipients(
                ' a@example.com; b@example.com\nnot-an-address, a@example.com'
            )
        ).toEqual(['a@example.com', 'b@example.com'])
        expect(parseEmailRecipients(null)).toEqual([])
    })
})

// ─── First-class rules and silences ─────────────────────────────────────────

const rule = (
    overrides: Partial<AlertRuleDefinition> = {}
): AlertRuleDefinition => ({
    id: 'rule-1',
    name: 'Database latency',
    description: null,
    scope: 'service',
    projectId: 'project-1',
    serviceId: 'service-1',
    environmentId: null,
    condition: {
        kind: 'metric',
        eventType: null,
        metric: 'service.latency.p95',
        comparator: 'gt',
        threshold: 1000,
        durationSeconds: 0,
    },
    severity: 'critical',
    routing: { channelIds: ['channel-1'], allChannels: false },
    labels: {},
    cooldownSeconds: 900,
    enabled: true,
    createdBy: null,
    ...overrides,
})

const signal = (overrides: Partial<AlertSignal> = {}): AlertSignal => ({
    kind: 'metric',
    name: 'service.latency.p95',
    subjectKey: 'service:service-1',
    projectId: 'project-1',
    serviceId: 'service-1',
    environmentId: null,
    severity: 'critical',
    value: 1500,
    since: null,
    labels: { service: 'service-1' },
    title: 'Latency high',
    message: 'p95 is 1500ms',
    occurredAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

describe('evaluateAlertRules', () => {
    it('matches a metric rule above its threshold for the same service', () => {
        const matches = evaluateAlertRules({
            rules: [rule()],
            signals: [signal()],
            states: [],
            at: new Date('2026-01-01T00:00:00.000Z'),
        })

        expect(matches).toHaveLength(1)
        expect(matches[0]?.fired).toBe(true)
    })

    it('never matches an unknown value, a wrong service or a below-threshold value', () => {
        const at = new Date('2026-01-01T00:00:00.000Z')
        expect(
            evaluateAlertRules({
                rules: [rule()],
                signals: [signal({ value: null })],
                states: [],
                at,
            })
        ).toHaveLength(0)
        expect(
            evaluateAlertRules({
                rules: [rule()],
                signals: [signal({ serviceId: 'service-2' })],
                states: [],
                at,
            })
        ).toHaveLength(0)
        expect(
            evaluateAlertRules({
                rules: [rule()],
                signals: [signal({ value: 500 })],
                states: [],
                at,
            })
        ).toHaveLength(0)
    })

    it('holds a sustained rule until the stored condition is old enough', () => {
        const at = new Date('2026-01-01T00:10:00.000Z')
        const sustained = rule({
            condition: { ...rule().condition, durationSeconds: 600 },
        })
        const states: AlertRuleState[] = [
            {
                ruleId: 'rule-1',
                subjectKey: 'service:service-1',
                conditionSince: new Date('2026-01-01T00:00:00.000Z'),
                lastValue: 1500,
                lastSeenAt: at,
                lastNotifiedAt: null,
            },
        ]

        const matches = evaluateAlertRules({
            rules: [sustained],
            signals: [signal()],
            states,
            at,
        })
        expect(matches[0]?.fired).toBe(true)
    })

    it('records a match that has not held long enough without firing it', () => {
        const at = new Date('2026-01-01T00:02:00.000Z')
        const sustained = rule({
            condition: { ...rule().condition, durationSeconds: 600 },
        })
        const matches = evaluateAlertRules({
            rules: [sustained],
            signals: [signal()],
            states: [
                {
                    ruleId: 'rule-1',
                    subjectKey: 'service:service-1',
                    conditionSince: new Date('2026-01-01T00:00:00.000Z'),
                    lastValue: 1500,
                    lastSeenAt: at,
                    lastNotifiedAt: null,
                },
            ],
            at,
        })

        expect(matches[0]?.fired).toBe(false)
        expect(selectAlertRule(matches)).toBeNull()
    })

    it('prefers the more specific rule when two match', () => {
        const at = new Date('2026-01-01T00:00:00.000Z')
        const platform = rule({
            id: 'platform',
            name: 'A platform rule',
            scope: 'platform',
            projectId: null,
            serviceId: null,
        })
        const service = rule({ id: 'service', name: 'A service rule' })
        const matches = evaluateAlertRules({
            rules: [platform, service],
            signals: [signal()],
            states: [],
            at,
        })

        expect(selectAlertRule(matches)?.rule.id).toBe('service')
    })

    it('treats an event rule label as delivery metadata, not a match criterion', () => {
        const at = new Date('2026-01-01T00:00:00.000Z')
        const eventRule = rule({
            condition: {
                kind: 'event',
                eventType: 'deployment.failed',
                metric: null,
                comparator: null,
                threshold: null,
                durationSeconds: 0,
            },
            scope: 'platform',
            projectId: null,
            serviceId: null,
            labels: { team: 'database' },
        })
        const deployment: AlertSignal = signal({
            kind: 'event',
            name: 'deployment.failed',
            severity: 'critical',
            value: null,
            labels: {},
        })

        expect(
            evaluateAlertRules({
                rules: [eventRule],
                signals: [deployment],
                states: [],
                at,
            })
        ).toHaveLength(1)
    })

    it('does not let an event rule lower the event severity', () => {
        const at = new Date('2026-01-01T00:00:00.000Z')
        const eventRule = rule({
            condition: {
                kind: 'event',
                eventType: 'deployment.failed',
                metric: null,
                comparator: null,
                threshold: null,
                durationSeconds: 0,
            },
            scope: 'platform',
            projectId: null,
            serviceId: null,
            severity: 'critical',
        })
        const info: AlertSignal = signal({
            kind: 'event',
            name: 'deployment.failed',
            severity: 'info',
            value: null,
        })

        expect(
            evaluateAlertRules({
                rules: [eventRule],
                signals: [info],
                states: [],
                at,
            })
        ).toHaveLength(0)
    })
})

describe('alertRuleProblems', () => {
    it('refuses a comparator without a threshold and a target that disagrees with the scope', () => {
        const problems = alertRuleProblems(
            rule({
                scope: 'platform',
                projectId: 'project-1',
                condition: { ...rule().condition, threshold: null },
            })
        )

        expect(problems).toContain('only a project rule may name a project')
        expect(problems).toContain(
            'a threshold and a comparator must be set together'
        )
    })
})

const silence = (
    overrides: Partial<AlertSilenceDefinition> = {}
): AlertSilenceDefinition => ({
    id: 'silence-1',
    name: 'Working on it',
    scope: 'service',
    projectId: null,
    serviceId: 'service-1',
    ruleId: null,
    labelKey: null,
    labelValue: null,
    startsAt: new Date('2026-01-01T00:00:00.000Z'),
    endsAt: new Date('2026-01-01T01:00:00.000Z'),
    reason: 'database migration',
    createdBy: null,
    ...overrides,
})

describe('evaluateAlertSilences', () => {
    const at = new Date('2026-01-01T00:30:00.000Z')
    const subject = {
        ruleId: 'rule-1',
        projectId: 'project-1',
        serviceId: 'service-1',
        labels: { team: 'database' },
        at,
    }

    it('matches a service silence while it is active', () => {
        expect(evaluateAlertSilences([silence()], subject)).toMatchObject({
            silenced: true,
            silence: { id: 'silence-1' },
        })
    })

    it('stops matching after its end and for another service', () => {
        expect(
            evaluateAlertSilences(
                [silence({ endsAt: new Date('2026-01-01T00:10:00.000Z') })],
                subject
            ).silenced
        ).toBe(false)
        expect(
            evaluateAlertSilences(
                [silence({ serviceId: 'service-2' })],
                subject
            ).silenced
        ).toBe(false)
    })

    it('matches a label silence by key and value, and a rule silence by id', () => {
        expect(
            evaluateAlertSilences(
                [
                    silence({
                        scope: 'label',
                        serviceId: null,
                        labelKey: 'team',
                        labelValue: 'database',
                    }),
                ],
                subject
            ).silenced
        ).toBe(true)
        expect(
            evaluateAlertSilences(
                [silence({ scope: 'rule', serviceId: null, ruleId: 'rule-1' })],
                subject
            ).silenced
        ).toBe(true)
    })

    it('requires a reason and an end after the start', () => {
        const problems = alertSilenceProblems(
            silence({
                reason: ' ',
                endsAt: new Date('2025-12-31T23:00:00.000Z'),
            })
        )
        expect(problems).toContain('the silence needs a reason')
        expect(problems).toContain('the silence must end after it starts')
    })
})

describe('multi-condition signal kinds and notChecked semantics', () => {
    const at = new Date('2026-01-01T00:10:00.000Z')
    const condition = (
        overrides: Partial<MetricCondition> = {}
    ): MetricCondition => ({
        id: 'condition-1',
        position: 0,
        kind: 'metric',
        metric: 'cpu.percent',
        comparator: 'gt',
        threshold: 90,
        durationSeconds: 0,
        enabled: true,
        ...overrides,
    })

    it('accepts budget and engine condition kinds', () => {
        expect(
            metricConditionProblems([
                condition({
                    id: 'a',
                    position: 0,
                    kind: 'budget',
                    metric: 'budget.availability.remainingRatio',
                }),
                condition({
                    id: 'b',
                    position: 1,
                    kind: 'engine',
                    metric: 'engine.nodes.down',
                }),
            ])
        ).toEqual([])
    })

    it('distinguishes missing from typed notChecked and retains no duration clock for either', () => {
        const notChecked = evaluateMetricCondition({
            condition: condition({ durationSeconds: 600 }),
            reading: null,
            notChecked: { source: 'health_checks', reason: 'db down' },
            state: {
                conditionSince: new Date(at.getTime() - 60_000),
                lastValue: 95,
            },
            at,
            staleAfterMs: 300_000,
        })
        expect(notChecked).toMatchObject({
            held: false,
            firing: false,
            missing: false,
            conditionSince: null,
            notChecked: { source: 'health_checks', reason: 'db down' },
        })

        const missing = evaluateMetricCondition({
            condition: condition({ durationSeconds: 600 }),
            reading: null,
            state: {
                conditionSince: new Date(at.getTime() - 60_000),
                lastValue: 95,
            },
            at,
            staleAfterMs: 300_000,
        })
        expect(missing).toMatchObject({
            held: false,
            firing: false,
            missing: true,
            notChecked: null,
        })
    })

    it('never holds/fires an AND group with an unreadable condition and reports typed notChecked', () => {
        const result = evaluateMetricConditions({
            conditions: [
                condition({ id: 'a', position: 0, metric: 'cpu.percent' }),
                condition({
                    id: 'b',
                    position: 1,
                    kind: 'slo',
                    metric: 'slo.availability.observedRatio',
                    comparator: 'lt',
                    threshold: 0.99,
                }),
            ],
            readings: new Map([['a', { value: 95, observedAt: at }]]),
            notChecked: new Map([
                ['b', { source: 'slo', reason: 'platform source slo denied' }],
            ]),
            states: new Map(),
            at,
            staleAfterMs: 300_000,
        })

        expect(result.held).toBe(false)
        expect(result.firing).toBe(false)
        expect(result.missing).toEqual([])
        expect(result.notChecked).toEqual([
            { source: 'slo', reason: 'platform source slo denied' },
        ])
    })
})
