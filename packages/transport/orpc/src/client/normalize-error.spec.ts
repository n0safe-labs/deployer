import {
    MalformedResponseError,
    ORPCError,
    ResponseError,
} from '@orpc/client'
import { describe, expect, it } from 'vitest'

import {
    classifyError,
    isAbortError,
    isTimeoutError,
    procedureLabel,
    statusFromOrpcError,
} from './normalize-error'

const TOKEN = 'tok_live_secret_123'

describe('classifyError', () => {
    it('reads a caller abort before anything else', () => {
        const controller = new AbortController()
        controller.abort()
        const classified = classifyError(new Error('boom'), {
            callerSignal: controller.signal,
        })
        expect(classified.outcome).toBe('aborted')
    })

    it('reads an explicit timeout before the underlying error', () => {
        const classified = classifyError(new Error('socket hang up'), {
            timedOut: true,
        })
        expect(classified.outcome).toBe('timeout')
    })

    it('reads DOM abort and timeout names', () => {
        expect(
            classifyError(new DOMException('gone', 'AbortError')).outcome
        ).toBe('aborted')
        expect(
            classifyError(new DOMException('slow', 'TimeoutError')).outcome
        ).toBe('timeout')
        // Plain objects carrying the name count too (older runtimes).
        expect(isAbortError({ name: 'AbortError' })).toBe(true)
        expect(isTimeoutError({ name: 'TimeoutError' })).toBe(true)
        expect(isAbortError(new Error('nope'))).toBe(false)
    })

    it('reads an ORPCError to status, code and a redacted body', () => {
        const error = new ORPCError('NOT_FOUND', {
            message: `service missing (${TOKEN})`,
            data: { statusCode: 404, echo: TOKEN },
        })
        const classified = classifyError(error, { token: TOKEN })

        expect(classified.outcome).toBe('http')
        expect(classified.status).toBe(404)
        expect(classified.code).toBe('NOT_FOUND')
        expect(classified.originalMessage).toContain(TOKEN)
        expect(JSON.stringify(classified.body)).not.toContain(TOKEN)
    })

    it('falls back to the common status map for an ORPCError', () => {
        const error = new ORPCError('NOT_FOUND', { message: 'missing' })
        expect(statusFromOrpcError(error)).toBe(404)
    })

    it('flags a malformed 2xx with its status so SDKs can diverge', () => {
        const error = new MalformedResponseError({
            response: { status: 200, headers: {}, body: 'not-json' },
        })
        const classified = classifyError(error)

        expect(classified.outcome).toBe('invalid-response')
        expect(classified.malformed).toBe(true)
        expect(classified.status).toBe(200)
        expect(classified.body).toBe('not-json')
    })

    it('reads a malformed 4xx as http and keeps a body code', () => {
        const error = new MalformedResponseError({
            response: {
                status: 401,
                headers: {},
                body: { code: 'UNAUTHORIZED', message: 'no' },
            },
        })
        const classified = classifyError(error)

        expect(classified.outcome).toBe('http')
        expect(classified.malformed).toBe(true)
        expect(classified.status).toBe(401)
        expect(classified.code).toBe('UNAUTHORIZED')
    })

    it('reads a bare ResponseError to http', () => {
        const error = new ResponseError({
            response: {
                status: 403,
                headers: {},
                body: { code: 'FORBIDDEN', message: 'no' },
            },
        })
        const classified = classifyError(error)

        expect(classified.outcome).toBe('http')
        expect(classified.status).toBe(403)
        expect(classified.code).toBe('FORBIDDEN')
    })

    it('flags a SyntaxError so SDKs can diverge on its status', () => {
        const classified = classifyError(new SyntaxError('Unexpected token'))
        expect(classified.outcome).toBe('invalid-response')
        expect(classified.syntaxError).toBe(true)
        expect(classified.status).toBeUndefined()
    })

    it('reads an unknown Error as network with its code', () => {
        const cause = Object.assign(new Error(`connect ENOENT ${TOKEN}`), {
            code: 'ENOENT',
        })
        const classified = classifyError(cause, { token: TOKEN })

        expect(classified.outcome).toBe('network')
        expect(classified.errorCode).toBe('ENOENT')
        expect(classified.originalMessage).toContain('ENOENT')
    })

    it('reads a non-Error as network without a message', () => {
        const classified = classifyError('boom')
        expect(classified.outcome).toBe('network')
        expect(classified.originalMessage).toBeUndefined()
    })
})

describe('procedureLabel', () => {
    it('joins a known procedure and stays empty otherwise', () => {
        expect(procedureLabel(['meta', 'whoami'])).toBe(' for meta.whoami')
        expect(procedureLabel(undefined)).toBe('')
        expect(procedureLabel([])).toBe('')
    })
})
