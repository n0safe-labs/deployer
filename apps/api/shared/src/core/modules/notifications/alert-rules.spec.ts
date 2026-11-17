import { describe, expect, it } from 'vitest'

import {
    PROJECT_SETTINGS_CHANNEL,
    SERVICE_HEALTH_CHANNEL_PREFIX,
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
})
