import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TierProvisioningFailed } from './provisioning.errors'
import { ProvisioningService } from './provisioning.service'

import type { ApiServiceProvisioner } from '../api-service-provisioner/api-service-provisioner.service'

const provisioned = {
    url: 'http://svc-bff:3005',
    serviceName: 'svc-bff',
    services: ['svc-orchestrator', 'svc-health', 'svc-bff'],
}

function make(ensureTier: ReturnType<typeof vi.fn>) {
    return new ProvisioningService.live({
        ensureTier,
    } as unknown as ApiServiceProvisioner['Service'])
}

const run = Effect.runPromise

describe('ProvisioningService', () => {
    it('reports the backend and every app it converged', async () => {
        const service = make(vi.fn().mockResolvedValue(provisioned))

        await expect(run(service.provision(null))).resolves.toEqual({
            apiUrl: 'http://svc-bff:3005',
            services: ['svc-orchestrator', 'svc-health', 'svc-bff'],
        })
    })

    it('forwards a single-service image override to the tier', async () => {
        const ensureTier = vi.fn().mockResolvedValue(provisioned)
        const service = make(ensureTier)

        await run(service.provision(null, { runtime: 'svc-runtime:next' }))

        expect(ensureTier).toHaveBeenCalledWith(
            null,
            { runtime: 'svc-runtime:next' },
            {}
        )
    })

    it('forwards a single-service version override to the tier', async () => {
        const ensureTier = vi.fn().mockResolvedValue(provisioned)
        const service = make(ensureTier)

        await run(service.provision(null, {}, { runtime: 'runtime@3.0.0' }))

        expect(ensureTier).toHaveBeenCalledWith(
            null,
            {},
            { runtime: 'runtime@3.0.0' }
        )
    })

    it('passes empty override maps when the caller names none', async () => {
        const ensureTier = vi.fn().mockResolvedValue(provisioned)
        const service = make(ensureTier)

        await run(service.provision(null))

        expect(ensureTier).toHaveBeenCalledWith(null, {}, {})
    })

    it('joins an in-flight provision instead of scheduling the tier twice', async () => {
        let release: (value: typeof provisioned) => void = () => undefined
        const ensureTier = vi
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<typeof provisioned>(
                        (resolve) => (release = resolve)
                    )
            )
            .mockResolvedValue(provisioned)
        const service = make(ensureTier)

        const first = run(service.provision(null))
        const second = run(service.provision(true))

        expect(ensureTier).toHaveBeenCalledTimes(1)

        release(provisioned)
        await expect(first).resolves.toMatchObject({ apiUrl: provisioned.url })
        await expect(second).resolves.toMatchObject({ apiUrl: provisioned.url })

        // A settled run releases the slot; a later retry converges again.
        await run(service.provision(null))
        expect(ensureTier).toHaveBeenCalledTimes(2)
    })

    it('maps a provisioning failure to the typed domain error, with the reason intact', async () => {
        const service = make(
            vi
                .fn()
                .mockRejectedValue(new Error('DEPLOYER_BFF_IMAGE is required'))
        )

        const error: unknown = await run(service.provision(null)).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(TierProvisioningFailed)
        if (error instanceof TierProvisioningFailed) {
            expect(error.reason).toBe('DEPLOYER_BFF_IMAGE is required')
        }
    })
})
