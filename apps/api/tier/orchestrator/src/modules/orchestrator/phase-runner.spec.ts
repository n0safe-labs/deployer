import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchLike } from '@deployer/orchestrator'

import { TierProvisioningFailed } from '../provisioning/provisioning.errors'

import { OrchestratorService } from './orchestrator.service'
import { PhaseRunner } from './phase-runner'

import type { ProvisioningService } from '../provisioning/provisioning.service'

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
        vi.setSystemTime(0)
    })
    afterEach(() => {
        vi.restoreAllMocks()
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

    it('warns once per failed service and throttles repeat diagnostics', async () => {
        const { service } = booted('compose')
        const logs = spyLogger()
        const down = ['runtime']
        new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(down),
        }).start()

        await vi.advanceTimersByTimeAsync(2_000)
        expect(logs.warn()).toEqual([
            'Readiness probe failed for runtime: HTTP 503',
        ])
        expect(logs.summaries()).toEqual([
            'Readiness probe summary: 1 service(s) unhealthy (runtime); probe 1; phase ready',
        ])

        // 14 more ticks (28s) stay inside the 30s window: no repeat warning or summary.
        await vi.advanceTimersByTimeAsync(28_000)
        expect(logs.warn()).toHaveLength(1)
        expect(logs.repeatFailures()).toEqual([])
        expect(logs.summaries()).toHaveLength(1)

        // At 30s after the first failure, one debug line and one summary are allowed.
        await vi.advanceTimersByTimeAsync(2_000)
        expect(logs.warn()).toHaveLength(1)
        expect(logs.repeatFailures()).toEqual([
            'Readiness probe still failing for runtime after 30000 ms: HTTP 503',
        ])
        expect(logs.summaries()).toHaveLength(2)
    })

    it('logs recovery at INFO and the release summary when all services answer', async () => {
        const { service } = booted('compose')
        const logs = spyLogger()
        const down = ['runtime']
        new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(down),
        }).start()

        await vi.advanceTimersByTimeAsync(2_000)
        expect(logs.warn()).toHaveLength(1)
        expect(run(service.status()).phase).toBe('ready')

        down.pop()
        await vi.advanceTimersByTimeAsync(2_000)

        expect(run(service.status()).phase).toBe('running')
        expect(logs.log()).toContain(
            'Readiness probe recovered for runtime after 2000 ms'
        )
        expect(logs.log()).toContain(
            'Tier released: phase ready -> running after 2 probe(s)'
        )
        expect(logs.warn()).toHaveLength(1)
        expect(logs.debug()).toContain('Phase runner stopped')
    })

    it('logs a new probe summary when the unhealthy set changes', async () => {
        const { service } = booted('compose')
        const logs = spyLogger()
        const down = ['runtime']
        new PhaseRunner(service, provisions(), {
            fetchImpl: fetchAnswering(down),
        }).start()

        await vi.advanceTimersByTimeAsync(2_000)
        down.push('fleet')
        await vi.advanceTimersByTimeAsync(2_000)
        await vi.advanceTimersByTimeAsync(2_000)

        expect(logs.summaries()).toEqual([
            'Readiness probe summary: 1 service(s) unhealthy (runtime); probe 1; phase ready',
            'Readiness probe summary: 2 service(s) unhealthy (fleet,runtime); probe 2; phase ready',
        ])
        expect(logs.warn().sort()).toEqual([
            'Readiness probe failed for fleet: HTTP 503',
            'Readiness probe failed for runtime: HTTP 503',
        ])
    })
})

function spyLogger() {
    const log = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
    const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined)
    const debug = vi
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => undefined)
    const lines = (spy: typeof log): string[] =>
        spy.mock.calls.map((call) => String(call[0]))
    return {
        log: () => lines(log),
        warn: () => lines(warn),
        debug: () => lines(debug),
        summaries: () =>
            lines(log).filter((line) =>
                line.startsWith('Readiness probe summary')
            ),
        repeatFailures: () =>
            lines(debug).filter((line) =>
                line.startsWith('Readiness probe still failing')
            ),
    }
}
