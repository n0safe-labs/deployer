import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ReactNode } from 'react'

import { useActivityFeed } from './use-activity-feed'

const STREAM_KEY = ['docker', 'runtime', 'activity', 'stream'] as const

const hoisted = vi.hoisted(() => ({
    streamQueryFn: vi.fn(),
    refetchHistory: vi.fn(),
}))

vi.mock('@/domains/docker/endpoints', () => ({
    dockerEndpoints: {
        runtime: {
            activity: {
                stream: {
                    experimental_liveObservableOptions: () => ({
                        queryKey: ['docker', 'runtime', 'activity', 'stream'],
                        queryFn: hoisted.streamQueryFn,
                    }),
                },
            },
        },
    },
}))

vi.mock('@/domains/docker/hooks', () => ({
    useDockerRuntimeActivityList: () => ({
        data: { data: [] },
        isLoading: false,
        isError: false,
        error: null,
        refetch: hoisted.refetchHistory,
        isFetching: false,
    }),
    useDockerRuntimeActivityDetail: () => ({
        data: undefined,
        isFetching: false,
        isError: false,
    }),
}))

function activity(id: string, occurredAt: string) {
    return { id: `live:${id}`, eventId: id, occurredAt }
}

function wrapperFor() {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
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
    vi.clearAllMocks()
})

afterEach(cleanup)

/**
 * WEB-126: a streamed docker event must reach the feed without a history
 * refetch, a paused feed must buffer instead of dropping, and an errored stream
 * must reconnect on demand.
 */
describe('activity feed stream', () => {
    it('applies a streamed event without refetching history', async () => {
        hoisted.streamQueryFn.mockImplementation(() => new Promise(() => {}))
        const { client, Wrapper } = wrapperFor()
        const { result } = renderHook(() => useActivityFeed(), {
            wrapper: Wrapper,
        })

        act(() => {
            client.setQueryData(
                STREAM_KEY,
                activity('evt-1', '2026-11-15T10:00:00.000Z')
            )
        })

        await waitFor(() => {
            expect(result.current.activities.map((a) => a.id)).toEqual([
                'live:evt-1',
            ])
        })
        expect(result.current.connection).toBe('live')
        expect(hoisted.refetchHistory).not.toHaveBeenCalled()
    })

    it('buffers events while paused and merges them on resume', async () => {
        hoisted.streamQueryFn.mockImplementation(() => new Promise(() => {}))
        const { client, Wrapper } = wrapperFor()
        const { result } = renderHook(() => useActivityFeed(), {
            wrapper: Wrapper,
        })

        act(() => {
            result.current.pause()
        })
        act(() => {
            client.setQueryData(
                STREAM_KEY,
                activity('evt-2', '2026-11-15T10:00:00.000Z')
            )
        })

        await waitFor(() => {
            expect(result.current.bufferedCount).toBe(1)
        })
        expect(result.current.activities).toEqual([])

        act(() => {
            result.current.resume()
        })

        await waitFor(() => {
            expect(result.current.activities.map((a) => a.id)).toEqual([
                'live:evt-2',
            ])
        })
        expect(result.current.bufferedCount).toBe(0)
    })

    it('reconnects an errored stream on demand', async () => {
        hoisted.streamQueryFn
            .mockRejectedValueOnce(new Error('sse down'))
            .mockResolvedValueOnce(
                activity('evt-3', '2026-11-15T10:00:00.000Z')
            )
        const { Wrapper } = wrapperFor()
        const { result } = renderHook(() => useActivityFeed(), {
            wrapper: Wrapper,
        })

        await waitFor(
            () => {
                expect(result.current.connection).toBe('error')
            },
            {
                timeout: 3_000,
            }
        )

        act(() => {
            result.current.reconnect()
        })

        await waitFor(
            () => {
                expect(hoisted.streamQueryFn).toHaveBeenCalledTimes(2)
            },
            { timeout: 3_000 }
        )
        await waitFor(
            () => {
                expect(result.current.connection).toBe('live')
            },
            {
                timeout: 3_000,
            }
        )
        // `live` means the stream is attached; the first frame is consumed on a
        // later microtask, so the activity list is not synchronously populated.
        await waitFor(
            () => {
                expect(result.current.activities.map((a) => a.id)).toEqual([
                    'live:evt-3',
                ])
            },
            { timeout: 3_000 }
        )
    })
})
