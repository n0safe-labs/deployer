/**
 * `Status` — the one status renderer.
 *
 * Callers pass the raw contract value and the model it belongs to; the word,
 * tone, dot and motion come from `./vocabulary`. A caller never passes a
 * pre-mapped word or a colour.
 *
 *   <Status model="deployment" value="cancelled" />          // badge, idle
 *   <Status model="nodePresence" value="stale" form="dot" /> // 8 px lamp
 *   <Status model="containerHealth" value="none" form="inline" />
 *
 * A value the vocabulary does not know renders its raw token in mono, `idle`,
 * with `data-unmapped` — never the word "Unknown".
 */

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { cn } from '@/lib/utils'

import {
    lookupStatus,
    type StatusModel,
    type StatusTone,
    type StatusValue,
} from './vocabulary'

const TONE_TEXT: Record<StatusTone, string> = {
    ok: 'text-status-live',
    warn: 'text-status-pending',
    err: 'text-status-danger',
    busy: 'text-status-busy',
    idle: 'text-status-idle',
}

const TONE_FILL: Record<StatusTone, string> = {
    ok: 'bg-status-live',
    warn: 'bg-status-pending',
    err: 'bg-status-danger',
    busy: 'bg-status-busy',
    idle: 'bg-status-idle',
}

const TONE_VARIANT = {
    ok: 'success',
    warn: 'warning',
    err: 'destructive',
    busy: 'info',
    idle: 'secondary',
} as const

/**
 * 8 px lamp, never larger. Labelled only when it is the sole signal (`form="dot"`);
 * otherwise it is decoration and hidden from assistive technology.
 */
function StatusDotMark({
    tone,
    pulse,
    label,
}: {
    tone: StatusTone
    pulse: boolean
    label?: string
}) {
    return (
        <span
            className="relative inline-flex size-2 shrink-0"
            role={label ? 'img' : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        >
            {pulse ? (
                <span
                    className={cn(
                        'absolute inline-flex size-full animate-ping rounded-full opacity-60 [animation-duration:2s] motion-reduce:animate-none',
                        TONE_FILL[tone]
                    )}
                />
            ) : null}
            <span
                className={cn(
                    'relative inline-flex size-2 rounded-full',
                    TONE_FILL[tone]
                )}
            />
        </span>
    )
}

export interface StatusProps<M extends StatusModel> {
    model: M
    /** Raw contract value, never a display word. */
    value: StatusValue<M>
    form?: 'dot' | 'badge' | 'inline'
    size?: 'sm' | 'md'
    className?: string
    /** Evidence for the state (e.g. "last seen 3 min ago"). */
    title?: string
}

export function Status<M extends StatusModel>({
    model,
    value,
    form = 'badge',
    size = 'md',
    className,
    title,
}: StatusProps<M>) {
    const resolved = lookupStatus(model, value)
    const pulsing = resolved.tone === 'busy'

    if (form === 'dot') {
        return (
            <StatusDotMark
                tone={resolved.tone}
                pulse={pulsing}
                label={resolved.word}
            />
        )
    }

    const word = (
        <span className={cn(resolved.unmapped && 'font-mono')}>
            {resolved.word}
        </span>
    )

    if (form === 'inline') {
        return (
            <span
                data-tone={resolved.tone}
                data-unmapped={resolved.unmapped ? '' : undefined}
                title={title}
                className={cn(
                    'inline-flex items-center gap-1.5',
                    size === 'sm' ? 'text-xs' : 'text-sm',
                    TONE_TEXT[resolved.tone],
                    className
                )}
            >
                <StatusDotMark tone={resolved.tone} pulse={pulsing} />
                {word}
            </span>
        )
    }

    return (
        <Badge
            variant={resolved.unmapped ? 'outline' : TONE_VARIANT[resolved.tone]}
            data-tone={resolved.tone}
            data-unmapped={resolved.unmapped ? '' : undefined}
            title={title}
            className={cn(
                'gap-1',
                size === 'sm' && 'h-5 px-2',
                resolved.unmapped && 'border-dashed',
                className
            )}
        >
            <StatusDotMark tone={resolved.tone} pulse={pulsing} />
            {word}
        </Badge>
    )
}
