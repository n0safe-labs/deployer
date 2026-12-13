import 'reflect-metadata'

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer, type Server } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { join } from 'node:path'

import { NestFactory } from '@nestjs/core'
import type { INestApplication } from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { OpenAPIHandler } from '@orpc/openapi/node'
import { implement } from '@orpc/server'
import { chromium, type Browser, type Page } from '@playwright/test'
import { Context, Deferred, Effect, Fiber } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { assertRequirementsMet } from '@deployer/nest-effect'
import { setupSessionContract } from '@deployer/setup-contracts'
import type { SetupEvent, SetupSnapshot } from '@deployer/setup-contracts'

import { SetupSessionClient } from '../../../apps/cli/src/local/clients/setup-session-client'
import { TunnelSocketService } from '../../../apps/cli/src/tunnel/tunnel-socket.service'
import { TunnelService } from '../../../apps/cli/src/tunnel/tunnel.service'
import { DeploymentMode } from '../../../apps/cli/src/runtime/config/deployment-mode'
import { RelayModule } from '../../../apps/relay/src/app.module'
import { TunnelGateway } from '../../../apps/relay/src/tunnel/gateway/tunnel.gateway'
import { RELAY_VERSION } from '../../../apps/relay/src/config/relay-config'

const UI_DIST = join(import.meta.dirname, '../../../apps/setup/ui/dist')

const snapshot: SetupSnapshot = {
    runId: 'run-e2e',
    revision: 1,
    revisions: {
        latest: 1,
        applied: null,
        editing: 1,
        applying: null,
        stale: null,
        lastFailed: null,
    },
    status: 'draft',
    phase: 'preflight',
    operationId: null,
    progressPercent: 0,
    steps: [],
    issues: [],
    gate: { open: false, openedAt: null },
    node: {
        nodeId: 'node-e2e',
        configuredAt: null,
        setupState: 'not_started',
    },
    versions: {
        deployment: 'e2e',
        cli: 'e2e',
        protocol: 1,
        ui: 'e2e',
    },
    destination: { url: null, kind: null },
    capabilities: { strategies: ['local'] },
    error: null,
}

type FakeEngine = {
    readonly origin: string
    readonly snapshotCalls: () => number
    readonly draftCalls: () => number
    readonly preflightCalls: () => number
    readonly close: () => Promise<void>
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createTcpServer()
        server.on('error', reject)
        server.listen(0, '127.0.0.1', () => {
            const address = server.address()
            const port =
                typeof address === 'object' && address !== null
                    ? address.port
                    : 0
            server.close(() => {
                resolve(port)
            })
        })
    })
}

async function startFakeEngine(): Promise<FakeEngine> {
    let snapshotCalls = 0
    let draftCalls = 0
    let preflightCalls = 0

    const router = implement(setupSessionContract).router({
        session: {
            snapshot: implement(setupSessionContract.session.snapshot).handler(
                () => {
                    snapshotCalls += 1
                    return snapshot
                }
            ),
            draft: implement(setupSessionContract.session.draft).handler(() => {
                draftCalls += 1
                return {
                    revision: 1,
                    configuration: {},
                    secrets: [],
                }
            }),
            preflight: implement(
                setupSessionContract.session.preflight
            ).handler(() => {
                preflightCalls += 1
                return {
                    ready: true,
                    checks: [
                        {
                            id: 'docker',
                            label: 'Docker Engine',
                            status: 'ok' as const,
                            detail: 'e2e',
                        },
                    ],
                }
            }),
            events: implement(setupSessionContract.session.events).handler(
                async function* () {
                    await Promise.resolve()
                    const event: SetupEvent = {
                        type: 'heartbeat',
                        sequence: 1,
                        at: new Date().toISOString(),
                    }
                    yield event
                }
            ),
        },
    } as never)

    const handler = new OpenAPIHandler(router)
    const server: Server = createServer((request, response) => {
        void handler
            .handle(request, response, {
                context: {} as never,
            })
            .then((result) => {
                if (!result.matched) response.writeHead(404).end()
            })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port =
        typeof address === 'object' && address !== null ? address.port : 0
    return {
        origin: `http://127.0.0.1:${String(port)}`,
        snapshotCalls: () => snapshotCalls,
        draftCalls: () => draftCalls,
        preflightCalls: () => preflightCalls,
        close: () =>
            new Promise<void>((resolve) => {
                server.close(() => {
                    resolve()
                })
            }),
    }
}

async function startRelay(port: number, uiOrigin: string) {
    process.env.RELAY_MODE = 'local'
    process.env.RELAY_HOST = '127.0.0.1'
    process.env.RELAY_PORT = String(port)
    process.env.RELAY_PUBLIC_URL = `http://127.0.0.1:${String(port)}`
    process.env.RELAY_ALLOWED_ORIGINS = uiOrigin
    process.env.NODE_ENV = 'test'

    const app = await NestFactory.create<NestExpressApplication>(
        assertRequirementsMet(RelayModule),
        { logger: false }
    )
    app.useBodyParser('json', { limit: '1mb' })
    app.enableCors({ origin: [uiOrigin], credentials: true })
    app.enableShutdownHooks()
    await app.listen(port, '127.0.0.1')
    app.get(TunnelGateway).attach()
    return app
}

function startUi(port: number, relayOrigin: string) {
    return Bun.serve({
        port,
        hostname: '127.0.0.1',
        async fetch(request) {
            const url = new URL(request.url)
            // The hosted host serves the artifact under /s/, so the relative
            // Vite asset URLs resolve to /s/assets/* exactly as they do in
            // production. Strip that prefix before looking up the file.
            const pathname =
                url.pathname === '/s'
                    ? '/'
                    : url.pathname.startsWith('/s/')
                      ? url.pathname.slice(2)
                      : url.pathname
            if (pathname.endsWith('/setup-runtime.json')) {
                return Response.json({
                    mode: 'hosted',
                    uiVersion: 'e2e',
                    protocolVersion: 1,
                    transport: {
                        kind: 'orpc-http',
                        baseUrl: relayOrigin,
                    },
                    authProxy: null,
                    legacyProxy: false,
                })
            }
            const path = pathname === '/' ? '/index.html' : pathname
            const file = Bun.file(join(UI_DIST, path))
            if (await file.exists()) return new Response(file)
            if (
                /\.(?:js|mjs|css|map|woff2?|ttf|png|svg|ico|json)$/.test(path)
            ) {
                return new Response('not found', { status: 404 })
            }
            return new Response(Bun.file(join(UI_DIST, 'index.html')))
        },
    })
}

async function bodyOnFailure(
    page: Page,
    label: string,
    action: () => Promise<void>,
    logs: readonly string[] = []
): Promise<void> {
    try {
        await action()
    } catch (error) {
        const text = await page
            .locator('body')
            .innerText({ timeout: 5_000 })
            .catch(() => '')
        const html = await page.content().catch(() => '')
        writeFileSync(
            join(
                tmpdir(),
                `deployer-e2e-failure-${label.replaceAll(' ', '-')}.txt`
            ),
            `${text}\n--- logs ---\n${logs.join('\n')}\n--- html ---\n${html}`
        )
        throw new Error(
            `${label}\n${text}\n--- logs ---\n${logs.join('\n')}\n${String(error)}`,
            { cause: error }
        )
    }
}

function fakeHost() {
    const fibers = new Set<unknown>()
    return {
        run: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.runPromise(effect as Effect.Effect<A, E>),
        runUnwrapped: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.runPromise(effect as Effect.Effect<A, E>),
        fork: <E, R>(_label: string, effect: Effect.Effect<void, E, R>) => {
            const fiber = Effect.runFork(effect as Effect.Effect<void, E>)
            fibers.add(fiber)
            return async () => {
                await Effect.runPromise(Fiber.interrupt(fiber as never))
            }
        },
        stopAll: async () => {
            for (const fiber of fibers) {
                await Effect.runPromise(Fiber.interrupt(fiber as never))
            }
            fibers.clear()
        },
        context: () => Promise.resolve(Context.empty()),
        contextFor: () => {
            throw new Error('not used in this E2E')
        },
        size: () => fibers.size,
    } as never
}

async function openBrowser(
    browser: Browser,
    uiOrigin: string,
    browserUrl: string,
    expected = /How do you want to start\?/
): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext()
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
    })
    const hash = new URL(browserUrl).hash
    await page.goto(`${uiOrigin}/${hash}`, {
        waitUntil: 'domcontentloaded',
        timeout: 15_000,
    })
    try {
        await page.getByText(expected).first().waitFor({ timeout: 15_000 })
    } catch (error) {
        const text = await page
            .locator('body')
            .innerText({ timeout: 5_000 })
            .catch(() => '')
        throw new Error(
            `The configurator did not reach the wizard.\n${text}\n${errors.join('\n')}\n${String(error)}`,
            { cause: error }
        )
    }
    return {
        page,
        close: async () => {
            await context.close()
        },
    }
}

const browserInstalled = existsSync(chromium.executablePath())

const PRODUCT_ROOT = join(import.meta.dirname, '../../..')

async function waitForHttp(url: string, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url, {
                signal: AbortSignal.timeout(1_000),
            })
            if (response.ok) return
        } catch {
            // not up yet
        }
        await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error(`Timed out waiting for ${url}`)
}

function startRealOrchestrator() {
    const directory = mkdtempSync(join(tmpdir(), 'deployer-real-engine-'))
    const child = Bun.spawn(
        ['bun', '--bun', 'apps/api/tier/orchestrator/src/main.ts'],
        {
            cwd: PRODUCT_ROOT,
            env: {
                ...process.env,
                ORCHESTRATOR_RUNS_PLATFORM: 'false',
                ORCHESTRATOR_MODE: 'compose',
                SETUP_MODE: 'dev',
                DEPLOYER_ENV: 'local',
                NODE_LOCAL_DB_PATH: join(directory, 'local.db'),
                ORCHESTRATOR_STATE_PATH: join(directory, 'state.json'),
                API_PORT: '3100',
            },
            stdout: 'ignore',
            stderr: 'ignore',
        }
    )
    return {
        child,
        stop: async () => {
            child.kill()
            await child.exited
            rmSync(directory, { recursive: true, force: true })
        },
    }
}

function modeFor(relayOrigin: string, engineOrigin: string, uiOrigin: string) {
    return {
        environment: 'local',
        imageSource: 'local-build',
        origin: 'env',
        endpoints: {
            bffUrl: 'http://127.0.0.1:3007',
            orchestratorUrl: engineOrigin,
            setupUiUrl: uiOrigin,
            relayUrl: relayOrigin,
        },
        timeouts: { bffMs: 1000, orchestratorMs: 1000 },
        release: { allowLocalBuild: true, allowTagDeploy: false },
        dataPath: '/tmp',
        apply: () => undefined,
        report: () => ({ environment: 'local' }),
    }
}

describe.skipIf(!browserInstalled)('hosted setup end to end', () => {
    let browser: Browser
    let engine: FakeEngine
    let relayPort: number
    let uiPort: number
    let relayOrigin: string
    let uiOrigin: string
    let relay: INestApplication | null = null
    let ui: ReturnType<typeof Bun.serve> | null = null

    beforeAll(async () => {
        relayPort = await freePort()
        uiPort = await freePort()
        relayOrigin = `http://127.0.0.1:${String(relayPort)}`
        uiOrigin = `http://127.0.0.1:${String(uiPort)}`
        engine = await startFakeEngine()
        relay = await startRelay(relayPort, uiOrigin)
        ui = startUi(uiPort, relayOrigin)
        browser = await chromium.launch({ headless: true })
    })

    afterAll(async () => {
        await browser.close()
        if (ui !== null) await ui.stop(true)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- beforeAll may have failed before assignment.
        if (relay !== null) await relay.close()
        await engine.close()
    })

    it('pairs a real browser through the relay and serves setup over the CLI tunnel', async () => {
        expect(RELAY_VERSION.length).toBeGreaterThan(0)
        const tunnel = new TunnelService.live()
        const socket = new TunnelSocketService.live()
        const setup = new SetupSessionClient.live({ origin: engine.origin })
        const mode = {
            environment: 'local',
            imageSource: 'local-build',
            origin: 'env',
            endpoints: {
                bffUrl: 'http://127.0.0.1:3007',
                orchestratorUrl: engine.origin,
                setupUiUrl: uiOrigin,
                relayUrl: relayOrigin,
            },
            timeouts: { bffMs: 1000, orchestratorMs: 1000 },
            release: {
                allowLocalBuild: true,
                allowTagDeploy: false,
            },
            dataPath: '/tmp',
            apply: () => undefined,
            report: () => ({ environment: 'local' }),
        }

        const session = await Effect.runPromise(
            tunnel
                .open({ mode: 'first-run' })
                .pipe(Effect.provideService(DeploymentMode, mode as never))
        )

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const connection = yield* socket.connect({
                        session,
                        setup,
                        host: fakeHost(),
                    })
                    yield* Deferred.await(connection.ready)
                    const opened = yield* Effect.promise(() =>
                        openBrowser(browser, uiOrigin, session.browserUrl)
                    )
                    const page = opened.page
                    const snapshotsBeforeResume = engine.snapshotCalls()
                    // Reload without the fragment: the same tab must resume
                    // from IndexedDB, not ask for the link secret again.
                    const resumeLogs: string[] = []
                    page.on('console', (message) =>
                        resumeLogs.push(`${message.type()}: ${message.text()}`)
                    )
                    page.on('pageerror', (error) =>
                        resumeLogs.push(`pageerror: ${error.message}`)
                    )
                    yield* Effect.promise(() =>
                        bodyOnFailure(
                            page,
                            'resume without fragment',
                            async () => {
                                await page.goto(
                                    `${uiOrigin}/s/${session.sessionId}`,
                                    { waitUntil: 'domcontentloaded' }
                                )
                                await page
                                    .getByText('How do you want to start?', {
                                        exact: false,
                                    })
                                    .first()
                                    .waitFor({ timeout: 15_000 })
                            },
                            resumeLogs
                        )
                    )
                    expect(engine.snapshotCalls()).toBeGreaterThan(
                        snapshotsBeforeResume
                    )
                    yield* Effect.promise(opened.close)
                    yield* connection.close
                })
            )
        )

        expect(engine.snapshotCalls()).toBeGreaterThanOrEqual(1)
        expect(engine.draftCalls()).toBeGreaterThanOrEqual(1)
        expect(engine.preflightCalls()).toBeGreaterThanOrEqual(1)
    })

    it('pairs a browser that has only the short code', async () => {
        const tunnel = new TunnelService.live()
        const socket = new TunnelSocketService.live()
        const setup = new SetupSessionClient.live({ origin: engine.origin })
        const session = await Effect.runPromise(
            tunnel
                .open({ mode: 'first-run' })
                .pipe(
                    Effect.provideService(
                        DeploymentMode,
                        modeFor(relayOrigin, engine.origin, uiOrigin) as never
                    )
                )
        )

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const connection = yield* socket.connect({
                        session,
                        setup,
                        host: fakeHost(),
                    })
                    yield* Deferred.await(connection.ready)
                    yield* Effect.promise(async () => {
                        const context = await browser.newContext()
                        const page = await context.newPage()
                        const logs: string[] = []
                        page.on('console', (message) =>
                            logs.push(`${message.type()}: ${message.text()}`)
                        )
                        page.on('pageerror', (error) =>
                            logs.push(`pageerror: ${error.message}`)
                        )
                        try {
                            await bodyOnFailure(
                                page,
                                'pairing code screen',
                                async () => {
                                    await page.goto(
                                        `${uiOrigin}/s/${session.sessionId}`,
                                        { waitUntil: 'domcontentloaded' }
                                    )
                                    await page
                                        .getByRole('heading', {
                                            name: /Pair this browser/i,
                                        })
                                        .waitFor({ timeout: 15_000 })
                                },
                                logs
                            )
                            await page
                                .getByPlaceholder('ABCD-EFGH-JKMN')
                                .fill(session.pairingCode)
                            await page
                                .getByRole('button', {
                                    name: 'Pair this browser',
                                })
                                .click()
                            await page
                                .getByText('How do you want to start?', {
                                    exact: false,
                                })
                                .first()
                                .waitFor({ timeout: 15_000 })
                        } finally {
                            await context.close()
                        }
                    })
                    yield* connection.close
                })
            )
        )

        expect(engine.snapshotCalls()).toBeGreaterThanOrEqual(1)
    })

    it('drives the real setup engine through the hosted tunnel', async () => {
        const engineProcess = startRealOrchestrator()
        const host = fakeHost() as { stopAll: () => Promise<void> }
        try {
            await waitForHttp('http://127.0.0.1:3100/setup/session/snapshot')
            const tunnel = new TunnelService.live()
            const socket = new TunnelSocketService.live()
            const realSetup = new SetupSessionClient.live({
                origin: 'http://127.0.0.1:3100',
            })
            const session = await Effect.runPromise(
                tunnel
                    .open({ mode: 'first-run' })
                    .pipe(
                        Effect.provideService(
                            DeploymentMode,
                            modeFor(
                                relayOrigin,
                                'http://127.0.0.1:3100',
                                uiOrigin
                            ) as never
                        )
                    )
            )
            await Effect.runPromise(
                Effect.scoped(
                    Effect.gen(function* () {
                        const connection = yield* socket.connect({
                            session,
                            setup: realSetup,
                            host: host as never,
                        })
                        yield* Deferred.await(connection.ready)
                        const opened = yield* Effect.promise(() =>
                            openBrowser(
                                browser,
                                uiOrigin,
                                session.browserUrl,
                                /How do you want to start\?|This server needs a fix before setup/
                            )
                        )
                        yield* Effect.promise(opened.close)
                        yield* connection.close
                        yield* Effect.promise(host.stopAll)
                    })
                )
            )
        } finally {
            await host.stopAll()
            await engineProcess.stop()
        }
    })
})
