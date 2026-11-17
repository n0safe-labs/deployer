import { describe, expect, it } from 'vitest'

import type { DeploymentRule } from '@deployer/contracts-entities'

import { describeTrigger, providerWebhookUrl, triggerStatus } from '../summary'

const rule = (over: Partial<DeploymentRule>): DeploymentRule => ({
    id: 'r-1',
    projectId: 'p-1',
    name: 'rule',
    description: null,
    priority: 0,
    isActive: true,
    event: 'push',
    branchPattern: null,
    tagPattern: null,
    pathConditions: null,
    customCondition: null,
    action: 'deploy',
    deploymentStrategy: null,
    customStrategyScript: null,
    bypassCache: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
})

describe('triggerStatus', () => {
    it('counts active rules by what they do, per event', () => {
        const status = triggerStatus([
            rule({}),
            rule({ id: 'r-2', action: 'preview', event: 'pull_request' }),
            rule({ id: 'r-3', action: 'skip', event: 'pull_request' }),
            rule({ id: 'r-4', isActive: false }),
        ])
        expect(status.push).toEqual({
            deploy: 1,
            preview: 0,
            skip: 0,
            inactive: 1,
        })
        expect(status.pull_request).toEqual({
            deploy: 0,
            preview: 1,
            skip: 1,
            inactive: 0,
        })
        expect(status.tag.deploy).toBe(0)
    })
})

describe('describeTrigger', () => {
    it('says what a push does, and separates switched-off rules', () => {
        expect(
            describeTrigger({ deploy: 1, preview: 0, skip: 0, inactive: 0 })
        ).toBe('1 deploy')
        expect(
            describeTrigger({ deploy: 0, preview: 0, skip: 0, inactive: 2 })
        ).toBe('2 rule(s) switched off')
        expect(
            describeTrigger({ deploy: 0, preview: 0, skip: 0, inactive: 0 })
        ).toBe('no rule matches this event')
    })
})

describe('providerWebhookUrl', () => {
    it('joins the probe URL without doubling the slash', () => {
        expect(providerWebhookUrl('https://deployer.example/')).toBe(
            'https://deployer.example/webhooks/github'
        )
        expect(providerWebhookUrl(null)).toBeNull()
        expect(providerWebhookUrl('  ')).toBeNull()
    })
})
