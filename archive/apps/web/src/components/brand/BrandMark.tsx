import { Hexagon } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * BrandMark — the one product mark (wave-3/32 §2.5, D7).
 *
 * A neutral geometric tile, not a Lucide status glyph: `Rocket` means "deploying"
 * in a status badge, so it cannot also mean "Deployer". The glyph is decorative
 * and always sits inside a labelled lockup or link.
 */
export function BrandMark({ className }: { className?: string }) {
    return (
        <span
            className={cn(
                'bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg',
                className
            )}
        >
            <Hexagon aria-hidden className="size-4" />
        </span>
    )
}

/** One brand lockup: the mark plus the product name and an optional tagline. */
export function BrandLockup({
    tagline,
    className,
}: {
    tagline?: string
    className?: string
}) {
    return (
        <span className={cn('flex items-center gap-2', className)}>
            <BrandMark />
            <span className="flex min-w-0 flex-col gap-0.5 leading-none">
                <span className="truncate font-semibold">Deployer</span>
                {tagline ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {tagline}
                    </span>
                ) : null}
            </span>
        </span>
    )
}
