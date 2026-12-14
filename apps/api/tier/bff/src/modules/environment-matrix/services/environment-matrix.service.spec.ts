import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ServiceClients } from '@/clients/service-clients'

import { EnvironmentMatrixService } from './environment-matrix.service'

const VIEW = {
    projectId: 'p1',
    defaults: {
        variables: { LOG_LEVEL: 'info' },
        replicas: { min: 1, max: 2 },
    },
    environments: [],
    rows: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

function makeService() {
    const getEnvironmentMatrix = vi.fn(() => Effect.succeed(VIEW))
    const setEnvironmentMatrixDefault = vi.fn(() => Effect.succeed(VIEW))
    const setEnvironmentMatrixOverride = vi.fn(() => Effect.succeed(VIEW))
    const clearEnvironmentMatrixOverride = vi.fn(() => Effect.succeed(VIEW))
    const client = {
        getEnvironmentMatrix,
        setEnvironmentMatrixDefault,
        setEnvironmentMatrixOverride,
        clearEnvironmentMatrixOverride,
    }
    const effectFor = vi.fn(() => client)
    const registry = { effectFor } as unknown as ServiceClients['Service']

    return {
        service: provideTo(new EnvironmentMatrixService.live(), (program) =>
            program.pipe(Effect.provideService(ServiceClients, registry))
        ),
        getEnvironmentMatrix,
        setEnvironmentMatrixDefault,
        setEnvironmentMatrixOverride,
        clearEnvironmentMatrixOverride,
        effectFor,
    }
}

describe('EnvironmentMatrixService forwarding', () => {
    it('forwards the read to the project matrix contract', async () => {
        const { service, getEnvironmentMatrix, effectFor } = makeService()

        const view = await Effect.runPromise(service.getMatrix('p1'))

        expect(effectFor).toHaveBeenCalledWith('project', expect.anything())
        expect(getEnvironmentMatrix).toHaveBeenCalledWith({
            params: { id: 'p1' },
        })
        expect(view).toEqual(VIEW)
    })

    it('forwards default, override and clear with the body intact', async () => {
        const {
            service,
            setEnvironmentMatrixDefault,
            setEnvironmentMatrixOverride,
            clearEnvironmentMatrixOverride,
        } = makeService()

        await Effect.runPromise(
            service.setDefault('p1', {
                key: 'LOG_LEVEL',
                kind: 'variable',
                value: 'debug',
            })
        )
        await Effect.runPromise(
            service.setOverride('p1', {
                environmentId: 'env-1',
                key: 'replicas',
                kind: 'replicas',
                value: { min: 1, max: 3 },
            })
        )
        await Effect.runPromise(
            service.clearOverride('p1', {
                environmentId: 'env-1',
                key: 'LOG_LEVEL',
            })
        )

        expect(setEnvironmentMatrixDefault).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { key: 'LOG_LEVEL', kind: 'variable', value: 'debug' },
        })
        expect(setEnvironmentMatrixOverride).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: {
                environmentId: 'env-1',
                key: 'replicas',
                kind: 'replicas',
                value: { min: 1, max: 3 },
            },
        })
        expect(clearEnvironmentMatrixOverride).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { environmentId: 'env-1', key: 'LOG_LEVEL' },
        })
    })
})
