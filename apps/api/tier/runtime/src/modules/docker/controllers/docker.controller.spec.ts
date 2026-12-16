import '@orpc/effect/extensions/effect'

import { Context, Effect, Stream } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { DockerContainersOrchestratorService } from '../domains/containers/orchestration/docker-containers-orchestrator.service'
import { DockerImageSecurityScanService } from '../domains/images/security/docker-image-security-scan.service'

import { DockerController } from './docker.controller'

/**
 * `requireAuth` is stubbed — a real session lookup needs the whole auth stack (better-auth, the
 * database, a request) — while `requirePlatformRole` is the REAL middleware, so the refusal this
 * spec asserts is the one production runs. The stub stays a spy so a test can prove the
 * authenticated gate is still first on the chain.
 */
const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const SCAN_EVENT = {
    imageId: 'sha256:abc',
    timestamp: '2026-10-01T10:00:00.000Z',
    type: 'status' as const,
    stage: 'scanning' as const,
    scanner: null,
    message: 'Scanning image',
    progress: 10,
    logLine: null,
    payload: {
        stage: 'scanning' as const,
        progress: 10,
        message: 'Scanning image',
    },
}

/** The scan stream is the one mutation that reaches an injected collaborator, so it proves the pass. */
let scanStarted: () => void = () => undefined
const scanStreamStarted = new Promise<void>((resolve) => {
    scanStarted = resolve
})
const streamScan = vi.fn(
    (
        _imageId: string,
        options: { onEvent?: (event: unknown) => void } = {}
    ) => {
        scanStarted()
        options.onEvent?.(SCAN_EVENT)
        return Promise.resolve({ vulnerabilities: [], scanSummary: null })
    }
)

const listScanHistory = vi.fn(() =>
    Promise.resolve({ items: [], nextCursor: null })
)

const scanHost: EffectHostShape = {
    run: () => Promise.reject(new Error('not used')),
    runUnwrapped: () => Promise.reject(new Error('not used')),
    // The job is a real fiber on the app runtime in production; here it runs on the
    // test runtime so the scan actually reaches its repository fake.
    fork: (_label, effect) => {
        void Effect.runPromise(effect as Effect.Effect<void>)
        return () => Promise.resolve()
    },
    context: () => Promise.resolve(Context.empty() as Context.Context<unknown>),
    contextFor: () => Context.empty() as Context.Context<unknown>,
    size: () => 0,
}

const scanService = new DockerImageSecurityScanService.live(
    {
        getPersistedImageSecurityScan: vi.fn(() => Promise.resolve(null)),
        listImageSecurityScanHistory: listScanHistory,
        streamImageSecurityScan: streamScan,
    },
    { relayRuntimeEvent: vi.fn() },
    scanHost
)

const controller = new DockerController()

/**
 * Only the fields the auth middlewares read, plus the Effect context the converted
 * handlers yield from. A stream handler resolves its orchestrator through
 * `DockerContainersOrchestratorService`, so that service has to be present — the same
 * way the module provides it in production. `AccessPolicy` runs in `off` mode, which is
 * what production does until an area flips (`AUTHZ_MODE`).
 */
const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const call = <T>(implementation: unknown, input: unknown, role: string) =>
    callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'u1', role },
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('u1', role, 's1')),
                Context.add(DockerImageSecurityScanService, scanService),
                Context.add(DockerContainersOrchestratorService, {
                    // The contract's output is an ASYNC ITERABLE, and an empty one has no
                    // items for the schema to inspect, so it cannot tell a stream from `{}`.
                    // One well-formed entry is what proves the boundary converted the Stream
                    // and the answer validated.
                    streamContainerLogs: vi.fn(() =>
                        Stream.make({
                            id: 'l1',
                            timestamp: '2026-10-01T10:00:00.000Z',
                            stream: 'stdout' as const,
                            level: 'info' as const,
                            message: 'started',
                        })
                    ),
                    streamContainerProcesses: vi.fn(() =>
                        Stream.make({
                            generatedAt: '2026-10-01T10:00:00.000Z',
                            data: [],
                        })
                    ),
                    streamContainerProcessLogs: vi.fn(() =>
                        Stream.make({
                            id: 'l1',
                            timestamp: '2026-10-01T10:00:00.000Z',
                            stream: 'stdout' as const,
                            level: 'info' as const,
                            message: 'started',
                        })
                    ),
                    streamContainerTerminalSession: vi.fn(() =>
                        Stream.make({
                            sessionId: 's1',
                            timestamp: new Date(),
                            type: 'output' as const,
                            data: 'ok',
                        })
                    ),
                } as never)
            )
        ),
    })

const CONTAINER_ACTION = { containerId: 'c1', action: 'restart' }

describe('DockerController authorization', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it("refuses a viewer's container action with FORBIDDEN", async () => {
        await expect(
            call(controller.runContainerAction(), CONTAINER_ACTION, 'viewer')
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining(
                'superAdmin, admin, operator'
            ) as string,
        })
    })

    /** Every exec/file mutation: a viewer keeps the reads, never the controls (`SEC-003`). */
    const MUTATIONS: [string, () => unknown, unknown][] = [
        [
            'container action',
            () => controller.runContainerAction(),
            CONTAINER_ACTION,
        ],
        [
            'file write',
            () => controller.writeContainerFile(),
            { containerId: 'c1', path: '/etc/hosts', content: 'x' },
        ],
        [
            'file delete',
            () => controller.deleteContainerPath(),
            { containerId: 'c1', path: '/tmp/x' },
        ],
        [
            'file rename',
            () => controller.renameContainerPath(),
            { containerId: 'c1', path: '/tmp/x', nextPath: '/tmp/y' },
        ],
        [
            'directory create',
            () => controller.createContainerDirectory(),
            { containerId: 'c1', path: '/tmp/x' },
        ],
        [
            'terminal open',
            () => controller.openContainerTerminalSession(),
            {
                containerId: 'c1',
                shell: 'bash',
                user: 'root',
                workingDir: '/',
            },
        ],
        [
            'terminal input',
            () => controller.sendContainerTerminalInput(),
            { sessionId: 's1', input: 'id\n' },
        ],
        [
            'terminal close',
            () => controller.closeContainerTerminalSession(),
            { sessionId: 's1' },
        ],
        [
            'process signal',
            () => controller.signalContainerProcess(),
            { containerId: 'c1', pid: 42, signal: 'SIGTERM' },
        ],
        [
            'terminal resize',
            () => controller.resizeContainerTerminalSession(),
            { sessionId: 's1', cols: 120, rows: 30 },
        ],
    ]

    it.each(MUTATIONS)(
        "refuses a viewer's %s with FORBIDDEN",
        async (_name, implementation, input) => {
            await expect(
                call(implementation(), input, 'viewer')
            ).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
    )

    it('lets an operator past the gate to the scan job', async () => {
        const result = await call(
            controller.streamImageSecurityScan(),
            { query: { imageId: 'sha256:abc', forceScan: true } },
            'operator'
        )

        expect(result).toBeDefined()
        await scanStreamStarted
        expect(streamScan.mock.calls[0]?.[0]).toBe('sha256:abc')
    })

    it('reads the stored scan history without starting a scan', async () => {
        await expect(
            call(
                controller.listImageSecurityScanHistory(),
                { query: { imageId: 'sha256:abc' } },
                'viewer'
            )
        ).resolves.toEqual({ items: [], nextCursor: null })

        expect(listScanHistory).toHaveBeenCalledWith({
            imageId: 'sha256:abc',
            limit: 25,
        })
        expect(streamScan).not.toHaveBeenCalled()
    })

    it('keeps every mutating procedure behind requireAuth', () => {
        controller.runContainerAction()
        controller.deleteContainerPath()
        controller.closeContainerTerminalSession()

        expect(auth.requireAuth).toHaveBeenCalledTimes(3)
    })

    it('leaves the reads authenticated and declared', async () => {
        auth.requireAuth.mockClear()

        // A viewer REACHES this read: the boundary hands the transport an async iterator,
        // so the assertion is that the call resolves rather than being refused.
        await expect(
            call(
                controller.streamContainerLogs(),
                { query: { containerId: 'c1' } },
                'viewer'
            )
        ).resolves.toBeDefined()

        expect(auth.requireAuth).toHaveBeenCalledTimes(1)
    })
})
