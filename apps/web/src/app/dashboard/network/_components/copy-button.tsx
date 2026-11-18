'use client'

import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

type CopyState = 'idle' | 'copied' | 'failed'

/**
 * Icon-only copy button for ids, addresses and hostnames.
 *
 * A denied clipboard is not a success: the control says "Copy failed" until the
 * next attempt instead of silently doing nothing. (The shared copy primitive
 * under `components/` replaces this file; until then its behaviour is honest.)
 */
export function CopyButton({
    value,
    label = 'Copy',
}: {
    value: string
    label?: string
}) {
    const [state, setState] = useState<CopyState>('idle')
    const accessibleLabel =
        state === 'copied'
            ? 'Copied'
            : state === 'failed'
              ? 'Copy failed — clipboard permission denied'
              : label

    return (
        <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            aria-label={accessibleLabel}
            title={accessibleLabel}
            onClick={() => {
                void navigator.clipboard.writeText(value).then(
                    () => {
                        setState('copied')
                        window.setTimeout(() => {
                            setState('idle')
                        }, 1500)
                    },
                    () => {
                        setState('failed')
                    }
                )
            }}
        >
            {state === 'copied' ? (
                <Check aria-hidden className="size-4" />
            ) : (
                <Copy aria-hidden
                    className={
                        state === 'failed'
                            ? 'text-destructive size-4'
                            : 'size-4'
                    }
                />
            )}
        </Button>
    )
}

/** A monospace value with its copy button. */
export function CopyableMono({
    value,
    label,
}: {
    value: string
    label?: string
}) {
    return (
        <span className="inline-flex items-center gap-1">
            <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                {value}
            </code>
            <CopyButton value={value} label={label ?? `Copy ${value}`} />
        </span>
    )
}
