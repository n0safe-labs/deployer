import '@/test-support/mocks'

import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { mutationFor, resetMutations, resetScenario } from '@/test-support'
import { PROJECT_ID, SERVICE_ID } from '@/test-support/fixtures/projects'

import { useCreateServiceFlow } from './CreateService.flow'

/**
 * P1-3 / MF-01: the flow used to return `true` even when nothing deployed, so
 * the wizard closed on a lie. It now returns the ids it actually produced, and
 * `null` only when nothing was created.
 */
afterEach(() => {
    cleanup()
    resetScenario()
    resetMutations()
})

const RUN_ID = '0190d000-0000-7000-8000-0000000000cc'

function mockCreate(resolved: unknown) {
    mutationFor('useCreateService').mutateAsync.mockResolvedValue({
        status: 201,
        body: resolved,
    })
}

function mockTrigger(resolved: unknown) {
    mutationFor('useTriggerDeployment').mutateAsync.mockResolvedValue(resolved)
}

const CREATED = {
    id: SERVICE_ID,
    name: 'api',
    providerId: 'github',
    providerConfig: {
        sourceUrl: 'https://github.com/acme/api',
        branch: 'main',
    },
}

const PAYLOAD = { basicInfo: { name: 'api' } }

describe('useCreateServiceFlow', () => {
    it('returns the service id and the run id it started', async () => {
        mockCreate(CREATED)
        mockTrigger({
            deploymentId: RUN_ID,
            status: 'queued',
            message: 'Deployment queued',
        })

        const { result } = renderHook(() => useCreateServiceFlow(PROJECT_ID))
        const outcome = await result.current.submit(PAYLOAD, {
            deployAfterCreate: true,
        })

        expect(outcome).toEqual({
            serviceId: SERVICE_ID,
            serviceName: 'api',
            domainsAttached: 0,
            deploymentId: RUN_ID,
            environment: 'production',
        })
    })

    it('returns the service id with no run id when only creating', async () => {
        mockCreate(CREATED)

        const { result } = renderHook(() => useCreateServiceFlow(PROJECT_ID))
        const outcome = await result.current.submit(PAYLOAD, {
            deployAfterCreate: false,
        })

        expect(outcome).toMatchObject({
            serviceId: SERVICE_ID,
            deploymentId: null,
            environment: null,
        })
        expect(mutationFor('useTriggerDeployment').mutateAsync).not.toBeCalled()
    })

    it('still reports the created service when the deployment never started', async () => {
        mockCreate(CREATED)
        mutationFor('useTriggerDeployment').mutateAsync.mockRejectedValue(
            new Error('no runner')
        )

        const { result } = renderHook(() => useCreateServiceFlow(PROJECT_ID))
        const outcome = await result.current.submit(PAYLOAD, {
            deployAfterCreate: true,
        })

        expect(outcome).toMatchObject({
            serviceId: SERVICE_ID,
            deploymentId: null,
        })
    })

    it('returns null when the service was not created', async () => {
        mutationFor('useCreateService').mutateAsync.mockRejectedValue(
            new Error('name taken')
        )

        const { result } = renderHook(() => useCreateServiceFlow(PROJECT_ID))
        const outcome = await result.current.submit(PAYLOAD, {
            deployAfterCreate: true,
        })

        expect(outcome).toBeNull()
    })
})
