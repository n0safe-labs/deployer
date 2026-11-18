import { cn } from '@/lib/utils'

/**
 * When a configuration row takes effect (wave-4/09 §3). Text, never colour-only:
 * `● now` is read by an `apps/api` consumer without a deploy, `◐ next deploy`
 * only by the deployment path, `○ inert` by nothing.
 */
export type ConfigEffect = 'now' | 'next-deploy' | 'inert'

const EFFECTS: Record<ConfigEffect, { glyph: string; label: string }> = {
    now: { glyph: '●', label: 'now' },
    'next-deploy': { glyph: '◐', label: 'next deploy' },
    inert: { glyph: '○', label: 'inert' },
}

export function EffectTag({
    effect,
    reason,
    className,
}: {
    effect: ConfigEffect
    /** Why a row is inert, or what reads it. Shown on hover. */
    reason?: string
    className?: string
}) {
    const { glyph, label } = EFFECTS[effect]
    return (
        <span
            className={cn(
                'text-muted-foreground inline-flex items-center gap-1 font-mono text-xs font-normal',
                className
            )}
            title={reason}
        >
            <span aria-hidden="true">{glyph}</span>
            {label}
        </span>
    )
}
