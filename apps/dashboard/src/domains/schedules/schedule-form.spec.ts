import { describe, expect, it } from 'vitest'

import type { ServiceSchedule } from '@deployer/bff-contracts'

import {
    emptyScheduleForm,
    emptyStep,
    formIsValid,
    formToCreateInput,
    formToUpdateInput,
    intOr,
    positiveIntOrNull,
    scheduleToForm,
    stepToWire,
} from './schedule-form'

const schedule: ServiceSchedule = {
    id: '11111111-1111-4111-8111-111111111111',
    serviceId: '22222222-2222-4222-8222-222222222222',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'node scripts/backup.js',
    steps: null,
    retries: 1,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'run_once',
    retryBackoffSeconds: 0,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 4,
    refusal: null,
    nextRunAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

function stepsForm() {
    const form = emptyScheduleForm()
    form.mode = 'steps'
    form.name = 'nightly'
    form.expression = '0 3 * * *'
    form.steps = [
        {
            name: 'backup',
            image: 'postgres:17',
            command: 'pg_dump app',
            timeoutSeconds: '120',
        },
        {
            name: 'upload',
            image: ' ',
            command: 'rclone copy /backup remote',
            timeoutSeconds: '',
        },
    ]
    return form
}

describe('numbers', () => {
    it('falls back when the field is empty or not a number', () => {
        expect(intOr('', 600)).toBe(600)
        expect(intOr('wat', 600)).toBe(600)
        expect(intOr('30', 600)).toBe(30)
    })

    it('treats a step timeout as optional', () => {
        expect(positiveIntOrNull('')).toBeNull()
        expect(positiveIntOrNull('0')).toBeNull()
        expect(positiveIntOrNull('45')).toBe(45)
    })
})

describe('step serialization', () => {
    it('omits an empty image and timeout rather than sending empty strings', () => {
        expect(
            stepToWire({
                name: 'backup',
                image: '  ',
                command: ' pg_dump ',
                timeoutSeconds: '',
            })
        ).toEqual({
            name: 'backup',
            image: null,
            command: 'pg_dump',
            timeoutSeconds: null,
        })
    })
})

describe('create input', () => {
    it('serializes a single command and fills the defaults', () => {
        const form = emptyScheduleForm()
        form.name = 'nightly'
        form.expression = '0 3 * * *'
        form.command = ' node scripts/backup.js '
        form.retries = ''
        form.timeoutSeconds = ''
        form.ttlSeconds = ''

        expect(formToCreateInput(form)).toEqual({
            name: 'nightly',
            kind: 'cron',
            expression: '0 3 * * *',
            timezone: 'UTC',
            overlap: 'skip',
            missedRunPolicy: 'run_once',
            retries: 0,
            retryBackoffSeconds: 0,
            timeoutSeconds: 600,
            ttlSeconds: 3600,
            enabled: true,
            command: 'node scripts/backup.js',
        })
    })

    it('serializes ordered steps and never sends command as well', () => {
        const body = formToCreateInput(stepsForm())

        expect(body.command).toBeUndefined()
        expect(body.steps?.map((step) => step.name)).toEqual([
            'backup',
            'upload',
        ])
        expect(body.steps?.[0]).toEqual({
            name: 'backup',
            image: 'postgres:17',
            command: 'pg_dump app',
            timeoutSeconds: 120,
        })
        expect(body.steps?.[1]?.image).toBeNull()
        expect(body.steps?.[1]?.timeoutSeconds).toBeNull()
    })
})

describe('missed-run and retry fields', () => {
    it('persists a non-default missed policy and backoff on create and update', () => {
        const form = stepsForm()
        form.missedRunPolicy = 'skip'
        form.retryBackoffSeconds = '30'

        expect(formToCreateInput(form)).toMatchObject({
            missedRunPolicy: 'skip',
            retryBackoffSeconds: 30,
        })
        expect(formToUpdateInput(form, 4)).toMatchObject({
            missedRunPolicy: 'skip',
            retryBackoffSeconds: 30,
        })
    })

    it('reads the stored policy and backoff back into the form', () => {
        const stored = scheduleToForm({
            ...schedule,
            missedRunPolicy: 'skip',
            retryBackoffSeconds: 7,
        })
        expect(stored.missedRunPolicy).toBe('skip')
        expect(stored.retryBackoffSeconds).toBe('7')
    })
})

describe('update input', () => {
    it('keeps the optimistic-concurrency version and sends one shape', () => {
        expect(formToUpdateInput(stepsForm(), 4)).toMatchObject({
            expectedRowVersion: 4,
            name: 'nightly',
        })
        expect(formToUpdateInput(stepsForm(), 4).command).toBeUndefined()

        const commandForm = scheduleToForm(schedule)
        const update = formToUpdateInput(commandForm, 4)
        expect(update.command).toBe('node scripts/backup.js')
        expect(update.steps).toBeUndefined()
    })
})

describe('schedule to form', () => {
    it('reads a command schedule and a steps schedule', () => {
        expect(scheduleToForm(schedule)).toMatchObject({
            mode: 'command',
            command: 'node scripts/backup.js',
            retries: '1',
            timeoutSeconds: '600',
            ttlSeconds: '3600',
        })

        const fromSteps = scheduleToForm({
            ...schedule,
            command: null,
            steps: [
                {
                    name: 'backup',
                    image: 'postgres:17',
                    command: 'pg_dump app',
                    timeoutSeconds: 120,
                },
            ],
        })
        expect(fromSteps.mode).toBe('steps')
        expect(fromSteps.command).toBe('')
        expect(fromSteps.steps).toEqual([
            {
                name: 'backup',
                image: 'postgres:17',
                command: 'pg_dump app',
                timeoutSeconds: '120',
            },
        ])
    })

    it('starts a steps editor with one empty step when the schedule has none', () => {
        const form = scheduleToForm({ ...schedule, command: null, steps: [] })
        expect(form.mode).toBe('command')
        expect(form.steps).toEqual([emptyStep()])
    })
})

describe('form validation', () => {
    it('refuses duplicate or malformed step names', () => {
        const duplicate = stepsForm()
        duplicate.steps[1]!.name = 'backup'
        expect(formIsValid(duplicate)).toBe(false)

        const malformed = stepsForm()
        malformed.steps[0]!.name = '-bad'
        expect(formIsValid(malformed)).toBe(false)

        expect(formIsValid(stepsForm())).toBe(true)
    })

    it('needs a command or at least one step', () => {
        const form = emptyScheduleForm()
        form.name = 'nightly'
        form.expression = '15m'
        form.kind = 'interval'
        expect(formIsValid(form)).toBe(false)
        form.command = 'true'
        expect(formIsValid(form)).toBe(true)
    })
})
