'use client'

import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { notify } from '../feedback/toast/toast'
import { IconButton } from '../input/icon-button'
import { copyText } from '../lib/clipboard'

/**
 * Copies `value` to the clipboard. The icon turns into a check for 1.5 seconds and a hidden
 * live region says "Copied" to screen readers. `label` names what is copied ("release id").
 */
export function CopyButton({
    value,
    label = 'value',
    className,
}: {
    value: string
    label?: string
    className?: string
}) {
    const [copied, setCopied] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    async function copy() {
        const ok = await copyText(value)
        if (!ok) {
            notify.failure(
                `Copy ${label}`,
                'The browser blocked clipboard access.'
            )
            return
        }
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
            setCopied(false)
        }, 1500)
    }

    return (
        <>
            <IconButton
                aria-label={`Copy ${label}`}
                size="sm"
                className={className}
                onClick={() => {
                    void copy()
                }}
            >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            </IconButton>
            <span role="status" className="sr-only">
                {copied ? 'Copied' : ''}
            </span>
        </>
    )
}
