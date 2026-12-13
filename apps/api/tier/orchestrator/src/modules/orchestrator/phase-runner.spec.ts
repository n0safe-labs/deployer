import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchLike } from '@deployer/orchestrator'

import { TierProvisioningFailed } from '../provisioning/provisioning/provisioning.errors'

import { OrchestratorService } from './orchestrator.service'
import { PhaseRunner } from './phase-runner'

import type { ProvisioningService } from '../provisioning/provisioning/provisioning.service'

const run = Effect.runSync

/** A provisioner that succeeds without touching Docker — the phase runner is what is under test. */
const provisions = (): ProvisioningService['Service'] => ({
    provision: () =>
        Effect.succeed({ apiUrl: 'http://svc-bff:3005', services: [] }),
})

function orchestrator(mode: 'compose' | 'swarm' = 'compose') {
    const dir = mkdtempSync(join(tmpdir(), 'phase-runner-'))
    return new OrchestratorService.live(join(dir, 'state.json'), mode)
}

/** A configured, booted node: `ready` in compose, `launching` in swarm. */
function booted(mode: 'compose' | 'swarm' = 'compose') {
    const service = orchestrator(mode)
    run(service.handover('setup_done'))
    return { service, status: run(service.boot()) }
}

/** A fetch that answers 200 everywhere except the named services. */
function fetchAnswering(down: readonly string[] = []): FetchLike {
    const urlOf = (input: string | URL | Request): string =>
        typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url

    return (input) =>
        Promise.resolve(
            new Response(null, {
                status: down.some((name) =>
                    urlOf(input).includes(`svc-${name}:`)
                )
                    ? 503
                    : 200,
            })
        )
}

describe('PhaseRunner', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('advances a ready node to running once every service answers', async () => {
        const { service, status } = booted('compose')
        expect(status.phase).toBe('ready')

        new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(),
        }).start()
        await vi.advanceTimersByTimeAsync(2_000)

        expect(run(service.status()).phase).toBe('running')
        expect(run(service.gate('bff')).allowed).toBe(true)
    })

    it('keeps probing while one service is down, then advances', async () => {
        const { service } = booted('compose')

        const runner = new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(['runtime']),
        })
        runner.start()
        await vi.advanceTimersByTimeAsync(6_000)
        expect(run(service.status()).phase).toBe('ready')

        runner.stop()
        const recovered = new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(),
        })
        recovered.start()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(run(service.status()).phase).toBe('running')
    })

    it('provisions a swarm tier when launching, then advances to ready', async () => {
        const { service, status } = booted('swarm')
        expect(status.phase).toBe('launching')

        const provision = vi.fn(() =>
            Effect.succeed({ apiUrl: 'http://svc-bff:3005', services: [] })
        )
        const fetchImpl = vi.fn(fetchAnswering())
        new PhaseRunner(service, { provision }, { fetchImpl }).start()
        await vi.advanceTimersByTimeAsync(2_000)

        expect(provision).toHaveBeenCalledWith(null)
        expect(run(service.status()).phase).toBe('ready')
        // This tick provisioned; the probe starts on the next one.
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('keeps launching and retries when provisioning fails', async () => {
        const { service } = booted('swarm')
        const provision = vi
            .fn()
            .mockReturnValueOnce(
                Effect.fail(
                    new TierProvisioningFailed({ reason: 'no BFF image' })
                )
            )
            .mockReturnValue(
                Effect.succeed({
                    apiUrl: 'http://svc-bff:3005',
                    services: [],
                })
            )

        new PhaseRunner(service, { provision }).start()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(provision).toHaveBeenCalledTimes(1)
        expect(run(service.status()).phase).toBe('launching')

        await vi.advanceTimersByTimeAsync(2_000)
        expect(provision).toHaveBeenCalledTimes(2)
        expect(run(service.status()).phase).toBe('ready')
    })

    it('advances a compose launching node without provisioning', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'phase-runner-'))
        const service = new OrchestratorService.live(
            join(dir, 'state.json'),
            'compose',
            () => 'not_started'
        )
        run(service.boot())
        run(service.advance('clustering'))
        run(service.advance('launching'))
        expect(run(service.status()).phase).toBe('launching')

        const provision = vi.fn()
        new PhaseRunner(service, { provision }).start()
        await vi.advanceTimersByTimeAsync(2_000)

        expect(provision).not.toHaveBeenCalled()
        expect(run(service.status()).phase).toBe('ready')
    })

    it('stops the loop after advancing', async () => {
        const { service } = booted('compose')

        const fetchImpl = vi.fn(fetchAnswering())
        new PhaseRunner(service, provisions(), { fetchImpl }).start()
        await vi.advanceTimersByTimeAsync(2_000)
        const calls = fetchImpl.mock.calls.length

        await vi.advanceTimersByTimeAsync(10_000)
        expect(fetchImpl.mock.calls.length).toBe(calls)
        expect(run(service.status()).phase).toBe('running')
    })

    it('start is idempotent and stop really stops', async () => {
        const { service } = booted('compose')

        const fetchImpl = vi.fn(fetchAnswering(['identity']))
        const runner = new PhaseRunner(service, provisions(), { fetchImpl })
        runner.start()
        runner.start()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(fetchImpl).toHaveBeenCalledTimes(5)

        runner.stop()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(fetchImpl).toHaveBeenCalledTimes(5)
    })
})
