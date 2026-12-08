import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import { BaseTriggerService } from './base-bridge.service'

const payloadSchema = z.object({ value: z.string() })

/** A distinct bridge key per test keeps the static shared state from leaking between cases. */
const triggerFor = (key: string) =>
    new (class extends BaseTriggerService<typeof payloadSchema> {
        static readonly bridgeId = key
    })(payloadSchema)

describe('BaseTriggerService.waitForOrTimeout', () => {
    it('settles on an emission made after the wait starts', async () => {
        const trigger = triggerFor('next-emission')

        const waiting = trigger.waitForOrTimeout(5_000)
        trigger.emit({ value: 'ready' })

        await expect(waiting).resolves.toEqual({ value: 'ready' })
    })

    it('returns the last value when one was already emitted', async () => {
        const trigger = triggerFor('already-emitted')
        trigger.emit({ value: 'first' })

        await expect(trigger.waitForOrTimeout(0)).resolves.toEqual({
            value: 'first',
        })
    })

    it('times out without a timer chain when nothing is emitted', async () => {
        const trigger = triggerFor('timeout')

        await expect(trigger.waitForOrTimeout(0)).rejects.toThrow(
            'waitForOrTimeout timed out'
        )
    })
})
