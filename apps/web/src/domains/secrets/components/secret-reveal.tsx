'use client'

import { Eye, EyeOff, Fingerprint } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { formatAbsolute } from '@/lib/format/time'
import { cn } from '@/lib/utils'

import { useSecretStepUp } from '../step-up'

/**
 * A revealed value hides itself again after this long. A screenshot is one tap
 * and a shoulder is one glance; thirty seconds is enough to read a value aloud
 * and too little to walk away with it on screen.
 */
const SHOWN_FOR_MS = 30_000

export interface SecretRevealProps {
    readonly value: string
    /** The toggle's accessible name: `Reveal <label>`. */
    readonly label: string
    /**
     * Leading characters kept legible while masked, for recognition: the
     * origin of a link, the `dk_…` prefix of a key. `0` masks everything.
     * Never the tail — the tail of a token is part of the secret.
     */
    readonly preview?: number
    /**
     * A capability refusal the caller already resolved (`secret:reveal` for a
     * service value). When set, no ceremony is offered: the account does not
     * hold the capability at all, so the value stays hidden.
     */
    readonly deniedReason?: string | null
    readonly className?: string
}

function maskOf(value: string, preview: number): string {
    if (value === '') return '—'
    if (preview > 0) {
        const head = value.slice(0, Math.min(preview, 12))
        return `${head}${'•'.repeat(8)}`
    }
    return '•'.repeat(Math.min(Math.max(value.length, 8), 16))
}

/**
 * The one masked-value renderer (`N1`, defect D6/D7/D13/D14).
 *
 * Masked by default; `Reveal` asks for a passkey step-up in place, because a
 * stored value must not become visible to whoever is holding a stolen session.
 * There is deliberately no "reveal all": a page-level toggle hands the whole
 * page to a single click, which is what D13 counted.
 *
 * Not a login form: the value is already in memory, so the gate protects the
 * rendering, and the server still refuses any read that carries the value.
 */
export function SecretReveal({
    value,
    label,
    preview = 0,
    deniedReason = null,
    className,
}: SecretRevealProps) {
    const stepUp = useSecretStepUp()
    const [revealed, setRevealed] = useState(false)
    const [refusal, setRefusal] = useState<string | null>(null)

    useEffect(() => {
        if (!revealed) return
        const timer = window.setTimeout(() => {
            setRevealed(false)
        }, SHOWN_FOR_MS)
        return () => {
            window.clearTimeout(timer)
        }
    }, [revealed, value])

    const toggle = async () => {
        setRefusal(null)
        if (revealed) {
            setRevealed(false)
            return
        }
        if (deniedReason !== null) {
            setRefusal(deniedReason)
            return
        }
        if (stepUp.open) {
            setRevealed(true)
            return
        }
        const result = await stepUp.verify()
        if (result.ok) {
            setRevealed(true)
            return
        }
        setRefusal(result.reason)
    }

    const windowLabel =
        stepUp.expiresAt === null ? null : formatAbsolute(stepUp.expiresAt)

    return (
        <div className={cn('min-w-0 space-y-1', className)}>
            <div className="flex min-w-0 items-center gap-2">
                <code
                    aria-live="polite"
                    className="min-w-0 flex-1 truncate font-mono text-xs break-all whitespace-pre-wrap"
                >
                    {revealed ? value : maskOf(value, preview)}
                </code>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={revealed}
                    aria-label={`${revealed ? 'Hide' : 'Reveal'} ${label}`}
                    disabled={stepUp.pending || stepUp.isLoading}
                    onClick={() => {
                        void toggle()
                    }}
                >
                    {revealed ? (
                        <EyeOff aria-hidden className="size-4" />
                    ) : (
                        <Eye aria-hidden className="size-4" />
                    )}
                </Button>
            </div>
            {refusal === null ? null : (
                <p role="alert" className="text-destructive text-xs">
                    {refusal}
                </p>
            )}
            {stepUp.isLoading ? null : deniedReason !== null ? (
                <p className="text-muted-foreground flex items-center gap-1 text-xs">
                    <Fingerprint aria-hidden className="size-3" />
                    {deniedReason}
                </p>
            ) : stepUp.open && windowLabel !== null ? (
                <p className="text-muted-foreground flex items-center gap-1 text-xs">
                    <Fingerprint aria-hidden className="size-3" />
                    Verified until {windowLabel}
                </p>
            ) : (
                <p className="text-muted-foreground flex items-center gap-1 text-xs">
                    <Fingerprint aria-hidden className="size-3" />
                    Revealing needs a passkey verification.
                </p>
            )}
        </div>
    )
}
