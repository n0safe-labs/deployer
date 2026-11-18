'use client'

import { useCallback, useState } from 'react'

import {
    useTestNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/**
 * One owner for the row test buttons and "Test all".
 *
 * The result is NOT kept here: the API writes a ledger row before the procedure
 * returns, and the mutation invalidates the ledger. A reload therefore still
 * shows the attempt (33 §4.8) — this hook only owns which button is busy.
 *
 * Sequencing (never parallel) is deliberate: a channel adapter may rate-limit,
 * and the operator reads results in row order.
 */
export function useChannelTests() {
    const test = useTestNotificationChannel()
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
                return result.delivered
            } catch (error) {
                // The failure is also a ledger row; the toast is only the
                // immediate answer for the button that was pressed.
                notify.failed(
                    `Test to ${channel.name} did not run`,
                    getErrorMessage(error)
                )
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

    return { testingId, testingAll, run, runAll }
}
