'use client'

import { ScanSearch } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

interface ImageDetailActionsProps {
    canRescan: boolean
    onRescan: () => void
}

/** Labelled actions: text shows from `sm` up, below that the icon keeps an accessible name. */
export function ImageDetailActions({
    canRescan,
    onRescan,
}: ImageDetailActionsProps) {
    if (!canRescan) return null

    return (
        <div
            role="toolbar"
            aria-label="Image actions"
            className="flex flex-wrap items-center gap-1"
        >
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5"
                onClick={onRescan}
                aria-label="Rescan image"
            >
                <ScanSearch aria-hidden className="h-3.5 w-3.5" />
                <span className="max-sm:sr-only">Rescan</span>
            </Button>
        </div>
    )
}
