import { Deferred, Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerNotFound, DockerUnavailable } from '@deployer/docker'

import { DockerImageScannerService } from './docker-image-scanner.service'
import { parseTrivyVulnerabilities } from './scanner-output'

import type {
    ScannerExecutionConfig,
    ScannerExecutionProgressOptions,
    ScannerExecutionResult,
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
    const engine = {
        images: { exists: () => Effect.succeed(true) },
        containers: {
            create: () => Effect.succeed({ id: 'scanner-ctr-streaming' }),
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

    return { engine, execute, remove, removeIfExists }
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
