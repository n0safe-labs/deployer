import { describe, beforeEach, expect, it, vi } from 'vitest'

import { WizardController } from './wizard.controller'

/**
 * Every handler the controller registers, in order.
 *
 * `procedure(...).handler(fn)` is reachable only through `@orpc/server`'s
 * `implement()`, which is mocked below; recording the callback is how a spec
 * invokes an endpoint without an HTTP server.
 */
const registered: ((args: unknown) => Promise<unknown>)[] = []

const implementChainable = {
    use: vi.fn().mockReturnThis(),
    handler: vi.fn((fn: (args: unknown) => Promise<unknown>) => {
        registered.push(fn)
        return { handler: fn }
    }),
    effect: vi.fn((fn: unknown) => ({ effect: fn })),
}

vi.mock('@orpc/nest', () => ({
    Implement: vi.fn(() => () => undefined),
}))

vi.mock('@orpc/server', async (importOriginal) => ({
    // Spread the REAL module: the controller imports `ORPCError` from here and
    // the assertions below match on its `code`.
    ...(await importOriginal<typeof import('@orpc/server')>()),
    implement: vi.fn(() => implementChainable),
}))

interface Mocks {
    upstream: {
        forward: ReturnType<typeof vi.fn>
        urlFor: ReturnType<typeof vi.fn>
    }
    gate: {
        open: ReturnType<typeof vi.fn>
        dismissPostSetupHint: ReturnType<typeof vi.fn>
    }
    state: { getNodeStatus: ReturnType<typeof vi.fn> }
    phase: { current: ReturnType<typeof vi.fn> }
    initialization: { trigger: ReturnType<typeof vi.fn> }
}

/** The minimum a local trigger must carry to build an install. */
const completeLocalTrigger = {
    strategy: 'local',
    name: 'Admin',
    email: 'admin@example.test',
    password: 'a-strong-password',
    serverUrl: 'http://setup.test',
} as const

const completeRemoteTrigger = {
    strategy: 'remote',
    token: 'fleet-grant',
    serverUrl: 'http://setup.test',
} as const

describe('WizardController — post-setup refusal (SEC-012 / SETUP-036)', () => {
    let mocks: Mocks
    let controller: WizardController

    const lastHandler = () => {
        const handler = registered.at(-1)
        if (handler === undefined) throw new Error('no handler registered')
        return handler
    }

    const upstreamResponse = (status: number, body = '') => ({
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(body),
        json: () => Promise.resolve(JSON.parse(body || '{}') as unknown),
    })

    beforeEach(() => {
        registered.length = 0
        mocks = {
            upstream: {
                forward: vi.fn(),
                urlFor: vi.fn((path: string) => `http://bff:3005${path}`),
            },
            gate: {
                open: vi.fn(() => Promise.resolve()),
                dismissPostSetupHint: vi.fn(() => Promise.resolve()),
            },
            state: { getNodeStatus: vi.fn(() => ({ isConfigured: false })) },
            // Nothing running: the wizard is collecting its answers.
            phase: { current: vi.fn(() => ({ phase: 'collecting' })) },
            initialization: {
                trigger: vi.fn(() => ({ accepted: true, delivered: true })),
            },
        }

        controller = new WizardController(
            mocks.upstream as never,
            {} as never,
            mocks.gate as never,
            mocks.state as never,
            {} as never,
            mocks.phase as never,
            {} as never,
            {} as never,
            // No `AUTH_SECRET` in the spec: claim enforcement is OFF, which is
            // the dev branch; the claim itself is covered in `setup-claim.spec`.
            { get: () => undefined } as never,
            mocks.initialization as never
        )
    })

    it('refuses the trigger once the node is configured, without opening the gate', async () => {
        mocks.state.getNodeStatus.mockReturnValue({ isConfigured: true })

        controller.triggerInitialize()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: { strategy: 'local' },
            })
        ).rejects.toMatchObject({ code: 'CONFLICT' })
        expect(mocks.gate.open).not.toHaveBeenCalled()
        expect(mocks.upstream.forward).not.toHaveBeenCalled()
        expect(mocks.initialization.trigger).not.toHaveBeenCalled()
    })

    it('local install leaves provisioning to the handover: gate opens, no runner, no forward', async () => {
        controller.triggerInitialize()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: completeLocalTrigger,
            })
        ).resolves.toEqual({
            status: 201,
            headers: {},
            body: { accepted: true, delivered: false },
        })
        expect(mocks.gate.open).toHaveBeenCalledOnce()
        expect(mocks.initialization.trigger).not.toHaveBeenCalled()
        expect(mocks.upstream.forward).not.toHaveBeenCalled()
    })

    it('remote join starts the orchestrator runner and still forwards the trigger', async () => {
        mocks.upstream.forward.mockResolvedValue(upstreamResponse(201))

        controller.triggerInitialize()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: completeRemoteTrigger,
            })
        ).resolves.toEqual({
            status: 201,
            headers: {},
            body: { accepted: true, delivered: true },
        })
        expect(mocks.gate.open).toHaveBeenCalledOnce()
        expect(mocks.initialization.trigger).toHaveBeenCalledWith(
            completeRemoteTrigger
        )
        expect(mocks.upstream.forward).toHaveBeenCalledWith(
            '/setup/trigger',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify(completeRemoteTrigger),
            })
        )
    })

    it.each(['clustering', 'launching', 'provisioning', 'handover'])(
        'refuses a second trigger while a run is in the %s phase, without touching the gate',
        async (phase) => {
            mocks.phase.current.mockReturnValue({ phase })

            controller.triggerInitialize()

            await expect(
                lastHandler()({
                    context: { request: {} },
                    input: completeLocalTrigger,
                })
            ).rejects.toMatchObject({
                code: 'CONFLICT',
                message: expect.stringMatching(/already running/i),
            })
            // The first run's choices must survive: nothing is written, nothing
            // is forwarded, and the cluster pipeline is not started again.
            expect(mocks.gate.open).not.toHaveBeenCalled()
            expect(mocks.upstream.forward).not.toHaveBeenCalled()
            expect(mocks.initialization.trigger).not.toHaveBeenCalled()
        }
    )

    it('lets the operator retry a local install after a run failed', async () => {
        mocks.phase.current.mockReturnValue({ phase: 'failed' })

        controller.triggerInitialize()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: completeLocalTrigger,
            })
        ).resolves.toEqual({
            status: 201,
            headers: {},
            body: { accepted: true, delivered: false },
        })
        expect(mocks.gate.open).toHaveBeenCalledOnce()
        expect(mocks.initialization.trigger).not.toHaveBeenCalled()
        expect(mocks.upstream.forward).not.toHaveBeenCalled()
    })

    it('lets the operator retry a remote join after a run failed', async () => {
        mocks.phase.current.mockReturnValue({ phase: 'failed' })
        mocks.upstream.forward.mockResolvedValue(upstreamResponse(201))

        controller.triggerInitialize()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: completeRemoteTrigger,
            })
        ).resolves.toMatchObject({ status: 201, body: { delivered: true } })
        expect(mocks.gate.open).toHaveBeenCalledOnce()
        expect(mocks.initialization.trigger).toHaveBeenCalledWith(
            completeRemoteTrigger
        )
        expect(mocks.upstream.forward).toHaveBeenCalledOnce()
    })

    it('refuses a trigger that cannot produce a working install, before the gate', async () => {
        controller.triggerInitialize()

        // A client that bypasses the input schema must not get as far as writing
        // `node_config` or starting a swarm: the gate has no undo.
        await expect(
            lastHandler()({
                context: { request: {} },
                input: { strategy: 'local', serverUrl: 'http://setup.test' },
            })
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        expect(mocks.gate.open).not.toHaveBeenCalled()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: { ...completeLocalTrigger, serverUrl: undefined },
            })
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        expect(mocks.gate.open).not.toHaveBeenCalled()
        expect(mocks.initialization.trigger).not.toHaveBeenCalled()
    })

    it('does not dial a database probe the API refuses', async () => {
        // The API answers 409 once setup is done; the proxy must surface that as
        // a refusal instead of reporting a reachable database.
        mocks.upstream.forward.mockResolvedValue(
            upstreamResponse(409, 'Setup is already complete on this node')
        )

        controller.probeDatabase()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: {
                    databaseUrl: 'postgresql://u:p@169.254.169.254:5432/db',
                },
            })
        ).rejects.toMatchObject({ code: 'BAD_GATEWAY' })
        expect(mocks.upstream.forward).toHaveBeenCalledWith(
            '/setup/probe/database',
            expect.anything()
        )
    })

    it('dismisses a post-setup hint locally through the gate, not the API', async () => {
        controller.dismissPostSetupHint()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: { hintId: 'scanning' },
            })
        ).resolves.toEqual({
            status: 201,
            headers: {},
            body: { ok: true },
        })
        expect(mocks.gate.dismissPostSetupHint).toHaveBeenCalledWith('scanning')
        expect(mocks.upstream.forward).not.toHaveBeenCalled()
    })

    it('dismisses a post-setup hint even after setup completed', async () => {
        mocks.state.getNodeStatus.mockReturnValue({ isConfigured: true })

        controller.dismissPostSetupHint()

        await expect(
            lastHandler()({
                context: { request: {} },
                input: { hintId: 'domain' },
            })
        ).resolves.toEqual({
            status: 201,
            headers: {},
            body: { ok: true },
        })
        expect(mocks.gate.dismissPostSetupHint).toHaveBeenCalledWith('domain')
        expect(mocks.upstream.forward).not.toHaveBeenCalled()
    })
})
