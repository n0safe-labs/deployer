'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'

import type {
    FleetImageScanEvent,
    FleetImageScanFinding,
    FleetImageScanScannerResult,
    FleetImageScanStage,
    FleetImageScanSummary,
} from '@deployer/bff-contracts'

import { useFleetImages } from '@/domains/fleet/hooks'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * Hooks for the one screen left in the swarm domain: the image security scan.
 *
 * The scan is the runtime's own event stream, mapped by `fleet.imageScan`. A subscription
 * replays the cached `complete` event while the runtime's cache window is open, so the panel
 * has a real result on open; an empty stream is "no stored scan", never "no findings".
 */

/** The real image with this id, from the real image list (the 200 newest). */
export function useFleetImage(imageId: string) {
    const query = useFleetImages({ q: '', limit: 200, offset: 0 })
    const image = query.data?.items.find((item) => item.id === imageId)
    return { query, image }
}

export type ImageScanStatus =
    'reading' | 'streaming' | 'complete' | 'error' | 'denied' | 'not-checked'

export interface ImageScanState {
    status: ImageScanStatus
    stage: FleetImageScanStage | null
    progress: number | null
    message: string | null
    scanner: FleetImageScanEvent['scanner']
    logLine: string | null
    scannerResults: readonly FleetImageScanScannerResult[]
    summary: FleetImageScanSummary | null
    findings: readonly FleetImageScanFinding[]
    /** The last event the runtime actually sent; null when the stream was empty. */
    lastEvent: FleetImageScanEvent | null
    error: string | null
}

function initialScanState(): ImageScanState {
    return {
        status: 'reading',
        stage: null,
        progress: null,
        message: 'Reading the last scan',
        scanner: null,
        logLine: null,
        scannerResults: [],
        summary: null,
        findings: [],
        lastEvent: null,
        error: null,
    }
}

function withScannerResult(
    current: readonly FleetImageScanScannerResult[],
    next: FleetImageScanScannerResult
): readonly FleetImageScanScannerResult[] {
    const index = current.findIndex((item) => item.scanner === next.scanner)
    if (index === -1) return [...current, next]
    const copy = [...current]
    copy[index] = next
    return copy
}

/** Fold one real event into the panel's state. Nothing is defaulted in here. */
function applyScanEvent(
    current: ImageScanState,
    event: FleetImageScanEvent
): ImageScanState {
    const scannerResults =
        event.scannerResult === null
            ? current.scannerResults
            : withScannerResult(current.scannerResults, event.scannerResult)
    const summary = event.summary ?? current.summary
    const base: ImageScanState = {
        ...current,
        stage: event.stage,
        progress: event.progress ?? current.progress,
        message: event.message,
        scanner: event.scanner,
        logLine: event.logLine,
        scannerResults:
            summary !== null && summary.scanners.length > 0
                ? summary.scanners
                : scannerResults,
        lastEvent: event,
    }

    if (event.denied.length > 0) {
        return { ...base, status: 'denied', error: null }
    }
    if (event.notChecked.length > 0) {
        return { ...base, status: 'not-checked', error: null }
    }

    switch (event.type) {
        case 'complete':
            return {
                ...base,
                status: 'complete',
                summary,
                findings: event.findings,
                progress: event.progress ?? 100,
                error: null,
            }
        case 'error':
            return {
                ...base,
                status: 'error',
                error: event.logLine ?? event.message,
            }
        default:
            return { ...base, status: 'streaming', error: null }
    }
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * Subscribe to one image's scan.
 *
 * `start` re-subscribes with `forceScan: true`, which is the only way to ask the runtime for
 * a new scan; the ordinary mount subscribes without it and receives the cached result.
 */
export function useImageScan(imageId: string) {
    const [state, setState] = useState<ImageScanState>(initialScanState)
    const [request, setRequest] = useState({
        imageId,
        forceScan: false,
        nonce: 0,
    })

    const start = useCallback(() => {
        setRequest((current) => ({
            imageId,
            forceScan: true,
            nonce: current.nonce + 1,
        }))
    }, [imageId])

    useEffect(() => {
        const forceScan = request.imageId === imageId && request.forceScan
        const controller = new AbortController()
        let stop: (() => void) | null = null
        let sawEvent = false
        let sawSummary = false
        setState(
            forceScan
                ? { ...initialScanState(), message: 'Starting the scan' }
                : initialScanState()
        )

        void (async () => {
            try {
                const stream = await orpcClient.fleet.imageScan(
                    {
                        query: {
                            imageId,
                            ...(forceScan ? { forceScan: true } : {}),
                        },
                    },
                    { signal: controller.signal }
                )
                const subscription = stream.subscribe({
                    next: (event) => {
                        if (controller.signal.aborted) return
                        sawEvent = true
                        if (event.summary !== null) sawSummary = true
                        setState((current) => applyScanEvent(current, event))
                    },
                    error: (cause: unknown) => {
                        if (controller.signal.aborted) return
                        setState((current) => ({
                            ...current,
                            status: 'error',
                            error: messageOf(cause),
                            message:
                                current.message ??
                                'The scan stream stopped before a result.',
                        }))
                    },
                    complete: () => {
                        if (controller.signal.aborted) return
                        setState((current) => {
                            if (
                                sawSummary ||
                                current.status === 'complete' ||
                                current.status === 'error' ||
                                current.status === 'denied' ||
                                current.status === 'not-checked'
                            ) {
                                return current
                            }
                            return {
                                ...current,
                                status: 'not-checked',
                                message: sawEvent
                                    ? 'The scan stream ended without a result.'
                                    : 'No recent scan result is available for this image.',
                            }
                        })
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) {
                    setState((current) => ({
                        ...current,
                        status: 'error',
                        error: messageOf(cause),
                    }))
                }
            }
        })()

        return () => {
            controller.abort()
            stop?.()
        }
    }, [imageId, request])

    return {
        ...state,
        scanning: state.status === 'reading' || state.status === 'streaming',
        denied: state.status === 'denied',
        start,
    }
}

/**
 * The runtime's stored scans for one image, newest first.
 *
 * This is a read, not the stream: it never starts a scan. `notChecked` on the answer means the
 * runtime could not be read, which the panel must not draw as "no scans".
 */
export function useImageScanHistory(
    imageId: string,
    cursor: string | undefined,
    limit = 25
) {
    return useQuery({
        ...orpc.fleet.imageScanHistory.queryOptions({
            input: {
                query: {
                    imageId,
                    limit,
                    ...(cursor === undefined ? {} : { cursor }),
                },
            },
        }),
        refetchInterval: 30_000,
        placeholderData: keepPreviousData,
    })
}
