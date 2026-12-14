import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { deploymentContract } from '@deployer/runtime-contracts'

import {
    ReleasesClientsPort,
    runtimeScalePreviewRouter,
} from '../releases.clients.port'

import { ReleasesService } from './releases.service'

/**
 * D01 Feature 2 (BFF half): the scale preview and apply are forwarded to the
 * runtime, never judged here. These cases pin the forwarding — the exact
 * service id and count sent, the preview answer returned verbatim (refusal
 * included), the apply answer mapped with `auditRecorded` reported only
 * when the runtime reports it, and a runtime refusal reaching the caller
 * unchanged.
 *
 * The fake port follows this tier's spec pattern (`as never` on the
 * `effectFor` stand-in, as in `node.service.spec.ts`): `effectFor` is generic
 * over the bound contract, so one fake answers by contract identity.
 */

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const PREVIEW = {
    serviceId: SERVICE_ID,
    serviceName: 'api',
    currentReplicas: 2,
    currentReplicasReason: null,
    targetReplicas: 5,
    environment: 'production',
    environmentMinReplicas: 1,
    environmentMaxReplicas: 10,
    environmentBoundsReason: null,
    autoscalingMinReplicas: null,
    autoscalingCeiling: 20,
    autoscalingReason: null,
    quotaLimitReplicas: 50,
    quotaAllowed: true,
    quotaReason: 'Target 5 is within the project quota.',
    capacity: {
        status: 'known' as const,
        fits: true,
        reason: 'Projected replicas fit the eligible nodes.',
        eligibleNodeCount: 3,
        totalCpuNanoCpus: 4_000_000_000,
        projectedCpuNanoCpus: 1_000_000_000,
        totalMemoryBytes: 8_589_934_592,
        projectedMemoryBytes: 2_147_483_648,
    },
    scaleToZeroAllowed: false,
    scaleToZeroSource: 'none' as const,
    scaleToZeroReason: 'No scale-to-zero declaration is configured.',
    allowed: true,
    refusalCode: null,
    refusalReason: null,
}

const SCALE_OK = {
    serviceId: SERVICE_ID,
    serviceName: 'api',
    replicas: 5,
    runningReplicas: 5,
    message: 'Scaled api to 5 replica(s)',
}

function makeService(fakes: {
    scalePreview?: ReturnType<typeof vi.fn>
    scale?: ReturnType<typeof vi.fn>
}) {
    const scalePreview =
        fakes.scalePreview ?? vi.fn(() => Effect.succeed(PREVIEW))
    const scale = fakes.scale ?? vi.fn(() => Effect.succeed(SCALE_OK))
    const effectFor = vi.fn((name: string, contract: unknown) => {
        if (contract === runtimeScalePreviewRouter) return { scalePreview }
        if (contract === deploymentContract) return { scale }
        throw new Error(`unexpected client bind: ${name}`)
    })
    const impl = new ReleasesService.live()
    const run = <A>(effect: Effect.Effect<A, unknown, ReleasesClientsPort>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { impl, run, scalePreview, scale, effectFor }
}

describe('scalePreview', () => {
    it('forwards the service and count to the runtime preview and returns its answer verbatim', async () => {
        const { impl, run, scalePreview, effectFor } = makeService({})

        const answer = await run(impl.scalePreview(SERVICE_ID, 5))

        expect(effectFor).toHaveBeenCalledWith(
            'runtime',
            runtimeScalePreviewRouter
        )
        expect(scalePreview).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
            body: { replicas: 5 },
        })
        expect(answer).toEqual(PREVIEW)
    })

    it('returns a refusal verbatim instead of judging it in the BFF', async () => {
        const refused = {
            ...PREVIEW,
            targetReplicas: 0,
            scaleToZeroAllowed: false,
            allowed: false,
            refusalCode: 'scale_to_zero_not_declared' as const,
            refusalReason: 'Scaling to zero is not declared for this service.',
        }
        const scalePreview = vi.fn(() => Effect.succeed(refused))
        const { impl, run } = makeService({ scalePreview })

        const answer = await run(impl.scalePreview(SERVICE_ID, 0))

        expect(answer.allowed).toBe(false)
        expect(answer.refusalCode).toBe('scale_to_zero_not_declared')
        expect(answer.refusalReason).toBe(refused.refusalReason)
    })
})

describe('scaleApply', () => {
    it('forwards to the runtime scale and reports auditRecorded as null while the runtime does not report it', async () => {
        const { impl, run, scale } = makeService({})

        const answer = await run(impl.scaleApply(SERVICE_ID, 5))

        expect(scale).toHaveBeenCalledWith({
            params: { serviceId: SERVICE_ID },
            body: { replicas: 5 },
        })
        expect(answer).toEqual({ ...SCALE_OK, auditRecorded: null })
    })

    it('passes auditRecorded through when the runtime reports it', async () => {
        const scale = vi.fn(() =>
            Effect.succeed({ ...SCALE_OK, auditRecorded: true })
        )
        const { impl, run } = makeService({ scale })

        const answer = await run(impl.scaleApply(SERVICE_ID, 5))

        expect(answer.auditRecorded).toBe(true)
    })

    it('does not swallow the runtime refusing the scale', async () => {
        const scale = vi.fn(() =>
            Effect.fail(new Error('Target 500 exceeds the project quota'))
        )
        const { impl, run, scalePreview } = makeService({ scale })

        await expect(run(impl.scaleApply(SERVICE_ID, 5))).rejects.toThrow(
            'exceeds the project quota'
        )
        expect(scalePreview).not.toHaveBeenCalled()
    })
})
