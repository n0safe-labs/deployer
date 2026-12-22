import { Deferred, Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    DockerImageScannerResult,
    DockerImageSecurityScanEvent,
} from '@deployer/contracts-entities'
import { DockerNotFound, DockerUnavailable } from '@deployer/docker'

import { parseTrivyVulnerabilities } from '../scanner-output/scanner-output'

import {
    buildDiveCommand,
    DockerImageScannerService,
    scannerCacheBind,
    scannerCacheEnvironment,
} from './docker-image-scanner.service'

import type {
    ScannerExecutionConfig,
    ScannerExecutionProgressOptions,
    ScannerExecutionResult,
    ScannerRunResult,
} from './docker-image-scanner.types'

type ScannerKind = 'trivy' | 'grype' | 'dive'

function createCleanupHarness(params: {
    inspectImpl: () => Promise<unknown>
    removeImpl?: () => Promise<unknown>
}) {
    const inspect = vi.fn(params.inspectImpl)
    const remove = vi.fn(
        params.removeImpl ?? (() => Promise.resolve(undefined))
    )

    const removeContainer = vi.fn(() => Promise.resolve(undefined))
    // The engine's containers: the failure of a rejected call travels as the Effect's own error,
    // which the repository reads back (a 404 means the container is gone).
    const engine = {
        containers: {
            // Like the real engine: a 404 is `DockerNotFound`, anything else `DockerUnavailable`.
            inspect: () =>
                Effect.tryPromise({
                    try: () => inspect(),
                    catch: (cause) =>
                        (cause as { statusCode?: number }).statusCode === 404
                            ? new DockerNotFound({ resource: 'container' })
                            : new DockerUnavailable({
                                  reason: 'inspect failed',
                                  cause,
                              }),
                }),
            // The cleanup removes the container through the engine; failures are logged, never thrown.
            remove: () => Effect.promise(() => removeContainer()),
            removeIfExists: () =>
                Effect.tryPromise({
                    try: () => remove(),
                    catch: (cause) =>
                        new DockerUnavailable({
                            reason: 'remove failed',
                            cause,
                        }),
                }),
        },
    }

    const scannerPool = {
        ensureRunning: vi.fn(() => Effect.succeed(true)),
        exec: vi.fn(() =>
            Effect.succeed({ exitCode: 0, output: '', durationMs: 0 })
        ),
        stop: vi.fn(() => Effect.void),
        stopAll: Effect.void,
        cleanStaleImages: Effect.void,
    }

    const repository = new DockerImageScannerService(
        engine as never,
        scannerPool,
        {} as never,
        {} as never
    )

    const delaySpy = vi.fn(() => Promise.resolve(undefined))
    ;(repository as unknown as { delay: (ms: number) => Promise<void> }).delay =
        delaySpy

    const cleanupScannerContainer = (
        repository as unknown as {
            cleanupScannerContainer: (
                containerId: string,
                scanner: ScannerKind
            ) => Promise<void>
        }
    ).cleanupScannerContainer.bind(repository)

    return {
        cleanupScannerContainer,
        inspect,
        remove,
        removeContainer,
        delaySpy,
    }
}

type ExecuteScannerContainer = (
    config: ScannerExecutionConfig,
    progress: ScannerExecutionProgressOptions
) => Promise<ScannerExecutionResult>

function createExecutionHarness(params: {
    lines: Stream.Stream<string, unknown>
    wait?: Effect.Effect<number, unknown>
    readOutput?: string
}) {
    const remove = vi.fn(() => Effect.void)
    const removeIfExists = vi.fn(() => Effect.void)
    const create = vi.fn((_input: unknown) =>
        Effect.succeed({ id: 'scanner-ctr-streaming' })
    )
    const engine = {
        images: { exists: () => Effect.succeed(true) },
        containers: {
            create,
            start: () => Effect.void,
            wait: () => params.wait ?? Effect.succeed(0),
            inspect: () =>
                Effect.fail(new DockerNotFound({ resource: 'container' })),
            remove,
            removeIfExists,
        },
        logs: {
            stream: vi.fn(() => params.lines),
            read: vi.fn(() => Effect.succeed(params.readOutput ?? '')),
        },
    }
    const scannerPool = {
        ensureRunning: vi.fn(() => Effect.succeed(true)),
        exec: vi.fn(() =>
            Effect.succeed({ exitCode: 0, output: '', durationMs: 0 })
        ),
        stop: vi.fn(() => Effect.void),
        stopAll: Effect.void,
        cleanStaleImages: Effect.void,
    }

    const service = new DockerImageScannerService(
        engine as never,
        scannerPool,
        {} as never,
        {} as never
    )
    const execute = (
        service as unknown as {
            executeScannerContainer: ExecuteScannerContainer
        }
    ).executeScannerContainer.bind(service)

    return { engine, execute, remove, removeIfExists, create }
}

/** A pretty-printed Trivy report whose two entries repeat structural lines (`{`, `},`). */
function buildTrivyReport(): string {
    return JSON.stringify(
        {
            Results: [
                {
                    Target: 'img',
                    Vulnerabilities: [
                        {
                            VulnerabilityID: 'CVE-2024-0001',
                            PkgName: 'openssl',
                            InstalledVersion: '1.0.0',
                            Severity: 'HIGH',
                        },
                        {
                            VulnerabilityID: 'CVE-2024-0002',
                            PkgName: 'zlib',
                            InstalledVersion: '2.0.0',
                            Severity: 'CRITICAL',
                        },
                    ],
                },
            ],
        },
        null,
        2
    )
}

describe('DockerImageScannerService scanner log stream', () => {
    it('consumes the follow stream, dedupes only the progress callback and preserves duplicate output', async () => {
        const harness = createExecutionHarness({
            lines: Stream.make('{"Results":[]}', '{"Results":[]}'),
        })
        const onLogLine = vi.fn()

        const result = await harness.execute(
            {
                scanner: 'trivy',
                image: 'aquasec/trivy:test',
                command: ['image', '--format', 'json'],
            },
            { onLogLine }
        )

        expect(result.output).toBe('{"Results":[]}\n{"Results":[]}')
        expect(onLogLine).toHaveBeenCalledTimes(1)
        expect(harness.engine.logs.stream).toHaveBeenCalledWith(
            'scanner-ctr-streaming',
            expect.objectContaining({
                stdout: true,
                stderr: true,
                tail: 10_000,
            })
        )
        expect(harness.remove).toHaveBeenCalledTimes(1)
        expect(harness.removeIfExists).not.toHaveBeenCalled()
    })

    it('parses a pretty-printed report whose structural lines repeat', async () => {
        const report = buildTrivyReport()
        const harness = createExecutionHarness({
            lines: Stream.fromIterable(report.split('\n')),
        })
        const onLogLine = vi.fn()

        const result = await harness.execute(
            {
                scanner: 'trivy',
                image: 'aquasec/trivy:test',
                command: ['image', '--format', 'json'],
            },
            { onLogLine }
        )

        expect(() => JSON.parse(result.output)).not.toThrow()
        expect(parseTrivyVulnerabilities(result.output)).toHaveLength(2)
        expect(harness.engine.logs.read).not.toHaveBeenCalled()
    })

    it('keeps consumed lines and reads once more when the follow stream breaks', async () => {
        const harness = createExecutionHarness({
            lines: Stream.concat(
                Stream.make('{"partial":'),
                Stream.fail(
                    new DockerUnavailable({ reason: 'connection closed' })
                )
            ),
            readOutput: '{"partial":true}',
        })
        const onLogLine = vi.fn()

        const result = await harness.execute(
            {
                scanner: 'grype',
                image: 'anchore/grype:test',
                command: ['--output', 'json'],
            },
            { onLogLine }
        )

        expect(result.output).toBe('{"partial":\n{"partial":true}')
        expect(harness.engine.logs.read).toHaveBeenCalledTimes(1)
        expect(onLogLine).toHaveBeenCalledTimes(2)
    })

    it('ignores empty and whitespace-only lines', async () => {
        const harness = createExecutionHarness({
            lines: Stream.make('{"Results":[]}', '   ', ''),
        })
        const onLogLine = vi.fn()

        const result = await harness.execute(
            {
                scanner: 'trivy',
                image: 'aquasec/trivy:test',
                command: ['image', '--format', 'json'],
            },
            { onLogLine }
        )

        expect(result.output).toBe('{"Results":[]}')
        expect(onLogLine).toHaveBeenCalledTimes(1)
        expect(onLogLine).toHaveBeenCalledWith('{"Results":[]}')
        expect(harness.engine.logs.read).not.toHaveBeenCalled()
    })

    it('merges only the missing suffix when the follow stream stalls after the wait succeeds', async () => {
        const report = buildTrivyReport()
        const reportLines = report.split('\n')
        const streamedLines = reportLines.slice(
            0,
            Math.ceil(reportLines.length / 2)
        )
        const harness = createExecutionHarness({
            lines: Stream.concat(
                Stream.fromIterable(streamedLines),
                Stream.never
            ),
            // The snapshot is the whole document, including the prefix the stream
            // already delivered before it stalled.
            readOutput: report.trim(),
        })
        const onLogLine = vi.fn()

        const result = await harness.execute(
            {
                scanner: 'trivy',
                image: 'aquasec/trivy:test',
                command: ['image', '--format', 'json'],
            },
            { onLogLine }
        )

        expect(harness.engine.logs.read).toHaveBeenCalledTimes(1)
        expect(harness.engine.logs.read).toHaveBeenCalledWith(
            'scanner-ctr-streaming',
            expect.objectContaining({
                stdout: true,
                stderr: true,
                tail: 10_000,
            })
        )
        expect(() => JSON.parse(result.output)).not.toThrow()
        expect(parseTrivyVulnerabilities(result.output)).toHaveLength(2)
        // The document must not be duplicated by the merge.
        expect(result.output.split('"Results"')).toHaveLength(2)
        expect(harness.remove).toHaveBeenCalledTimes(1)
    }, 15_000)

    it('releases the follow stream when the wait fails', async () => {
        let released = false
        const started = Effect.runSync(Deferred.make<undefined>())
        const harness = createExecutionHarness({
            // Emit nothing, but only after the wait has a subscription to interrupt.
            lines: Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(
                Stream.flatMap(() => Stream.never),
                Stream.ensuring(
                    Effect.sync(() => {
                        released = true
                    })
                )
            ),
            wait: Deferred.await(started).pipe(
                Effect.flatMap(() =>
                    Effect.fail(
                        new DockerUnavailable({
                            reason: 'container disappeared',
                        })
                    )
                )
            ),
        })

        await expect(
            harness.execute(
                {
                    scanner: 'dive',
                    image: 'wagoodman/dive:test',
                    command: ['--ci'],
                },
                {}
            )
        ).rejects.toBeInstanceOf(DockerUnavailable)

        expect(released).toBe(true)
        expect(harness.remove).toHaveBeenCalledTimes(1)
    })
})

describe('DockerImageScannerService scan outcome', () => {
    function scannerRun(
        scanner: DockerImageScannerResult['scanner'],
        status: DockerImageScannerResult['status'],
        error: string | null = null
    ): ScannerRunResult {
        return {
            vulnerabilities: [],
            layerEfficiency: null,
            scannerResult: {
                scanner,
                status,
                findingsCount: 0,
                durationMs: 1,
                executedAt: '2026-01-01T00:00:00.000Z',
                error,
            },
        }
    }

    function createProgressHarness(results: {
        trivy: ScannerRunResult
        grype: ScannerRunResult
        dive: ScannerRunResult
    }) {
        const scannerPool = {
            ensureRunning: vi.fn(() => Effect.succeed(true)),
            exec: vi.fn(() =>
                Effect.succeed({ exitCode: 0, output: '', durationMs: 0 })
            ),
            stop: vi.fn(() => Effect.void),
            stopAll: Effect.void,
            cleanStaleImages: Effect.void,
        }
        const service = new DockerImageScannerService(
            {} as never,
            scannerPool,
            {} as never,
            {} as never
        )
        const internals = service as unknown as {
            scanUsingTrivy: () => Promise<ScannerRunResult>
            scanUsingGrype: () => Promise<ScannerRunResult>
            scanUsingDive: () => Promise<ScannerRunResult>
        }
        internals.scanUsingTrivy = () => Promise.resolve(results.trivy)
        internals.scanUsingGrype = () => Promise.resolve(results.grype)
        internals.scanUsingDive = () => Promise.resolve(results.dive)
        return service
    }

    it('emits a failure event when every vulnerability scanner failed', async () => {
        const service = createProgressHarness({
            trivy: scannerRun('trivy', 'failed', 'exit_code_1'),
            grype: scannerRun('grype', 'failed', 'exit_code_1'),
            dive: scannerRun('dive', 'failed', 'exit_code_1'),
        })
        const events: DockerImageSecurityScanEvent[] = []

        const scan = await service.scanImageVulnerabilitiesWithProgress(
            'image-1',
            ['registry/image:latest'],
            { onEvent: (event) => events.push(event) }
        )

        const last = events[events.length - 1]
        expect(last?.type).toBe('error')
        expect(last?.stage).toBe('error')
        expect(events.some((event) => event.type === 'complete')).toBe(false)
        expect(scan.scanSummary.scanners).toHaveLength(3)
    })

    it('completes when one vulnerability scanner succeeded', async () => {
        const service = createProgressHarness({
            trivy: scannerRun('trivy', 'failed', 'exit_code_1'),
            grype: scannerRun('grype', 'completed'),
            dive: scannerRun('dive', 'completed'),
        })
        const events: DockerImageSecurityScanEvent[] = []

        await service.scanImageVulnerabilitiesWithProgress(
            'image-1',
            ['registry/image:latest'],
            { onEvent: (event) => events.push(event) }
        )

        const last = events[events.length - 1]
        expect(last?.type).toBe('complete')
        expect(last?.stage).toBe('completed')
        expect(events.some((event) => event.type === 'error')).toBe(false)
    })

    it('reports an error event without targets and marks every scanner skipped', async () => {
        const service = createProgressHarness({
            trivy: scannerRun('trivy', 'failed', 'exit_code_1'),
            grype: scannerRun('grype', 'failed', 'exit_code_1'),
            dive: scannerRun('dive', 'failed', 'exit_code_1'),
        })
        const events: DockerImageSecurityScanEvent[] = []

        const scan = await service.scanImageVulnerabilitiesWithProgress(
            'image-1',
            [],
            { onEvent: (event) => events.push(event) }
        )

        expect(events[events.length - 1]?.type).toBe('error')
        expect(events.some((event) => event.type === 'complete')).toBe(false)
        expect(
            scan.scanSummary.scanners.map((result) => result.status)
        ).toEqual(['skipped', 'skipped', 'skipped'])
    })

    it('classifies a Docker unavailable failure as unavailable with the dependency named', async () => {
        const service = new DockerImageScannerService(
            {} as never,
            {} as never,
            {} as never,
            {} as never
        )
        const internals = service as unknown as {
            executeScannerViaSharedContainer: () => Promise<never>
            scanUsingTrivy: (
                targets: string[]
            ) => Promise<{ scannerResult: DockerImageScannerResult }>
            scanUsingGrype: (
                targets: string[]
            ) => Promise<{ scannerResult: DockerImageScannerResult }>
            scanUsingDive: (
                targets: string[]
            ) => Promise<{ scannerResult: DockerImageScannerResult }>
        }
        internals.executeScannerViaSharedContainer = () =>
            Promise.reject(new DockerUnavailable({ reason: 'socket refused' }))

        for (const method of [
            internals.scanUsingTrivy.bind(service),
            internals.scanUsingGrype.bind(service),
            internals.scanUsingDive.bind(service),
        ]) {
            const result = await method(['registry/image:latest'])
            expect(result.scannerResult.status).toBe('unavailable')
            expect(result.scannerResult.error).toContain('Docker unavailable:')
            expect(result.scannerResult.error).toContain('socket refused')
        }
    })

    it('classifies a missing scanner image as unavailable with the image named', async () => {
        const service = new DockerImageScannerService(
            {} as never,
            {} as never,
            {} as never,
            {} as never
        )
        const internals = service as unknown as {
            executeScannerViaSharedContainer: () => Promise<never>
            scanUsingTrivy: (
                targets: string[]
            ) => Promise<{ scannerResult: DockerImageScannerResult }>
        }
        internals.executeScannerViaSharedContainer = () =>
            Promise.reject(
                new DockerNotFound({
                    resource: 'scanner image aquasec/trivy:0.69.3',
                })
            )

        const result = await internals.scanUsingTrivy(['registry/image:latest'])

        expect(result.scannerResult.status).toBe('unavailable')
        expect(result.scannerResult.error).toContain(
            'scanner image unavailable:'
        )
    })

    it('keeps a generic scanner failure as failed, not unavailable', async () => {
        const service = new DockerImageScannerService(
            {} as never,
            {} as never,
            {} as never,
            {} as never
        )
        const internals = service as unknown as {
            executeScannerViaSharedContainer: () => Promise<never>
            scanUsingTrivy: (
                targets: string[]
            ) => Promise<{ scannerResult: DockerImageScannerResult }>
        }
        internals.executeScannerViaSharedContainer = () =>
            Promise.reject(new Error('unexpected scanner output'))

        const result = await internals.scanUsingTrivy(['registry/image:latest'])

        expect(result.scannerResult.status).toBe('failed')
        expect(result.scannerResult.error).toBe('unexpected scanner output')
    })
})

describe('DockerImageScannerService scanner cache configuration', () => {
    it('defaults the cache directories and the shared volume', () => {
        expect(scannerCacheEnvironment({})).toEqual([
            'TRIVY_CACHE_DIR=/root/.cache/trivy',
            'GRYPE_DB_CACHE_DIR=/root/.cache/grype',
        ])
        expect(scannerCacheBind({})).toBe('deployer-scanner-cache:/root/.cache')
    })

    it('honours the environment overrides and ignores blank values', () => {
        expect(
            scannerCacheEnvironment({
                TRIVY_CACHE_DIR: '/cache/trivy',
                GRYPE_DB_CACHE_DIR: '  ',
            })
        ).toEqual([
            'TRIVY_CACHE_DIR=/cache/trivy',
            'GRYPE_DB_CACHE_DIR=/root/.cache/grype',
        ])
        expect(scannerCacheBind({ SCANNER_CACHE_VOLUME: 'scan-cache' })).toBe(
            'scan-cache:/root/.cache'
        )
    })

    it('mounts the cache volume and points the spawned scanner at it', async () => {
        const harness = createExecutionHarness({ lines: Stream.make('') })

        await harness.execute(
            {
                scanner: 'trivy',
                image: 'aquasec/trivy:test',
                command: ['image', '--format', 'json'],
            },
            {}
        )

        const created = harness.create.mock.calls[0]?.[0] as {
            Env?: string[]
            HostConfig?: { Binds?: string[] }
        }
        expect(created.Env).toEqual(
            expect.arrayContaining([
                expect.stringMatching(/^TRIVY_CACHE_DIR=\/.+/),
                expect.stringMatching(/^GRYPE_DB_CACHE_DIR=\/.+/),
            ])
        )
        expect(created.HostConfig?.Binds).toEqual(
            expect.arrayContaining([expect.stringMatching(/:\/root\/\.cache$/)])
        )
    })
})

describe('buildDiveCommand', () => {
    it('disables the wasted-space gate so Dive reports instead of failing', () => {
        expect(buildDiveCommand('registry/image:latest')).toEqual([
            '--ci',
            '--lowestEfficiency',
            '0',
            '--highestUserWastedPercent',
            '1',
            'registry/image:latest',
        ])
    })
})

describe('DockerImageScannerService scanner container cleanup', () => {
    it('returns when container is already gone after standard remove', async () => {
        const harness = createCleanupHarness({
            inspectImpl: () => {
                throw Object.assign(new Error('No such container'), {
                    statusCode: 404,
                })
            },
        })

        await harness.cleanupScannerContainer('scanner-ctr-1', 'trivy')

        expect(harness.removeContainer).toHaveBeenCalledTimes(1)
        expect(harness.remove).not.toHaveBeenCalled()
        expect(harness.delaySpy).not.toHaveBeenCalled()
    })

    it('force-removes when inspect shows container still exists', async () => {
        const harness = createCleanupHarness({
            inspectImpl: vi
                .fn<() => Promise<unknown>>()
                .mockResolvedValueOnce({ State: { Status: 'exited' } })
                .mockRejectedValueOnce({
                    statusCode: 404,
                    message: 'No such container',
                }),
        })

        await harness.cleanupScannerContainer('scanner-ctr-2', 'grype')

        expect(harness.removeContainer).toHaveBeenCalledTimes(1)
        expect(harness.remove).toHaveBeenCalledTimes(1)
        expect(harness.inspect).toHaveBeenCalledTimes(2)
        expect(harness.delaySpy).not.toHaveBeenCalled()
    })

    it('retries cleanup up to three attempts when container keeps reappearing', async () => {
        const harness = createCleanupHarness({
            inspectImpl: () =>
                Promise.resolve({ State: { Status: 'running' } }),
        })

        await harness.cleanupScannerContainer('scanner-ctr-3', 'dive')

        expect(harness.removeContainer).toHaveBeenCalledTimes(3)
        expect(harness.remove).toHaveBeenCalledTimes(3)
        expect(harness.delaySpy).toHaveBeenCalledTimes(2)
    })
})
