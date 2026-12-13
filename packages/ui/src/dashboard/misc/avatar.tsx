'use client'

import { Avatar as AvatarPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'
import { initials } from '../lib/format/format'

const SIZE = {
    sm: 'size-6 text-xs',
    md: 'size-8 text-sm',
    lg: 'size-10 text-base',
} as const

/**
 * A person, as initials (or their picture when `src` loads). The name is the accessible label,
 * so pass the person's name or email, not a decorative string.
 */
export function Avatar({
    name,
    src,
    size = 'md',
    className,
}: {
    name: string
    src?: string
    size?: keyof typeof SIZE
    className?: string
}) {
    return (
        <AvatarPrimitive.Root
            role="img"
            aria-label={name}
            title={name}
            className={cn(
                'bg-muted text-foreground relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg font-medium select-none',
                SIZE[size],
                className
            )}
        >
            {src ? (
                <AvatarPrimitive.Image
                    src={src}
                    alt=""
                    className="size-full object-cover"
                />
            ) : null}
            <AvatarPrimitive.Fallback aria-hidden>
                {initials(name)}
            </AvatarPrimitive.Fallback>
        </AvatarPrimitive.Root>
    )
}
