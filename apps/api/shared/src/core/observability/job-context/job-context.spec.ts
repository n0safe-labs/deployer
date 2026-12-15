import { context, propagation } from '@opentelemetry/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { activeTraceparent } from '../propagation/propagation'
import {
    installTestTraceContext,
    resetTestTraceContext,
} from '../trace-context.test-harness'

import { injectJobTraceContext, withJobTraceContext } from './job-context'

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'
const TRACEPARENT = `00-${TRACE_ID}-${SPAN_ID}-01`

beforeAll(() => {
    installTestTraceContext()
})

afterAll(() => {
    resetTestTraceContext()
})

describe('injectJobTraceContext', () => {
    it('returns the payload unchanged without an active span', () => {
        const payload: Record<string, unknown> = {
            jobId: 'job-1',
            kind: 'deploy',
        }

        expect(injectJobTraceContext(payload)).toEqual(payload)
    })

    it('adds the active traceparent without mutating the payload', () => {
        const parent = propagation.extract(context.active(), {
            traceparent: TRACEPARENT,
        })
        const payload: Record<string, unknown> = { jobId: 'job-2' }

        context.with(parent, () => {
            const injected = injectJobTraceContext(payload)

            expect(injected.traceparent).toBe(TRACEPARENT)
            expect(payload).toEqual({ jobId: 'job-2' })
        })
    })
})

describe('withJobTraceContext', () => {
    it('continues the trace stored on the payload', async () => {
        const traceparent = await withJobTraceContext(
            { jobId: 'job-3', traceparent: TRACEPARENT },
            () => activeTraceparent()
        )

        expect(traceparent).toBe(TRACEPARENT)
    })

    it('starts a new root when the payload has no traceparent', async () => {
        await expect(
            withJobTraceContext({ jobId: 'job-4' }, () => activeTraceparent())
        ).resolves.toBeNull()
    })

    it('round-trips an injected payload into the same trace', async () => {
        const parent = propagation.extract(context.active(), {
            traceparent: TRACEPARENT,
        })

        await context.with(parent, async () => {
            const injected = injectJobTraceContext({ jobId: 'job-5' })
            const continued = await withJobTraceContext(injected, async () => {
                await Promise.resolve()
                return activeTraceparent()
            })

            expect(continued).toBe(TRACEPARENT)
        })
    })

    it('runs the job even when the stored traceparent is invalid', async () => {
        await expect(
            withJobTraceContext(
                { jobId: 'job-6', traceparent: 'garbage' },
                () => 'ran'
            )
        ).resolves.toBe('ran')
    })
})
