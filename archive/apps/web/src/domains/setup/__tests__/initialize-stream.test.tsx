import {
    QueryClient,
    QueryClientProvider,
    type QueryClientConfig,
} from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ReactNode } from 'react'

import { useInitializeStream, useTriggerInitialize } from '../hooks'

const hoisted = vi.hoisted(() => ({
    streamQueryFn: vi.fn(),
    streamOptions: [] as Record<string, unknown>[],
    triggerInit: vi.fn(),
}))

vi.mock('../endpoints', () => ({
    setupEndpoints: {
        getInitializeStream: {
            experimental_streamedObservableOptions: (
                options: Record<string, unknown>
            ) => {
                hoisted.streamOptions.push(options)
                return {
                    queryKey: ['setup', 'initialize-stream'],
                    queryFn: hoisted.streamQueryFn,
                }
            },
        },
        triggerInitialize: { call: hoisted.triggerInit },
    },
}))

function wrapperFor(config?: QueryClientConfig) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
        ...config,
    })
    function Wrapper({ children }: { children: ReactNode }) {
        return (
            <QueryClientProvider client={client}>
                {children}
            </QueryClientProvider>
        )
    }
    return { client, Wrapper }
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    hoisted.streamOptions.length = 0
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

/**
 * WEB-126: the setup stream is torn down by the ingress handover, which ends in
 * a CLEAN complete(). Reconnect is therefore the caller's `retry`/`retryDelay`,
 * not the transport's — if that wiring disappears the wizard freezes silently.
 */
describe('setup initialization stream reconnect', () => {
    it('reconnects a cut stream with 1.5s + 3s backoff instead of freezing', async () => {
        hoisted.streamQueryFn
            .mockRejectedValueOnce(new Error('stream cut by handover'))
            .mockRejectedValueOnce(new Error('stream cut by handover'))
            .mockResolvedValueOnce([{ type: 'completed', name: 'setup' }])

        const { Wrapper } = wrapperFor()
        const { result } = renderHook(
            () => useInitializeStream({ enabled: true }),
            { wrapper: Wrapper }
        )

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(1)
        // A retry is in flight and there is no terminal error yet.
        expect(result.current.reconnecting).toBe(true)

        // First retry is scheduled after 1.5s, not immediately and not on a poll.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1_499)
        })
        expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(1)
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
        })
        expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(2)

        // Second retry backs off to 3s.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2_999)
        })
        expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(2)
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
        })
        expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(3)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(100)
        })
        expect(result.current.data).toEqual([
            { type: 'completed', name: 'setup' },
        ])
        expect(result.current.reconnecting).toBe(false)
    })

    it('declares an incomplete stream dead so the retry can fire', () => {
        const { Wrapper } = wrapperFor()
        renderHook(() => useInitializeStream({ enabled: true }), {
            wrapper: Wrapper,
        })

        expect(hoisted.streamOptions[0]).toMatchObject({
            enabled: true,
            refetchInterval: false,
            inactivityTimeoutMs: 10_000,
            isComplete: expect.any(Function),
        })
    })

    it('invalidates the setup state queries after a successful trigger', async () => {
        hoisted.triggerInit.mockResolvedValue({ accepted: true })
        const { client, Wrapper } = wrapperFor()
        const invalidate = vi.spyOn(client, 'invalidateQueries')

        const { result } = renderHook(() => useTriggerInitialize(), {
            wrapper: Wrapper,
        })
        await act(async () => {
            await result.current.mutateAsync({
                strategy: 'local',
                name: 'node-a',
                email: 'operator@example.test',
                password: 'password1',
                serverUrl: 'http://localhost:3001',
            })
        })

        expect(invalidate).toHaveBeenCalledWith({
            queryKey: ['setup', 'state'],
        })
        expect(invalidate).toHaveBeenCalledWith({
            queryKey: ['setup', 'nodeStatus'],
        })
    })
})
