'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { useFleetImages } from '@/domains/fleet/hooks'
import { useStore } from '@/mocks/store'
import { useMockQuery } from '@/mocks/use-mock'

import { notify } from '@deployer/ui/dashboard'

import { defaultScannedAt, scanFor, scanStore } from './mock-data'

/**
 * Hooks left in the swarm domain: the image-scan panel only. Services, networks and events now
 * read `orpc.fleet.swarm*` (see `domains/fleet/swarm-hooks.ts`); their sample builders are gone.
 */

/** The real image with this id, from the real image list (the 200 newest). */
export function useFleetImage(imageId: string) {
    const query = useFleetImages({ q: '', limit: 200, offset: 0 })
    const image = query.data?.items.find((item) => item.id === imageId)
    return { query, image }
}

export function useImageScan(imageId: string) {
    const state = useStore(scanStore)
    return useMockQuery(['swarm', 'scan', imageId, String(state.rev)], () => ({
        ...scanFor(imageId),
        scannedAt: scanStore.get().scannedAt[imageId] ?? defaultScannedAt(imageId),
    }))
}

/** Runs a scan that takes about four seconds, reporting 0..100 as it goes. */
export function useScanNow(imageId: string) {
    const [progress, setProgress] = useState<number | null>(null)
    const timer = useRef<number | null>(null)

    useEffect(
        () => () => {
            if (timer.current !== null) window.clearInterval(timer.current)
        },
        []
    )

    const start = useCallback(() => {
        if (timer.current !== null) return
        setProgress(0)
        let value = 0
        timer.current = window.setInterval(() => {
            value = Math.min(100, value + (value < 60 ? 7 : 4))
            setProgress(value)
            if (value >= 100 && timer.current !== null) {
                window.clearInterval(timer.current)
                timer.current = null
                scanStore.update((state) => ({
                    rev: state.rev + 1,
                    scannedAt: { ...state.scannedAt, [imageId]: Date.now() },
                }))
                setProgress(null)
                notify.success('Scan finished', 'The findings below are from this scan.')
            }
        }, 250)
    }, [imageId])

    return { progress, scanning: progress !== null, start }
}
