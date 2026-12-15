import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { UnixAuthError } from './auth/auth.errors'
import { TestUnixTransport } from './testing/test-socket'
import { UnixTransportError } from './unix-transport.errors'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type { SocketFilesShape } from './lifecycle/socket-files'
import type { SocketProbeShape } from './lifecycle/socket-probe'
import type {
    TestUnixAuthProvider,
    TestUnixTransportOptions,
} from './testing/test-socket'
import type { Clock } from 'effect'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'test',
    node: 'node_a',
    scopes: ['runtime:read'],
    expiresAt: Date.now() + 60_000,
}

const auth: TestUnixAuthProvider = {
    verify: () => Promise.resolve(PRINCIPAL),
}

const rejectingAuth: TestUnixAuthProvider = {
    verify: () =>
        Promise.reject(
            new UnixAuthError({
                status: 403,
                code: 'SCOPE_MISSING',
                message: 'missing scope',
            })
        ),
}

/** A probe that always clears: the socket path is free to bind. */
const okProbe: SocketProbeShape = {
    clearStale: () => Effect.void,
}

/**
 * Socket files that only record: each step pushes its name (and `writeReady`
 * captures its instant) and succeeds, except `applyPermissions` when asked
 * to fail. Nothing is created, chmodded or unlinked, so the real socket the
 * transport listens on is left for the harness stop to remove.
 */
function recordingFiles(failApplyPermissions = false): {
    readonly calls: string[]
    readonly readyStartedAts: Date[]
    readonly files: SocketFilesShape
} {
    const calls: string[] = []
    const readyStartedAts: Date[] = []
    const files: SocketFilesShape = {
        ensureDirectory: () => {
            calls.push('ensureDirectory')
            return Effect.void
        },
        applyPermissions: () => {
            calls.push('applyPermissions')
            return failApplyPermissions
                ? Effect.fail(new UnixTransportError({ reason: 'chmod boom' }))
                : Effect.void
        },
        writeReady: (_path, startedAt) => {
            calls.push('writeReady')
            readyStartedAts.push(startedAt)
            return Effect.void
        },
        removeSocket: () => {
            calls.push('removeSocket')
            return Effect.void
        },
        removeReady: () => {
            calls.push('removeReady')
            return Effect.void
        },
    }
    return { calls, readyStartedAts, files }
}

/** A directory and path the bind-failure tests own and clean up themselves. */
function prepare(): { directory: string; socketPath: string } {
    const directory = mkdtempSync(join(tmpdir(), 'effect-unix-'))
    return { directory, socketPath: join(directory, 'transport.sock') }
}

const running: TestUnixTransport[] = []

/** Starts a harness and registers it for the after-each cleanup. */
async function start(
    overrides: Partial<TestUnixTransportOptions> = {}
): Promise<TestUnixTransport> {
    const transport = await TestUnixTransport.start({
        router: {},
        auth,
        ...overrides,
    })
    running.push(transport)
    return transport
}

afterEach(async () => {
    const transports = running.splice(0)
    for (const transport of transports) {
        await transport.stop()
    }
})

describe('unix transport with fake probe and files', () => {
    it('binds over a real socket with a fake probe and recording files, in order, without writing the ready file', async () => {
        const files = recordingFiles()
        const transport = await start({ probe: okProbe, files: files.files })

        expect(files.calls).toEqual([
            'ensureDirectory',
            'applyPermissions',
            'writeReady',
        ])
        expect(files.readyStartedAts).toHaveLength(1)
        expect(existsSync(transport.readyFilePath)).toBe(false)

        const health = await transport.fetch('/health')
        expect(health.status).toBe(200)
    })

    it('rejects bind when the probe fails and never listens', async () => {
        const { directory, socketPath } = prepare()
        const files = recordingFiles()
        const probe: SocketProbeShape = {
            clearStale: () =>
                Effect.fail(
                    new UnixTransportError({
                        reason: `live process is listening on ${socketPath}`,
                    })
                ),
        }

        try {
            await expect(
                TestUnixTransport.start({
                    router: {},
                    auth,
                    socketPath,
                    probe,
                    files: files.files,
                })
            ).rejects.toThrow(/live process is listening/)

            expect(existsSync(socketPath)).toBe(false)
            expect(files.calls).not.toContain('applyPermissions')
            expect(files.calls).not.toContain('writeReady')
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('binds, fails on applyPermissions, and cleans up the bound socket', async () => {
        const { directory, socketPath } = prepare()
        const files = recordingFiles(true)

        try {
            await expect(
                TestUnixTransport.start({
                    router: {},
                    auth,
                    socketPath,
                    probe: okProbe,
                    files: files.files,
                })
            ).rejects.toThrow(/chmod boom/)

            expect(files.calls).toContain('removeSocket')
            expect(files.calls).toContain('removeReady')
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('maps a fake auth rejection to 403 PERMISSION_DENIED with reason over a real socket', async () => {
        const transport = await start({ auth: rejectingAuth })

        const response = await transport.fetch('/api/anything', {
            headers: { authorization: 'Bearer some-token' },
        })

        expect(response.status).toBe(403)
        expect(response.json()).toMatchObject({
            code: 'PERMISSION_DENIED',
            reason: 'SCOPE_MISSING',
            message: 'missing scope',
        })
    })

    it('ready file startedAt equals the fixed test clock instant', async () => {
        // The hand-rolled shape Effect's Clock docs give for a test clock:
        // every accessor fixed at one instant, sleep a no-op. Deterministic
        // without a scope to leak, unlike a managed TestClock.
        const fixedMillis = 1_700_000_000_000
        const fixedNanos = BigInt(fixedMillis) * 1_000_000n
        const fixedClock: Clock.Clock = {
            currentTimeMillisUnsafe: () => fixedMillis,
            currentTimeMillis: Effect.succeed(fixedMillis),
            monotonicTimeNanosUnsafe: () => fixedNanos,
            monotonicTimeNanos: Effect.succeed(fixedNanos),
            currentTimeNanosUnsafe: () => fixedNanos,
            currentTimeNanos: Effect.succeed(fixedNanos),
            sleep: () => Effect.void,
        }
        const transport = await start({ clock: fixedClock })

        const ready = JSON.parse(
            readFileSync(transport.readyFilePath, 'utf8')
        ) as { startedAt: string }
        expect(ready.startedAt).toBe('2023-11-14T22:13:20.000Z')
    })
})
