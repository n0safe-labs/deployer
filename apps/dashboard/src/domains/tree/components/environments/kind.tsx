import { Circle, Rocket, type LucideIcon } from 'lucide-react'

import { cn } from '@deployer/ui/dashboard'

import { tierOf, type EnvKind, type EnvTier } from '../../core/types'

/** One glyph and one word per tier: a rocket for production, a plain dot for everything else. */
export const TIER_GLYPH: Record<EnvTier, LucideIcon> = {
    production: Rocket,
    other: Circle,
}

export const TIER_LABEL: Record<EnvTier, string> = {
    production: 'Production',
    other: 'Other',
}

/** For callers that still hold a stored kind: it maps to its tier. */
export const KIND_GLYPH: Record<EnvKind, LucideIcon> = {
    production: TIER_GLYPH.production,
    staging: TIER_GLYPH.other,
    development: TIER_GLYPH.other,
    custom: TIER_GLYPH.other,
}

export function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/** The tier of an environment as a glyph and a word, never colour alone. */
export function TierMark({
    tier,
    className,
}: {
    tier: EnvTier
    className?: string
}) {
    const Glyph = TIER_GLYPH[tier]
    return (
        <span
            className={cn(
                'text-muted-foreground inline-flex items-center gap-1 text-xs',
                className
            )}
        >
            <Glyph aria-hidden className="size-3.5" />
            {TIER_LABEL[tier]}
        </span>
    )
}

/** Same as `TierMark`, from a stored kind. */
export function KindMark({
    kind,
    className,
}: {
    kind: EnvKind
    className?: string
}) {
    return <TierMark tier={tierOf(kind)} className={className} />
}
