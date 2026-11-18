'use client'

import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import type { DockerRuntimeSseState } from '@/domains/docker/hooks'
import { formatNumber } from '@/lib/format'

import { Band, Fact } from './band'
import { UnknownValue } from './unknown-value'


/**
 * Engine state to the shared connectivity vocabulary. `error` is the stream
 * saying it stopped, which for the operator is the same fact as disconnected.
 */
const STREAM_STATUS: Record<
    DockerRuntimeSseState['status'],
    'connected' | 'reconnecting' | 'disconnected'
> = {
    connected: 'connected',
    connecting: 'reconnecting',
    disconnected: 'disconnected',
    error: 'disconnected',
}

/**
 * Band 1 — is the daemon alive, is this view current, and what does the API
 * refuse to tell us. Unreadable fields are `—` with their reason; the failure
 * is a sentence with an inline retry, never an alert above the bands.
 */
export function EngineStatusBand({
    nodeName,
    containerTotal,
    lastReadAt,
    streamStatus,
    readError,
    onRetry,
    isRetrying,
}: {
    nodeName: string
    /** `meta.total` of the inventory read; `null` while it has not answered. */
    containerTotal: number | null
    /** Epoch ms of the last successful inventory read, `null` before the first. */
    lastReadAt: number | null
    streamStatus: DockerRuntimeSseState['status']
    readError: unknown
    onRetry: () => void
    isRetrying: boolean
}) {
    return (
        <Band
            title="Engine"
            meta={
                lastReadAt === null ? (
                    'Not read yet'
                ) : (
                    <>
                        Last read{' '}
                        <Time iso={lastReadAt} intervalMs={15_000} />
                    </>
                )
            }
        >
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
                <Fact label="Node">{nodeName}</Fact>
                <Fact label="Containers">
                    {containerTotal === null
                        ? '—'
                        : formatNumber(containerTotal)}
                </Fact>
                <Fact label="Daemon version">
                    <UnknownValue
                        field="Daemon version"
                        reason="the API does not expose the engine's version yet"
                    />
                </Fact>
                <Fact label="API version">
                    <UnknownValue
                        field="API version"
                        reason="the API does not expose the engine's version yet"
                    />
                </Fact>
                <Fact label="Data root">
                    <UnknownValue
                        field="Data root"
                        reason="the API does not expose the engine's data root yet"
                    />
                </Fact>
                <Fact label="Event stream">
                    <Status
                        model="connectivity"
                        value={STREAM_STATUS[streamStatus]}
                        form="inline"
                        size="sm"
                    />
                </Fact>
            </dl>

            {readError ? (
                <PageError
                    register="blocked"
                    className="mt-3"
                    title="The container inventory could not be read"
                    message="The engine may be stopped or unreachable. Everything below stays unknown until a read succeeds."
                    onRetry={isRetrying ? undefined : onRetry}
                    retryLabel={isRetrying ? 'Retrying…' : 'Retry'}
                />
            ) : null}
        </Band>
    )
}
