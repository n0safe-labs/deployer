import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeTraceRegistry,
    RuntimeTraceRegistryImpl,
    createRootTraceparent,
    resolveRequestTraceparent,
    traceparentHeaderOf,
} from './runtime-trace'
import { parseTraceparent } from './trace'

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const ROOT_TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/u

describe('runtime trace helpers', () => {
    it('creates valid sampled root traceparents', () => {
        const first = createRootTraceparent()
        const second = createRootTraceparent(1_700_000_000_000)
        expect(first).toMatch(ROOT_TRACEPARENT)
        expect(second).toMatch(ROOT_TRACEPARENT)
        expect(first).not.toBe(second)
        const parsed = parseTraceparent(first)
        expect(parsed).not.toBeNull()
        expect(parsed?.sampled).toBe(true)
        expect(parsed?.parentSpanId).toBeNull()
    })

    it('preserves and canonicalizes a valid incoming traceparent from a plain object', () => {
        expect(
            resolveRequestTraceparent({
                headers: {
                    traceparent: TRACEPARENT.toUpperCase(),
                },
                requestId: 'req-1',
            })
        ).toBe(TRACEPARENT)
        expect(
            resolveRequestTraceparent({
                headers: { Traceparent: `  ${TRACEPARENT}  ` },
                requestId: 'req-1',
            })
        ).toBe(TRACEPARENT)
        const unsampled = parseTraceparent(
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00'
        )
        expect(unsampled?.sampled).toBe(false)
        expect(
            resolveRequestTraceparent({
                headers: {
                    traceparent:
                        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-03',
                },
                requestId: 'req-1',
            })
        ).toBe('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01')
    })

    it('reads Headers instances and array header values', () => {
        const headers = new Headers({
            traceparent: TRACEPARENT,
        })
        expect(traceparentHeaderOf(headers)).toBe(TRACEPARENT)
        expect(
            traceparentHeaderOf({
                traceparent: [TRACEPARENT, 'ignored'],
            })
        ).toBe(TRACEPARENT)
        expect(
            resolveRequestTraceparent({
                headers,
                requestId: 'req-headers',
            })
        ).toBe(TRACEPARENT)
    })

    it('generates a fresh root when traceparent is absent or invalid', () => {
        for (const headers of [
            {},
            { traceparent: 'not-a-traceparent' },
            {
                traceparent:
                    '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
            },
        ]) {
            const result = resolveRequestTraceparent({
                headers,
                requestId: 'req-root',
            })
            expect(result).toMatch(ROOT_TRACEPARENT)
            expect(parseTraceparent(result)).not.toBeNull()
        }
        const missingHeaders = new Headers()
        expect(
            resolveRequestTraceparent({
                headers: missingHeaders,
                requestId: 'req-root',
            })
        ).toMatch(ROOT_TRACEPARENT)
    })

    it('records the resolved traceparent when a registry is supplied', () => {
        const registry = { set: vi.fn() }
        const preserved = resolveRequestTraceparent({
            headers: { traceparent: TRACEPARENT },
            requestId: 'req-1',
            registry,
        })
        expect(registry.set).toHaveBeenCalledWith('req-1', preserved)

        const generated = resolveRequestTraceparent({
            headers: {},
            requestId: 'req-2',
            registry,
        })
        expect(registry.set).toHaveBeenLastCalledWith('req-2', generated)
    })

    it('bounds the trace registry and evicts the oldest entry', () => {
        const registry = new RuntimeTraceRegistryImpl(2)
        registry.set('req-1', 'tp-1')
        registry.set('req-2', 'tp-2')
        expect(registry.size()).toBe(2)
        registry.set('req-3', 'tp-3')
        expect(registry.size()).toBe(2)
        expect(registry.get('req-1')).toBeUndefined()
        expect(registry.get('req-2')).toBe('tp-2')
        expect(registry.get('req-3')).toBe('tp-3')

        registry.set('req-2', 'tp-2b')
        registry.set('req-4', 'tp-4')
        expect(registry.get('req-2')).toBe('tp-2b')
        expect(registry.get('req-3')).toBeUndefined()

        registry.delete('req-2')
        expect(registry.size()).toBe(1)
        expect(registry.get('req-2')).toBeUndefined()
        registry.clear()
        expect(registry.size()).toBe(0)
    })

    it('rejects non-positive registry bounds and works as a Context service', async () => {
        expect(() => new RuntimeTraceRegistryImpl(0)).toThrow(RangeError)
        expect(() => new RuntimeTraceRegistryImpl(-1)).toThrow(RangeError)
        expect(() => new RuntimeTraceRegistryImpl(1.5)).toThrow(RangeError)

        const registry = new RuntimeTraceRegistry.live(4)
        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    const service = yield* RuntimeTraceRegistry
                    service.set('req-1', TRACEPARENT)
                    return [service.get('req-1'), service.size()] as const
                }).pipe(Effect.provideService(RuntimeTraceRegistry, registry))
            )
        ).resolves.toEqual([TRACEPARENT, 1])
    })
})
