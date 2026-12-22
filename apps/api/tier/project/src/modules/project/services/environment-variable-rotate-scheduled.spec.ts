import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectDb } from '@project/core/database/project-db'

import { ProjectInvalid } from '../domain/project/project.errors'
import { EnvironmentVariableStore } from '../repositories/environment-variable.repository'
import { ProjectStore } from '../repositories/project.repository'

import { EnvironmentVariableServiceImpl } from './environment-variable/environment-variable.service'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'
const VARIABLE = '33333333-3333-4333-8333-333333333333'

const row = (overrides: Record<string, unknown> = {}) => ({
    id: VARIABLE,
    environmentId: ENVIRONMENT,
    serviceId: null,
    key: 'DATABASE_URL',
    value: 'old-secret',
    isSecret: true,
    isDynamic: false,
    ...overrides,
})

function harness(options: { readonly current?: Record<string, unknown> } = {}) {
    const rotated: { value: string; keepPrevious: boolean }[] = []
    const store = {
        findById: vi.fn(() => Effect.succeed(options.current ?? row())),
        rotate: vi.fn(
            (
                _environmentId: string,
                _variableId: string,
                input: { value: string; keepPrevious: boolean }
            ) => {
                rotated.push(input)
                return Effect.succeed(
                    row({ key: 'DATABASE_URL', value: input.value })
                )
            }
        ),
        recordScanFindings: vi.fn(() => Effect.void),
    }
    const projects = {
        findEnvironmentById: vi.fn(() =>
            Effect.succeed({ id: ENVIRONMENT, projectId: PROJECT })
        ),
    }
    const service = new EnvironmentVariableServiceImpl()

    const effect = (input: { retirePrevious?: boolean } = {}) =>
        service
            .rotateScheduled(PROJECT, ENVIRONMENT, VARIABLE, input)
            .pipe(
                Effect.provideService(EnvironmentVariableStore, store as never),
                Effect.provideService(ProjectStore, projects as never),
                Effect.provideService(ProjectDb, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )

    const run = (input: { retirePrevious?: boolean } = {}) =>
        Effect.runPromise(effect(input))

    return { run, effect, rotated, store, projects }
}

describe('EnvironmentVariableService.rotateScheduled', () => {
    it('generates the value server-side and returns no secret', async () => {
        const { run, rotated } = harness()
        const result = await run()
        expect(result).toMatchObject({
            variableId: VARIABLE,
            key: 'DATABASE_URL',
        })
        expect(Object.keys(result)).toEqual(['variableId', 'rotatedAt', 'key'])
        expect(JSON.stringify(result)).not.toContain(rotated[0]?.value ?? '')
        expect(rotated[0]?.value).toMatch(/^[A-Za-z0-9_-]{40,}$/)
        expect(rotated[0]?.keepPrevious).toBe(true)
    })

    it('retires the previous generation only when asked', async () => {
        const { run, rotated } = harness()
        await run({ retirePrevious: true })
        expect(rotated[0]?.keepPrevious).toBe(false)
    })

    it('keeps the secret-type rule: a non-secret row is refused', async () => {
        const { effect } = harness({
            current: row({ isSecret: false }),
        })
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ProjectInvalid)
    })

    it('keeps the immutability rule: a dynamic row is refused', async () => {
        const { effect } = harness({
            current: row({ isDynamic: true }),
        })
        const failure = await Effect.runPromise(Effect.flip(effect()))
        expect(failure).toBeInstanceOf(ProjectInvalid)
    })
})
