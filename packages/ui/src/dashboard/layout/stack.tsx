import { cn } from '../lib/cn'

import type { ComponentProps } from 'react'

/** Gap steps on the 8px grid (4, 8, 12, 16, 24, 32). Static classes, so Tailwind can see them. */
const GAP = {
    1: 'gap-1',
    2: 'gap-2',
    3: 'gap-3',
    4: 'gap-4',
    6: 'gap-6',
    8: 'gap-8',
} as const

export type Gap = keyof typeof GAP

/** Children stacked vertically with a fixed gap: `<Stack gap={4}>`. */
export function Stack({
    gap = 4,
    className,
    ...props
}: ComponentProps<'div'> & { gap?: Gap }) {
    return (
        <div className={cn('flex flex-col', GAP[gap], className)} {...props} />
    )
}

/** Children in a row that wraps (buttons, filters, chips), centred on the cross axis. */
export function Cluster({
    gap = 2,
    className,
    ...props
}: ComponentProps<'div'> & { gap?: Gap }) {
    return (
        <div
            className={cn('flex flex-wrap items-center', GAP[gap], className)}
            {...props}
        />
    )
}

const COLS = {
    1: 'grid-cols-1',
    2: 'grid-cols-1 sm:grid-cols-2',
    3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
    4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
} as const

/** A responsive grid: one column on a phone, up to `cols` on a desktop. */
export function Grid({
    cols = 2,
    gap = 4,
    className,
    ...props
}: ComponentProps<'div'> & { cols?: keyof typeof COLS; gap?: Gap }) {
    return (
        <div
            className={cn('grid items-start', COLS[cols], GAP[gap], className)}
            {...props}
        />
    )
}
