'use client'

import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

/** Icon button that copies `value`. Every id shown in mono gets one. */
export function CopyButton({
    value,
    label,
    className,
}: {
    value: string
    label: string
    className?: string
}) {
    const [copied, setCopied] = useState(false)
    return (
        <Button
            type="button"
            variant="ghost"
            size="icon"
            className={className ?? 'size-6'}
            aria-label={copied ? 'Copied' : label}
            title={copied ? 'Copied' : label}
            onClick={() => {
                void navigator.clipboard.writeText(value).then(() => {
                    setCopied(true)
                    window.setTimeout(() => {
                        setCopied(false)
                    }, 1500)
                })
            }}
        >
            {copied ? (
                <Check aria-hidden className="size-4" />
            ) : (
                <Copy aria-hidden className="size-4" />
            )}
        </Button>
    )
}

/** Short mono id + copy button. */
export function IdChip({
    id,
    label = 'Copy id',
    chars = 8,
}: {
    id: string
    label?: string
    chars?: number
}) {
    return (
        <span className="inline-flex items-center gap-0.5">
            <code
                className="text-muted-foreground font-mono text-xs"
                title={id}
            >
                {id.slice(0, chars)}
            </code>
            <CopyButton value={id} label={label} />
        </span>
    )
}
