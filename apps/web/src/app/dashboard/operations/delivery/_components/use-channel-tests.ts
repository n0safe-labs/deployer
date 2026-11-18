'use client'

import { useCallback, useState } from 'react'

import {
    useTestNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/** The outcome of one real send, plus when this session sent it. */
export interface ChannelTestResult {
    delivered: boolean
    statusCode?: number
    error?: string
    testedAt: string
}

const EMPTY: Record<string, ChannelTestResult> = {}

/**
 * One owner for the row test buttons and "Test all".
 *
 * The API stores no verified flag and exposes no attempt ledger yet, so a
 * result is session-local by contract, not by choice: the footer says so.
 * Sequencing (never parallel) is deliberate — a channel adapter may rate-limit,
 * and the operator reads results in row order.
 */
export function useChannelTests() {
    const test = useTestNotificationChannel()
    const [results, setResults] =
        useState<Record<string, ChannelTestResult>>(EMPTY)
    const [testingId, setTestingId] = useState<string | null>(null)
    const [testingAll, setTestingAll] = useState(false)

    const run = useCallback(
        async (channel: NotificationChannel): Promise<boolean> => {
            setTestingId(channel.id)
            try {
                // The procedure is built from `create()`, so its input type still
                // carries the channel entity as `body`; the handler ignores it and
                // sends only a test, but the typed call requires it.
                const result = await test.mutateAsync({
                    params: { id: channel.id },
                    body: channel,
                })
                setResults((current) => ({
                    ...current,
                    [channel.id]: {
                        ...result,
                        testedAt: new Date().toISOString(),
                    },
                }))
                return result.delivered
            } catch (error) {
                setResults((current) => ({
                    ...current,
                    [channel.id]: {
                        delivered: false,
                        error: getErrorMessage(error),
                        testedAt: new Date().toISOString(),
                    },
                }))
                return false
            } finally {
                setTestingId(null)
            }
        },
        [test]
    )

    const runAll = useCallback(
        async (channels: readonly NotificationChannel[]) => {
            setTestingAll(true)
            let delivered = 0
            for (const channel of channels) {
                if (await run(channel)) delivered += 1
            }
            setTestingAll(false)
            return { delivered, total: channels.length }
        },
        [run]
    )

    return { results, testingId, testingAll, run, runAll }
}
