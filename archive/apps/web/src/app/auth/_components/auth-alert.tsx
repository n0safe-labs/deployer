'use client'

import * as React from 'react'

import { authErrorCopy, authSupportLine } from '../_utils/copy'

/**
 * The one alert an auth surface may own (AUDIT §4.5).
 *
 * Copy comes from `_utils/copy.ts` keyed by code; the raw server sentence is
 * deliberately not printed, because the same failure was worded differently
 * depending on which page caught it. `detail` exists for a surface-specific
 * consequence (the verify page's mail-transport sentence) without forking the
 * table. It takes focus on appear and gives it back to the form on the next
 * keystroke (the field keeps focus after the click that submitted).
 */
export function AuthAlert({
    code,
    detail,
}: {
    code: string | null
    detail?: React.ReactNode
}) {
    const ref = React.useRef<HTMLDivElement>(null)
    const [copied, setCopied] = React.useState(false)

    React.useEffect(() => {
        if (code !== null) ref.current?.focus()
    }, [code])

    if (code === null) return null
    const copy = authErrorCopy(code)

    const copySupportLine = () => {
        const line = authSupportLine(code)
        void navigator.clipboard
            .writeText(line)
            .then(() => {
                setCopied(true)
                window.setTimeout(() => {
                    setCopied(false)
                }, 1500)
            })
            .catch(() => undefined)
    }

    return (
        <div
            ref={ref}
            role="alert"
            tabIndex={-1}
            className="border-destructive/50 bg-destructive/5 rounded-md border px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
            <p className="text-destructive font-medium">{copy.title}</p>
            <p className="text-muted-foreground mt-1 text-[13px]">
                {copy.consequence} {copy.action}
            </p>
            {detail ? (
                <p className="text-muted-foreground mt-1 text-[13px]">
                    {detail}
                </p>
            ) : null}
            <button
                type="button"
                onClick={copySupportLine}
                className="text-muted-foreground hover:text-foreground mt-2 font-mono text-[11px] underline-offset-2 hover:underline"
            >
                {copied ? 'Copied' : `Copy support line · ${code}`}
            </button>
        </div>
    )
}
