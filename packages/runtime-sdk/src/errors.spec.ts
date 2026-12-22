import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MalformedResponseError, ORPCError } from '@orpc/client'
import { afterAll, describe, expect, it } from 'vitest'

import { redactSecret, redactValue } from '@deployer/orpc-utils/client/redact'

import {
    PlatformAbsentError,
    RUNTIME_ERROR_BRAND,
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
    isRuntimeError,
    normalizeRuntimeError,
} from './errors'
import {
    DEFAULT_SOCKET_PATH,
    DEFAULT_TIMEOUT_MS,
    DEFAULT_TOKEN_FILE,
    RUNTIME_PROTOCOL_VERSION,
    readTokenFile,
    resolveRuntimeOptions,
} from './options'

const TOKEN = 'tok_live_secret_123'

describe('redactSecret', () => {
    it('removes the token and credential spellings', () => {
        const text = `Bearer abc.def Basic Zm9v AUTHORIZATION: hunter2 x-api-key=key_123 value ${TOKEN}`
        const redacted = redactSecret(text, TOKEN)

        expect(redacted).not.toContain(TOKEN)
        expect(redacted).toContain('Bearer [REDACTED]')
        expect(redacted).toContain('Basic [REDACTED]')
        expect(redacted).toContain('AUTHORIZATION: [REDACTED]')
        expect(redacted).toContain('x-api-key=[REDACTED]')
    })

    it('leaves a token shorter than four characters alone', () => {
        expect(redactSecret('abc', 'abc')).toBe('abc')
    })
})

describe('redactValue', () => {
    it('recurses arrays and plain records without mutating the input', () => {
        const input = {
            message: `Bearer ${TOKEN}`,
            nested: [TOKEN, 42, null, true],
            object: { authorization: TOKEN },
        }

        const output = redactValue(input, TOKEN)

        expect(output).toEqual({
            message: 'Bearer [REDACTED]',
            nested: ['[REDACTED]', 42, null, true],
            object: { authorization: '[REDACTED]' },
        })
        expect(output).not.toBe(input)
        expect(input).toEqual({
            message: `Bearer ${TOKEN}`,
            nested: [TOKEN, 42, null, true],
            object: { authorization: TOKEN },
        })
    })
})

describe('isRuntimeError', () => {
    it('accepts a real instance and a copy carrying the shared brand', () => {
        const real = new RuntimeHttpError({ status: 503, message: 'busy' })
        expect(isRuntimeError(real)).toBe(true)

        // A second copy of the package has a different class identity, so the
        // guard must accept the registered symbol instead of `instanceof`.
        const duplicate = {
            [RUNTIME_ERROR_BRAND]: true,
            isRuntimeError: true,
            kind: 'network',
            message: 'from another copy',
        }
        expect(isRuntimeError(duplicate)).toBe(true)

        expect(isRuntimeError(null)).toBe(false)
        expect(isRuntimeError('boom')).toBe(false)
        expect(isRuntimeError({ message: 'plain' })).toBe(false)
    })
})

describe('RuntimeError taxonomy', () => {
    it('marks timeouts and an absent platform non-retryable', () => {
        expect(new RuntimeTimeoutError('slow', 100).retryable).toBe(false)
        expect(new RuntimeAbortError().retryable).toBe(false)

        const absent = new PlatformAbsentError('DEPLOYER_RUNTIME_SOCKET')
        expect(absent.kind).toBe('platform-absent')
        expect(absent.envVar).toBe('DEPLOYER_RUNTIME_SOCKET')
        expect(absent.message).toContain('DEPLOYER_RUNTIME_SOCKET')
        expect(absent.retryable).toBe(false)

        const network = new RuntimeNetworkError({ message: 'down' })
        expect(network.retryable).toBe(true)

        const notImplemented = new RuntimeHttpError({
            status: 501,
            message: 'no',
        })
        expect(notImplemented.retryable).toBe(false)

        const protocol = new RuntimeProtocolError({
            expectedVersion: '1',
            actualVersion: '2',
        })
        expect(protocol.kind).toBe('protocol')
        expect(protocol.message).toContain('2')
    })
})

describe('normalizeRuntimeError', () => {
    it('maps an ORPCError from its data status and keeps the code', () => {
        const error = new ORPCError('NOT_FOUND', {
            message: `service missing (${TOKEN})`,
            data: { statusCode: 404, echo: TOKEN },
        })

        const normalized = normalizeRuntimeError(error, {
            token: TOKEN,
            procedure: ['meta', 'whoami'],
        })

        expect(normalized).toBeInstanceOf(RuntimeHttpError)
        expect(normalized.kind).toBe('http')
        expect(normalized.status).toBe(404)
        expect(normalized.code).toBe('NOT_FOUND')
        expect(normalized.message).toContain('404')
        expect(normalized.message).toContain('NOT_FOUND')
        expect(normalized.message).toContain('for meta.whoami')
        expect(normalized.message).not.toContain(TOKEN)
        expect(JSON.stringify(normalized.body)).not.toContain(TOKEN)
    })

    it('falls back to the common status map', () => {
        const error = new ORPCError('NOT_FOUND', {
            message: 'missing',
            data: {},
        })

        const normalized = normalizeRuntimeError(error)

        expect(normalized).toBeInstanceOf(RuntimeHttpError)
        expect(normalized.status).toBe(404)
        expect(normalized.code).toBe('NOT_FOUND')
    })

    it('reports an unreadable 2xx as MALFORMED_RESPONSE', () => {
        const error = new MalformedResponseError({
            response: { status: 200, headers: {}, body: 'not-json' },
        })

        const normalized = normalizeRuntimeError(error)

        expect(normalized).toBeInstanceOf(RuntimeHttpError)
        expect(normalized.status).toBe(200)
        expect(normalized.code).toBe('MALFORMED_RESPONSE')
        expect(normalized.retryable).toBe(false)
    })

    it('maps a deadline to a non-retryable timeout naming the timeout', () => {
        const normalized = normalizeRuntimeError(new Error('socket hang up'), {
            timedOut: true,
            timeoutMs: 2500,
            procedure: ['logs', 'stream'],
        })

        expect(normalized).toBeInstanceOf(RuntimeTimeoutError)
        expect(normalized.kind).toBe('timeout')
        expect(normalized.retryable).toBe(false)
        expect(normalized.message).toContain('2500ms')
        expect(normalized.message).toContain('for logs.stream')
        expect((normalized as RuntimeTimeoutError).timeoutMs).toBe(2500)
    })

    it('maps an aborted caller and DOMException names', () => {
        const controller = new AbortController()
        controller.abort()

        const aborted = normalizeRuntimeError(new Error('aborted'), {
            callerSignal: controller.signal,
            procedure: ['meta', 'whoami'],
        })
        expect(aborted).toBeInstanceOf(RuntimeAbortError)
        expect(aborted.kind).toBe('aborted')
        expect(aborted.retryable).toBe(false)
        expect(aborted.message).toContain('for meta.whoami')

        const domAbort = new DOMException('gone', 'AbortError')
        expect(normalizeRuntimeError(domAbort)).toBeInstanceOf(
            RuntimeAbortError
        )

        const domTimeout = new DOMException('slow', 'TimeoutError')
        const timed = normalizeRuntimeError(domTimeout, { timeoutMs: 10 })
        expect(timed).toBeInstanceOf(RuntimeTimeoutError)
        expect(timed.message).toContain('10ms')
    })

    it('maps an unknown Error to a network error', () => {
        const cause = Object.assign(new Error(`connect ENOENT ${TOKEN}`), {
            code: 'ENOENT',
        })

        const normalized = normalizeRuntimeError(cause, {
            token: TOKEN,
            socketPath: '/run/deployer-runtime/runtime.sock',
            procedure: ['meta', 'whoami'],
        })

        expect(normalized).toBeInstanceOf(RuntimeNetworkError)
        expect(normalized.kind).toBe('network')
        expect(normalized.retryable).toBe(true)
        expect(normalized.message).not.toContain(TOKEN)
        expect(normalized.message).toContain('for meta.whoami')
        expect((normalized as RuntimeNetworkError).errno).toBe('ENOENT')
        expect((normalized as RuntimeNetworkError).socketPath).toBe(
            '/run/deployer-runtime/runtime.sock'
        )
    })
})

describe('resolveRuntimeOptions', () => {
    it('prefers options over the environment', () => {
        const resolved = resolveRuntimeOptions(
            {
                socketPath: '/tmp/option.sock',
                token: 'option-token',
                timeoutMs: 500,
            },
            {
                DEPLOYER_RUNTIME_SOCKET: '/tmp/env.sock',
                DEPLOYER_RUNTIME_TOKEN: 'env-token',
                DEPLOYER_RUNTIME_PROTOCOL: '1',
                DEPLOYER_PLATFORM: 'deployer',
                DEPLOYER_SERVICE_ID: 'api',
                DEPLOYER_PROJECT_ID: 'prj_1',
                DEPLOYER_ENVIRONMENT: 'prod',
            }
        )

        expect(resolved).toEqual({
            socketPath: '/tmp/option.sock',
            socketConfigured: true,
            token: 'option-token',
            environmentToken: 'env-token',
            tokenFile: DEFAULT_TOKEN_FILE,
            timeoutMs: 500,
            protocolDeclared: '1',
            protocolVersion: RUNTIME_PROTOCOL_VERSION,
            platform: 'deployer',
            serviceId: 'api',
            projectId: 'prj_1',
            environment: 'prod',
            autoNegotiate: true,
            lastEventId: undefined,
            maxReconnectAttempts: 3,
            heartbeatTimeoutMs: 45_000,
            maxBufferEvents: 256,
            maxBufferBytes: 1024 * 1024,
            backoffBaseMs: 250,
            backoffMaxMs: 2_000,
        })
    })

    it('keeps the default socket unconfigured', () => {
        const resolved = resolveRuntimeOptions({}, {})

        expect(resolved.socketPath).toBe(DEFAULT_SOCKET_PATH)
        expect(resolved.socketConfigured).toBe(false)
        expect(resolved.token).toBeUndefined()
        expect(resolved.environmentToken).toBeUndefined()
        expect(resolved.tokenFile).toBe(DEFAULT_TOKEN_FILE)
        expect(resolved.timeoutMs).toBe(DEFAULT_TIMEOUT_MS)
        expect(resolved.protocolVersion).toBe(RUNTIME_PROTOCOL_VERSION)
        expect(resolved.platform).toBeUndefined()
    })

    it('counts an environment socket as configured', () => {
        const resolved = resolveRuntimeOptions(
            { tokenFile: '/tmp/token' },
            { DEPLOYER_RUNTIME_SOCKET: '  /tmp/env.sock  ' }
        )

        expect(resolved.socketPath).toBe('/tmp/env.sock')
        expect(resolved.socketConfigured).toBe(true)
        expect(resolved.tokenFile).toBe('/tmp/token')
    })

    it('treats blank environment values as absent', () => {
        const resolved = resolveRuntimeOptions(undefined, {
            DEPLOYER_PLATFORM: '  ',
            DEPLOYER_RUNTIME_SOCKET: '',
            DEPLOYER_RUNTIME_TOKEN: '   ',
        })

        expect(resolved.platform).toBeUndefined()
        expect(resolved.socketConfigured).toBe(false)
        expect(resolved.token).toBeUndefined()
        expect(resolved.environmentToken).toBeUndefined()
    })

    it('keeps DEPLOYER_RUNTIME_TOKEN as a separate fallback behind the token file', () => {
        const resolved = resolveRuntimeOptions(
            {},
            { DEPLOYER_RUNTIME_TOKEN: 'env-token' }
        )

        expect(resolved.token).toBeUndefined()
        expect(resolved.environmentToken).toBe('env-token')
        expect(resolved.tokenFile).toBe(DEFAULT_TOKEN_FILE)
    })

    it('keeps a non-1 protocol declared for the client to reject', () => {
        const resolved = resolveRuntimeOptions(
            {},
            { DEPLOYER_RUNTIME_PROTOCOL: '2' }
        )

        expect(resolved.protocolDeclared).toBe('2')
        expect(resolved.protocolVersion).toBe(2)
    })

    it('rejects a negative or non-finite timeout', () => {
        expect(() => resolveRuntimeOptions({ timeoutMs: -1 }, {})).toThrow(
            TypeError
        )
        const nonFinite = { timeoutMs: Number.POSITIVE_INFINITY }
        expect(() => resolveRuntimeOptions(nonFinite, {})).toThrow(
            /non-negative/u
        )
    })

    it('rejects blank explicit paths but accepts a blank token', () => {
        expect(() => resolveRuntimeOptions({ socketPath: '  ' }, {})).toThrow(
            /socketPath/u
        )
        expect(() => resolveRuntimeOptions({ tokenFile: '' }, {})).toThrow(
            /tokenFile/u
        )
        expect(resolveRuntimeOptions({ token: '' }, {}).token).toBeUndefined()
    })
})

describe('readTokenFile', () => {
    const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-'))

    afterAll(() => {
        rmSync(directory, { recursive: true, force: true })
    })

    it('reads and trims a token file', () => {
        const path = join(directory, 'token')
        writeFileSync(path, `  ${TOKEN}\n`, 'utf8')

        expect(readTokenFile(path)).toBe(TOKEN)
    })

    it('returns undefined for an empty file and a missing path', () => {
        const empty = join(directory, 'empty')
        writeFileSync(empty, ' \n', 'utf8')

        expect(readTokenFile(empty)).toBeUndefined()
        expect(readTokenFile(join(directory, 'missing'))).toBeUndefined()
    })
})
