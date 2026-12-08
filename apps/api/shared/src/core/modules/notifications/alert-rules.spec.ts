import { describe, expect, it } from 'vitest'

import {
    PROJECT_SETTINGS_CHANNEL,
    PROJECT_SETTINGS_EMAIL_CHANNEL,
    SERVICE_HEALTH_CHANNEL_PREFIX,
    SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX,
    parseEmailRecipients,
    planAlertRuleChannels,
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
