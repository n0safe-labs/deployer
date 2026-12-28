import { describe, expect, it } from 'vitest'

import {
    fleetDeploymentRuleImportPayload,
    runtimeScheduleImportPayload,
    type RuntimeScheduleImportSource,
} from './owned-writes.client'

describe('owned-writes payload mappers', () => {
    it('maps a document schedule to the runtime import item', () => {
        const schedule: RuntimeScheduleImportSource = {
            name: 'nightly',
            enabled: true,
            kind: 'cron',
            expression: '0 3 * * *',
            timezone: 'UTC',
            overlap: 'skip',
            command: 'npm run nightly',
            steps: null,
            retries: 2,
            timeoutSeconds: 300,
            ttlSeconds: 3600,
        }

        expect(runtimeScheduleImportPayload('svc-1', [schedule])).toEqual({
            serviceId: 'svc-1',
            schedules: [
                {
                    name: 'nightly',
                    enabled: true,
                    kind: 'cron',
                    expression: '0 3 * * *',
                    timezone: 'UTC',
                    overlap: 'skip',
                    command: 'npm run nightly',
                    steps: null,
                    retries: 2,
                    timeoutSeconds: 300,
                    ttlSeconds: 3600,
                },
            ],
        })
    })

    it('maps an export snapshot scheduleKind to the runtime kind', () => {
        const snapshot = {
            id: 'schedule-row',
            serviceId: 'svc-1',
            name: 'tick',
            enabled: false,
            scheduleKind: 'interval' as const,
            expression: '15m',
            timezone: 'Europe/Paris',
            overlap: 'replace' as const,
            command: null,
            steps: [{ name: 'one', image: null, command: null, env: null }],
            retries: 0,
            timeoutSeconds: 60,
            ttlSeconds: 120,
        }

        const payload = runtimeScheduleImportPayload('svc-1', [snapshot])

        expect(payload.schedules[0]).toEqual({
            name: 'tick',
            enabled: false,
            kind: 'interval',
            expression: '15m',
            timezone: 'Europe/Paris',
            overlap: 'replace',
            command: null,
            steps: [{ name: 'one', image: null, command: null, env: null }],
            retries: 0,
            timeoutSeconds: 60,
            ttlSeconds: 120,
        })
        expect('id' in (payload.schedules[0] ?? {})).toBe(false)
        expect('scheduleKind' in (payload.schedules[0] ?? {})).toBe(false)
    })

    it('maps deployment rules to the fleet import item', () => {
        const rule = {
            id: 'rule-row',
            projectId: 'proj-1',
            name: 'main',
            description: 'deploy main',
            priority: 10,
            isActive: true,
            event: 'push' as const,
            branchPattern: 'main',
            tagPattern: null,
            pathConditions: {
                include: ['src/**'],
                exclude: ['docs/**'],
                requireAll: true,
            },
            customCondition: null,
            action: 'deploy' as const,
            deploymentStrategy: 'blue-green' as const,
            customStrategyScript: null,
            bypassCache: true,
            environment: {
                values: {},
                secrets: [{ key: 'TOKEN' as const, value: 'REQUIRED_SECRET' as const }],
            },
        }

        const payload = fleetDeploymentRuleImportPayload('proj-1', [rule])

        expect(payload).toEqual({
            projectId: 'proj-1',
            rules: [
                {
                    name: 'main',
                    description: 'deploy main',
                    priority: 10,
                    isActive: true,
                    event: 'push',
                    branchPattern: 'main',
                    tagPattern: null,
                    pathConditions: {
                        include: ['src/**'],
                        exclude: ['docs/**'],
                        requireAll: true,
                    },
                    customCondition: null,
                    action: 'deploy',
                    deploymentStrategy: 'blue-green',
                    customStrategyScript: null,
                    bypassCache: true,
                },
            ],
        })
        expect('environment' in (payload.rules[0] ?? {})).toBe(false)
    })

    it('passes through later transfer event kinds unchanged', () => {
        const payload = fleetDeploymentRuleImportPayload('proj-1', [
            {
                name: 'nightly',
                description: 'd'.repeat(2000),
                priority: 0,
                isActive: true,
                event: 'manual',
                branchPattern: null,
                tagPattern: null,
                pathConditions: null,
                customCondition: null,
                action: 'skip',
                deploymentStrategy: null,
                customStrategyScript: null,
                bypassCache: false,
            },
        ])

        expect(payload.rules[0]?.event).toBe('manual')
    })
})
