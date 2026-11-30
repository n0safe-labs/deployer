import { describe, expect, it } from 'vitest'

import {
    serviceScheduleCreateBodySchema,
    serviceScheduleUpdateBodySchema,
    MAX_SERVICE_SCHEDULE_STEPS,
} from '@deployer/runtime-contracts'

const serviceId = '11111111-1111-4111-8111-111111111111'

const base = {
    serviceId,
    name: 'nightly',
    kind: 'cron' as const,
    expression: '0 1 * * *',
}

const step = (name: string) => ({ name, command: 'bun run task' })

function issuesOf(
    schema: { safeParse: (value: unknown) => unknown },
    value: unknown
): string[] {
    const parsed = schema.safeParse(value) as {
        success: boolean
        error?: { issues: { message: string }[] }
    }
    return parsed.success
        ? []
        : (parsed.error?.issues ?? []).map((issue) => issue.message)
}

describe('service schedule step validation', () => {
    it('accepts a single-command schedule without steps', () => {
        expect(
            serviceScheduleCreateBodySchema.safeParse({
                ...base,
                command: 'bun run backup',
            }).success
        ).toBe(true)
    })

    it('accepts an ordered multi-step schedule', () => {
        expect(
            serviceScheduleCreateBodySchema.safeParse({
                ...base,
                steps: [step('fetch'), step('transform')],
            }).success
        ).toBe(true)
    })

    it('requires a command and refuses an invalid step image reference', () => {
        const messages = issuesOf(serviceScheduleCreateBodySchema, {
            ...base,
            steps: [
                {
                    name: 'fetch',
                    command: 'bun run fetch',
                    image: 'not a image',
                },
            ],
        })
        expect(messages.join('\n')).toContain('not a valid container image')
    })

    it('refuses duplicate step names', () => {
        const messages = issuesOf(serviceScheduleCreateBodySchema, {
            ...base,
            steps: [step('fetch'), step('fetch')],
        })
        expect(messages.join('\n')).toContain('used more than once')
    })

    it('refuses more than the step cap', () => {
        const steps = Array.from(
            { length: MAX_SERVICE_SCHEDULE_STEPS + 1 },
            (_, index) => step(`step-${String(index)}`)
        )
        expect(
            serviceScheduleCreateBodySchema.safeParse({ ...base, steps })
                .success
        ).toBe(false)
    })

    it('requires exactly one of command or steps on create', () => {
        expect(
            issuesOf(serviceScheduleCreateBodySchema, base).join('\n')
        ).toContain('exactly one')
        expect(
            issuesOf(serviceScheduleCreateBodySchema, {
                ...base,
                command: 'bun run backup',
                steps: [step('fetch')],
            }).join('\n')
        ).toContain('exactly one')
    })

    it('refuses command and steps together on update', () => {
        expect(
            issuesOf(serviceScheduleUpdateBodySchema, {
                expectedRowVersion: 0,
                command: 'bun run backup',
                steps: [step('fetch')],
            }).join('\n')
        ).toContain('not both')
    })

    it('accepts either command or steps alone on update', () => {
        expect(
            serviceScheduleUpdateBodySchema.safeParse({
                expectedRowVersion: 0,
                command: 'bun run backup',
            }).success
        ).toBe(true)
        expect(
            serviceScheduleUpdateBodySchema.safeParse({
                expectedRowVersion: 0,
                steps: [step('fetch')],
            }).success
        ).toBe(true)
    })
})
