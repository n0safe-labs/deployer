import { context, propagation } from '@opentelemetry/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
    installTestTraceContext,
    resetTestTraceContext,
} from '../trace-context.test-harness'

import {
    activeTraceparent,
    outboundTraceHeaders,
    runInSpan,
    runWithExtractedTrace,
} from './propagation'

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c'
const SPAN_ID = 'b7ad6b7169203331'
const TRACEPARENT = `00-${TRACE_ID}-${SPAN_ID}-01`

beforeAll(() => {
    installTestTraceContext()
})

afterAll(() => {
    resetTestTraceContext()
})

describe('activeTraceparent', () => {
    it('is null without an active span', () => {
        expect(activeTraceparent()).toBeNull()
    })

    it('is the traceparent of a manually extracted parent', async () => {
        const parent = propagation.extract(context.active(), {
            traceparent: TRACEPARENT,
        })

        await context.with(parent, async () => {
            await Promise.resolve()
            expect(activeTraceparent()).toBe(TRACEPARENT)
        })
    })
})

describe('outboundTraceHeaders', () => {
    it('copies caller headers unchanged without an active span', () => {
        const headers = { accept: 'application/json' }

        expect(outboundTraceHeaders(headers)).toEqual(headers)
        expect(headers).toEqual({ accept: 'application/json' })
    })

    it('adds the parent trace id without mutating the input', async () => {
        const parent = propagation.extract(context.active(), {
            traceparent: TRACEPARENT,
        })
        const headers = { accept: 'application/json' }

        await context.with(parent, async () => {
            await Promise.resolve()
            const outbound = outboundTraceHeaders(headers)

            expect(outbound).toMatchObject({
                accept: 'application/json',
                traceparent: TRACEPARENT,
            })
            expect(outbound.traceparent).toContain(TRACE_ID)
            expect(headers).toEqual({ accept: 'application/json' })
        })
    })
})

describe('runWithExtractedTrace', () => {
    it('runs the callback inside the extracted trace', async () => {
        const result = await runWithExtractedTrace(
            { traceparent: TRACEPARENT },
            async () => {
                await Promise.resolve()
                return activeTraceparent()
            }
        )

        expect(result).toBe(TRACEPARENT)
    })

    it('runs as a root when the header is invalid', async () => {
        await expect(
            runWithExtractedTrace({ traceparent: 'not-a-traceparent' }, () =>
                activeTraceparent()
            )
        ).resolves.toBeNull()
    })

    it('runs as a root when there are no headers', async () => {
        await expect(
            runWithExtractedTrace(undefined, () => 41 + 1)
        ).resolves.toBe(42)
    })
})

describe('runInSpan', () => {
    it('returns the callback value', async () => {
        await expect(
            runInSpan('unit', { 'test.case': true }, () => 7)
        ).resolves.toBe(7)
    })

    it('rethrows a synchronous error unchanged', async () => {
        const error = new Error('boom')

        await expect(
            runInSpan('unit', {}, () => {
                throw error
            })
        ).rejects.toBe(error)
    })

    it('rethrows a rejection unchanged', async () => {
        const error = new Error('async boom')

        await expect(
            runInSpan('unit', {}, () => Promise.reject(error))
        ).rejects.toBe(error)
    })
})
