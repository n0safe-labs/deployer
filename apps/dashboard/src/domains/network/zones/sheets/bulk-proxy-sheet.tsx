'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { NetworkDnsRecord } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    Sheet,
    SheetContent,
    StatusMark,
    errorMessage,
    notify,
} from '@deployer/ui/dashboard'

import { orpc, orpcClient } from '@/lib/orpc'

import { RECORD_TYPES } from '../../core/records'

import { supportsProxy } from '../models/zone-model'

type RowState = 'queued' | 'working' | 'done' | 'failed'

interface Result {
    state: RowState
    reason: string | null
}

/**
 * Turn the proxy on or off for the chosen records, one request each. The list is the progress: a
 * row is queued, working, or finished with its result. A failure names its row and the others keep
 * going, because one bad record must not silently stop the batch.
 */
export function BulkProxySheet({
    providerId,
    zoneId,
    zoneName,
    records,
    proxied,
    onClose,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    records: readonly NetworkDnsRecord[]
    /** The value to write: true turns the proxy on, false off. */
    proxied: boolean
    onClose: () => void
}) {
    const queryClient = useQueryClient()
    const [results, setResults] = useState<Record<string, Result>>({})
    const [running, setRunning] = useState(false)
    const [started, setStarted] = useState(false)

    const word = proxied ? 'on' : 'off'
    const eligible = records.filter((record) => {
        const type = RECORD_TYPES.find((entry) => entry === record.type)
        return type !== undefined && supportsProxy(type)
    })
    const apply = () => {
        setRunning(true)
        setStarted(true)
        const initial: Record<string, Result> = {}
        for (const record of eligible)
            initial[record.id] = { state: 'queued', reason: null }
        setResults(initial)

        void (async () => {
            let ok = 0
            const failed: string[] = []
            for (const record of eligible) {
                setResults((current) => ({
                    ...current,
                    [record.id]: { state: 'working', reason: null },
                }))
                const type = RECORD_TYPES.find((entry) => entry === record.type)
                if (type === undefined) {
                    setResults((current) => ({
                        ...current,
                        [record.id]: {
                            state: 'failed',
                            reason: `A ${record.type} record is not written here`,
                        },
                    }))
                    failed.push(`${record.type} ${record.name}`)
                    continue
                }
                try {
                    await orpcClient.network.updateDnsRecord({
                        providerId,
                        zoneId,
                        id: record.id,
                        type,
                        name: record.name,
                        content: record.content,
                        ...(record.ttl === 1 ? {} : { ttl: record.ttl }),
                        proxied,
                    })
                    ok += 1
                    setResults((current) => ({
                        ...current,
                        [record.id]: { state: 'done', reason: null },
                    }))
                } catch (error) {
                    const reason = errorMessage(error)
                    failed.push(`${record.type} ${record.name} (${reason})`)
                    setResults((current) => ({
                        ...current,
                        [record.id]: { state: 'failed', reason },
                    }))
                }
            }
            setRunning(false)
            void queryClient.invalidateQueries({
                queryKey: [orpc.network.key()],
            })
            if (failed.length === 0) {
                notify.success(
                    `Proxy ${word} for ${String(ok)} ${ok === 1 ? 'record' : 'records'}`
                )
            } else {
                notify.failure(
                    `Proxy ${word} for ${String(ok)} of ${String(eligible.length)} records`,
                    new Error(failed.join('; '))
                )
            }
        })()
    }

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next && !running) onClose()
            }}
        >
            <SheetContent
                title={`Turn the proxy ${word} for ${String(eligible.length)} ${eligible.length === 1 ? 'record' : 'records'}`}
                description={`Written one at a time to ${zoneName}. A record that fails is named and the rest carry on.`}
                footer={
                    running ? (
                        <Button disabled loading>
                            Writing
                        </Button>
                    ) : started ? (
                        <Button variant="primary" onClick={onClose}>
                            Close
                        </Button>
                    ) : (
                        <>
                            <Button onClick={onClose}>Cancel</Button>
                            <Button variant="primary" onClick={apply}>
                                {`Turn the proxy ${word}`}
                            </Button>
                        </>
                    )
                }
            >
                <div className="space-y-4">
                    <InlineAlert tone="info" title={`Proxy ${word}`}>
                        {proxied
                            ? 'Visitors reach the provider first, which forwards them to the record’s value.'
                            : 'The name answers with its value directly, without passing through the provider.'}
                    </InlineAlert>
                    {records.length > eligible.length ? (
                        <p className="text-muted-foreground text-sm">
                            {`${String(records.length - eligible.length)} of the chosen records have no proxy setting (TXT) and are left as they are.`}
                        </p>
                    ) : null}
                    <ul className="divide-border divide-y">
                        {eligible.map((record) => {
                            const result = results[record.id]
                            return (
                                <li
                                    key={record.id}
                                    className="space-y-1 py-2.5 first:pt-0 last:pb-0"
                                >
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                        <span className="font-mono text-sm break-all">{`${record.type} ${record.name}`}</span>
                                        {result === undefined ? (
                                            <span className="text-muted-foreground text-sm">
                                                Waiting
                                            </span>
                                        ) : result.state === 'working' ? (
                                            <span className="text-muted-foreground text-sm">
                                                Writing
                                            </span>
                                        ) : result.state === 'done' ? (
                                            <StatusMark
                                                tone="live"
                                                word="Done"
                                            />
                                        ) : result.state === 'failed' ? (
                                            <StatusMark
                                                tone="fault"
                                                word="Failed"
                                            />
                                        ) : (
                                            <span className="text-muted-foreground text-sm">
                                                Queued
                                            </span>
                                        )}
                                    </div>
                                    {result?.reason === null ||
                                    result?.reason === undefined ? null : (
                                        <p className="text-fault text-sm">
                                            {result.reason}
                                        </p>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                </div>
            </SheetContent>
        </Sheet>
    )
}
