import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DeploymentTriggerEvent } from '../deployment/triggers/base/deployment-trigger-source.interface'

import { ScheduleDeploymentTriggerSource } from './schedule-deployment-trigger.source'

const event = (payload: unknown): DeploymentTriggerEvent => ({
    provider: 'schedule',
    eventName: 'tick',
    payload,
})

const SERVICE_ID = '0d6f3c2a-1b4e-4f5a-8c7d-9e0f1a2b3c4d'

describe('ScheduleDeploymentTriggerSource', () => {
    const source = new ScheduleDeploymentTriggerSource()

    it('only claims an internal schedule tick', () => {
        expect(source.matches(event({}))).toBe(true)
        expect(
            source.matches({ ...event({}), provider: 'github' })
        ).toBe(false)
        expect(
            source.matches({ ...event({}), eventName: 'push' })
        ).toBe(false)
        expect(source.isEnabled()).toBe(true)
    })

    it('maps the internal tick to one custom-source input', async () => {
        const inputs = await Effect.runPromise(
            source.toTriggerInput(
                event({
                    serviceId: SERVICE_ID,
                    environment: 'production',
                    slot: '2026-12-09T03:00:00.000Z',
                })
            )
        )
        expect(inputs).toEqual([
            {
                serviceId: SERVICE_ID,
                environment: 'production',
                source: {
                    sourceType: 'custom',
                    customData: { scheduleSlot: '2026-12-09T03:00:00.000Z' },
                },
            },
        ])
    })

    it('returns null for a malformed payload instead of throwing', async () => {
        const malformed: unknown[] = [
            null,
            'tick',
            [],
            {},
            { serviceId: 'not-a-uuid', environment: 'production', slot: 'x' },
            { serviceId: SERVICE_ID, environment: '', slot: 'x' },
            { serviceId: SERVICE_ID, environment: 'production', slot: '   ' },
        ]
        for (const payload of malformed) {
            const inputs = await Effect.runPromise(
                source.toTriggerInput(event(payload))
            )
            expect(inputs).toBeNull()
        }
    })
})
