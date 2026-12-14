import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerInvalid } from '../errors/errors'

import {
    makeScannerPool,
    scannerBuildContextCandidates,
    type ScannerConfig,
} from './scanner-pool'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const config: ScannerConfig = {
    image: 'scanner:1',
    buildContext: undefined,
    idleTimeoutMs: 60_000,
    autoScanDisabled: false,
}

function pool(
    overrides: {
        config?: Partial<ScannerConfig>
        running?: boolean
        imageExists?: boolean
        buildFails?: boolean
    } = {}
) {
    const create = vi.fn(() => Effect.succeed({ id: 'container-1' }))
    const start = vi.fn(() => Effect.void)
    const stop = vi.fn(() => Effect.void)
    const capture = vi.fn(() => Effect.succeed({ exitCode: 0, output: 'ok' }))
    const inspect = vi.fn((id: string) =>
        overrides.running === true
            ? Effect.succeed({
                  Id: 'existing-1',
                  State: { Running: true },
              } as never)
            : id === 'container-1'
              ? Effect.succeed({ Id: id, State: { Running: true } } as never)
              : Effect.fail(new DockerInvalid({ reason: 'no such container' }))
    )
    const docker = {
        containers: {
            create,
            start,
            stop,
            inspect,
            remove: vi.fn(() => Effect.void),
        },
        images: { exists: () => Effect.succeed(overrides.imageExists ?? true) },
        exec: { capture },
        build: {
            image: vi.fn(() =>
                overrides.buildFails === true
                    ? Effect.fail(
                          new DockerInvalid({
                              reason: 'the scanner-runner build failed',
                          })
                      )
                    : Effect.void
            ),
        },
    }
    return {
        create,
        start,
        stop,
        capture,
        pool: makeScannerPool({
            docker: docker as never,
            config: { ...config, ...overrides.config },
            access: { socketBind: '/var/run/docker.sock:/var/run/docker.sock' },
        }),
    }
}

describe('scannerBuildContextCandidates', () => {
    it('prefers the environment override, then the configured context, then the repo layout', () => {
        const candidates = scannerBuildContextCandidates(
            { ...config, buildContext: '/configured/scanner-runner' },
            '/repo/apps/api',
            { SCANNER_RUNNER_BUILD_CONTEXT: '/override/scanner-runner' }
        )

        expect(candidates[0]).toBe('/override/scanner-runner')
        expect(candidates[1]).toBe('/configured/scanner-runner')
        expect(candidates[2]).toBe('/repo/apps/api/infra/docker/scanner-runner')
        expect(candidates[3]).toBe('/repo/apps/api/docker/scanner-runner')
    })

    it('probes the repo layout at every ancestor before the monorepo layout', () => {
        const candidates = scannerBuildContextCandidates(
            config,
            '/repo/apps/api',
            {}
        )

        expect(candidates).toContain('/repo/infra/docker/scanner-runner')
        expect(candidates).toContain('/repo/docker/scanner-runner')
        expect(candidates).toContain(
            '/repo/products/internal/deployer/infra/docker/scanner-runner'
        )
        // The nearest directory wins; the monorepo layout is the last resort.
        const apiRepoIndex = candidates.indexOf(
            '/repo/apps/api/infra/docker/scanner-runner'
        )
        const repoIndex = candidates.indexOf(
            '/repo/infra/docker/scanner-runner'
        )
        const monorepoIndex = candidates.indexOf(
            '/repo/products/internal/deployer/infra/docker/scanner-runner'
        )
        expect(apiRepoIndex).toBeGreaterThanOrEqual(0)
        expect(repoIndex).toBeGreaterThanOrEqual(0)
        expect(apiRepoIndex).toBeLessThan(repoIndex)
        expect(repoIndex).toBeLessThan(monorepoIndex)
    })

    it('deduplicates candidates and ignores blank environment overrides', () => {
        const candidates = scannerBuildContextCandidates(
            { ...config, buildContext: '/repo/infra/docker/scanner-runner' },
            '/repo',
            { SCANNER_RUNNER_BUILD_CONTEXT: '   ' }
        )

        expect(
            candidates.filter(
                (value) => value === '/repo/infra/docker/scanner-runner'
            )
        ).toHaveLength(1)
    })
})

describe('ScannerPool', () => {
    it('starts nothing when auto-scan is disabled', async () => {
        const { pool: p, create } = pool({ config: { autoScanDisabled: true } })

        expect(await run(p.ensureRunning('trivy'))).toBe(false)
        expect(create).not.toHaveBeenCalled()
    })

    it('creates the scanner container with the engine socket bound, then reports it running', async () => {
        const { pool: p, create, start } = pool()

        expect(await run(p.ensureRunning('trivy'))).toBe(true)

        expect(create).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'deployer-scanner-trivy',
                Env: ['DOCKER_HOST=unix:///var/run/docker.sock'],
                HostConfig: {
                    AutoRemove: true,
                    Binds: ['/var/run/docker.sock:/var/run/docker.sock'],
                },
            })
        )
        expect(start).toHaveBeenCalledWith('container-1')
        await run(p.stopAll)
    })

    it('polls until the shared container answers', async () => {
        const { pool: p, capture } = pool()
        let probes = 0
        capture.mockImplementation(() =>
            Effect.suspend(() => {
                probes += 1
                // The first probe fails, the second answers: the repeat must
                // re-run the engine call, not the constant it built once.
                return Effect.succeed({
                    exitCode: probes === 1 ? 1 : 0,
                    output: '',
                })
            })
        )

        await expect(run(p.ensureRunning('trivy'))).resolves.toBe(true)
        expect(probes).toBeGreaterThanOrEqual(2)
    })

    it('adopts a container that is already running instead of creating one', async () => {
        const { pool: p, create } = pool({ running: true })

        expect(await run(p.ensureRunning('grype'))).toBe(true)

        expect(create).not.toHaveBeenCalled()
        await run(p.stopAll)
    })

    it('reports false when the runner image is missing and cannot be built', async () => {
        const { pool: p, create } = pool({
            imageExists: false,
            buildFails: true,
        })

        expect(await run(p.ensureRunning('dive'))).toBe(false)
        expect(create).not.toHaveBeenCalled()
    })

    it('refuses to exec in a scanner that was never started', async () => {
        const { pool: p } = pool()

        await expect(
            run(p.exec('trivy', ['trivy', '--version']))
        ).rejects.toBeInstanceOf(DockerInvalid)
    })

    it('returns a non-zero exit as data', async () => {
        const { pool: p, capture } = pool()
        await run(p.ensureRunning('trivy'))
        capture.mockReturnValue(
            Effect.succeed({ exitCode: 1, output: '3 vulnerabilities' })
        )

        const result = await run(p.exec('trivy', ['trivy', 'image', 'x']))

        expect(result).toEqual(
            expect.objectContaining({
                exitCode: 1,
                output: '3 vulnerabilities',
            })
        )
        await run(p.stopAll)
    })

    it('stops the container and forgets it', async () => {
        const { pool: p, stop } = pool()
        await run(p.ensureRunning('trivy'))

        await run(p.stop('trivy'))

        expect(stop).toHaveBeenCalledWith('container-1')
        await expect(run(p.exec('trivy', ['x']))).rejects.toBeInstanceOf(
            DockerInvalid
        )
    })

    it('shares one start between concurrent callers', async () => {
        const { pool: p, create } = pool()

        const results = await run(
            Effect.all(
                [
                    p.ensureRunning('trivy'),
                    p.ensureRunning('trivy'),
                    p.ensureRunning('trivy'),
                ],
                { concurrency: 'unbounded' }
            )
        )

        expect(results).toEqual([true, true, true])
        expect(create).toHaveBeenCalledTimes(1)
        await run(p.stopAll)
    })
})
