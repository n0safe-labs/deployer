import { createHash } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEV_SETUP_CLAIM_TOKEN, SetupEnvError } from '../env'
import { bootSetup } from './boot'
import { claimTokenFingerprint } from './claim/claim'

const mocks = vi.hoisted(() => {
    class GateTimeoutError extends Error {
        readonly code?: string
        constructor(
            readonly service: string,
            readonly reason: string,
            code?: string
        ) {
            super(`Orchestrator did not release '${service}': ${reason}`)
            this.name = 'GateTimeoutError'
            this.code = code
        }
        get alreadyConfigured(): boolean {
            return this.code === 'already-configured'
        }
    }
    return {
        waitForGate: vi.fn(),
        GateTimeoutError,
        readSetupEnv: vi.fn(),
        getClaimRuntime: vi.fn(),
    }
})

vi.mock('@deployer/orchestrator', () => ({
    GateTimeoutError: mocks.GateTimeoutError,
    waitForGate: mocks.waitForGate,
}))

vi.mock('../env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../env')>()
    return { ...actual, readSetupEnv: mocks.readSetupEnv }
})

vi.mock('./claim/claim-runtime', () => ({
    getClaimRuntime: mocks.getClaimRuntime,
}))

const TOKEN = 'test-claim-token-0123456789'

type MockEnv = {
    ORCHESTRATOR_URL: string
    SETUP_API_URL: string
    SETUP_CLAIM_TOKEN: string | undefined
    SETUP_PORT: number
    NODE_ENV: 'development' | 'production' | 'test'
    DEPLOYER_PREFIX: string | undefined
}

function makeEnv(overrides: Partial<MockEnv> = {}): MockEnv {
    return {
        ORCHESTRATOR_URL: 'http://orch:3100',
        SETUP_API_URL: 'http://api:3000',
        SETUP_CLAIM_TOKEN: undefined,
        SETUP_PORT: 3016,
        NODE_ENV: 'test',
        DEPLOYER_PREFIX: undefined,
        ...overrides,
    }
}

function makeRuntime() {
    return {
        token: TOKEN,
        generated: true,
        expiresAt: 1_800_000_000_000,
        state: { completed: false, exchanged: false },
    }
}

beforeEach(() => {
    mocks.waitForGate.mockReset()
    mocks.readSetupEnv.mockReset()
    mocks.getClaimRuntime.mockReset()
    mocks.readSetupEnv.mockReturnValue(makeEnv())
    mocks.getClaimRuntime.mockReturnValue(makeRuntime())
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('bootSetup logging', () => {
    it('logs invalid environment and rethrows', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        mocks.readSetupEnv.mockImplementation(() => {
            throw new SetupEnvError(['ORCHESTRATOR_URL: is required'])
        })

        await expect(bootSetup()).rejects.toBeInstanceOf(SetupEnvError)
        expect(error).toHaveBeenCalledWith(
            '[setup] Invalid setup environment:\n  - ORCHESTRATOR_URL: is required'
        )
        expect(mocks.waitForGate).not.toHaveBeenCalled()
    })

    it('warns sanitized boot gate failure and rethrows a sanitized error', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const failure = new Error(
            `gate exploded at http://setup/?claim=${TOKEN}`
        )
        mocks.waitForGate.mockRejectedValue(failure)

        let thrown: unknown
        try {
            await bootSetup()
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(Error)
        expect(thrown).not.toBe(failure)
        const safe = thrown as Error & { cause?: unknown }
        expect(safe.name).toBe('Error')
        expect(safe.message).toContain('gate exploded')
        expect(safe.message).not.toContain(TOKEN)
        expect(safe.message).not.toContain('?claim=')
        expect(safe.message).toContain('?[redacted]')
        expect(safe.cause).toBeUndefined()
        expect(info).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
        const line = String(warn.mock.calls[0]?.[0])
        expect(line).toContain('[setup] boot gate failed')
        expect(line).toContain('name=Error')
        expect(line).toContain('gate exploded')
        expect(line).not.toContain(TOKEN)
        expect(line).not.toContain('claim=')
    })

    it('redacts a supplied claim token appearing bare in a gate error', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.readSetupEnv.mockReturnValue(makeEnv({ SETUP_CLAIM_TOKEN: TOKEN }))
        mocks.waitForGate.mockRejectedValue(
            new Error(`upstream rejected token ${TOKEN}`)
        )

        let thrown: unknown
        try {
            await bootSetup()
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(Error)
        expect((thrown as Error).message).not.toContain(TOKEN)
        expect(String(warn.mock.calls[0]?.[0])).not.toContain(TOKEN)
    })

    it('keeps the already-configured exit-0 behavior and log', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const sentinel = new Error('process.exit')
        const exit = vi.spyOn(process, 'exit').mockImplementation((): never => {
            throw sentinel
        })
        mocks.waitForGate.mockRejectedValue(
            new mocks.GateTimeoutError(
                'setup',
                'node already configured',
                'already-configured'
            )
        )

        await expect(bootSetup()).rejects.toBe(sentinel)
        expect(exit).toHaveBeenCalledWith(0)
        expect(info).toHaveBeenCalledWith(
            '[setup] Platform already configured. The wizard is withdrawn; exiting.'
        )
        expect(warn).not.toHaveBeenCalled()
        expect(mocks.getClaimRuntime).not.toHaveBeenCalled()
    })

    it('logs gate release and masked claim URL without the raw token', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.waitForGate.mockResolvedValue({ allowed: true })
        const runtime = makeRuntime()
        mocks.getClaimRuntime.mockReturnValue(runtime)

        await bootSetup()

        expect(warn).toHaveBeenCalledTimes(1)
        const warning = String(warn.mock.calls[0]?.[0])
        expect(warning).toContain('[setup]')
        expect(warning).toContain('SETUP_CLAIM_TOKEN is unset')
        expect(warning).toContain('ephemeral claim token')
        expect(warning).toContain('not redeemable')
        expect(warning).not.toContain(TOKEN)
        expect(warning).not.toContain(TOKEN.slice(0, 8))
        const lines = info.mock.calls.map((call) => String(call[0]))
        const fingerprint = claimTokenFingerprint(TOKEN)
        const fullHash = createHash('sha256').update(TOKEN).digest('hex')
        expect(warning).not.toContain(fingerprint)
        expect(warning).not.toContain(fullHash)
        for (const line of lines) {
            expect(line).not.toContain(TOKEN)
            expect(line).not.toContain(TOKEN.slice(0, 8))
            expect(line).not.toContain(fullHash)
        }
        expect(fingerprint).toMatch(/^[0-9a-f]{8}$/)
        expect(fingerprint).not.toContain(TOKEN)
        expect(fingerprint).not.toContain(TOKEN.slice(0, 8))
        expect(fingerprint).not.toContain(fullHash)
        expect(lines).toContain(
            '[setup] boot gate released; setup app starting.'
        )
        expect(
            lines.some(
                (line) =>
                    line.includes('[setup] Setup app ready on :3016') &&
                    !line.includes(TOKEN)
            )
        ).toBe(true)
        expect(
            lines.some(
                (line) =>
                    line.includes(
                        '🔑 Claim URL: http://setup.deployer.localhost/?claim=<redacted>'
                    ) &&
                    line.includes('generated for this process') &&
                    line.includes(`fingerprint=sha256:${fingerprint}`)
            )
        ).toBe(true)
        expect(lines).toContain(
            `🔑 The claim link is single-use and expires at ${new Date(runtime.expiresAt).toISOString()}`
        )
    })

    it('warns for a generated ephemeral token in production without logging it', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.readSetupEnv.mockReturnValue(makeEnv({ NODE_ENV: 'production' }))
        mocks.waitForGate.mockResolvedValue({ allowed: true })
        const runtime = makeRuntime()
        mocks.getClaimRuntime.mockReturnValue(runtime)

        await bootSetup()

        expect(warn).toHaveBeenCalledTimes(1)
        const warning = String(warn.mock.calls[0]?.[0])
        expect(warning).toContain('SETUP_CLAIM_TOKEN is unset')
        expect(warning).toContain('ephemeral claim token')
        expect(warning).not.toContain(TOKEN)
        const lines = info.mock.calls.map((call) => String(call[0]))
        for (const line of lines) expect(line).not.toContain(TOKEN)
    })

    it('warns once for a supplied claim token in development without logging it', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.readSetupEnv.mockReturnValue(
            makeEnv({ SETUP_CLAIM_TOKEN: TOKEN, NODE_ENV: 'development' })
        )
        mocks.waitForGate.mockResolvedValue({ allowed: true })
        const runtime = { ...makeRuntime(), generated: false }
        mocks.getClaimRuntime.mockReturnValue(runtime)

        await bootSetup()

        expect(warn).toHaveBeenCalledTimes(1)
        const warning = String(warn.mock.calls[0]?.[0])
        expect(warning).toContain('[setup]')
        expect(warning).toContain('dev-only')
        expect(warning).toContain('must not be reused outside dev')
        expect(warning).not.toContain(TOKEN)
        const lines = info.mock.calls.map((call) => String(call[0]))
        for (const line of lines) {
            expect(line).not.toContain(TOKEN)
        }
        expect(
            lines.some((line) =>
                line.includes(
                    '🔑 Claim URL: http://setup.deployer.localhost/?claim=<redacted>'
                )
            )
        ).toBe(true)
        expect(
            lines.some((line) => line.includes('supplied via SETUP_CLAIM_TOKEN'))
        ).toBe(true)
    })

    it('warns specifically for the dev-default placeholder without printing it', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.readSetupEnv.mockReturnValue(
            makeEnv({
                SETUP_CLAIM_TOKEN: DEV_SETUP_CLAIM_TOKEN,
                NODE_ENV: 'development',
            })
        )
        mocks.waitForGate.mockResolvedValue({ allowed: true })
        mocks.getClaimRuntime.mockReturnValue({
            ...makeRuntime(),
            token: DEV_SETUP_CLAIM_TOKEN,
            generated: false,
        })

        await bootSetup()

        expect(warn).toHaveBeenCalledTimes(1)
        const warning = String(warn.mock.calls[0]?.[0])
        expect(warning).toContain('dev-default')
        expect(warning).toContain('dev-only')
        expect(warning).not.toContain(DEV_SETUP_CLAIM_TOKEN)
        const lines = info.mock.calls.map((call) => String(call[0]))
        for (const line of lines) {
            expect(line).not.toContain(DEV_SETUP_CLAIM_TOKEN)
        }
    })

    it('does not emit the dev-only warning for a supplied token in production', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        mocks.readSetupEnv.mockReturnValue(
            makeEnv({ SETUP_CLAIM_TOKEN: TOKEN, NODE_ENV: 'production' })
        )
        mocks.waitForGate.mockResolvedValue({ allowed: true })
        mocks.getClaimRuntime.mockReturnValue({
            ...makeRuntime(),
            generated: false,
        })

        await bootSetup()

        expect(warn).not.toHaveBeenCalled()
        const lines = info.mock.calls.map((call) => String(call[0]))
        for (const line of lines) {
            expect(line).not.toContain(TOKEN)
        }
        expect(
            lines.some((line) => line.includes('supplied via SETUP_CLAIM_TOKEN'))
        ).toBe(true)
    })
})
