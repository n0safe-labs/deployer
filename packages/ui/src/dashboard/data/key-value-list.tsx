import { cn } from '../lib/cn'

import { MonoId } from './mono-id'

import type { ReactNode } from 'react'

export interface KeyValueItem {
    label: string
    /** `null`, `undefined` or `''` shows the `empty` text, never a blank. */
    value: ReactNode
    /** Render a string value as a copyable monospace id. */
    mono?: boolean
    /** Skip this row (a field that does not apply). */
    hidden?: boolean
}

/**
 * Facts about one thing, as a definition list: label left, value right (stacked on a phone).
 * Hairline rules between rows. Use inside a `padded` Panel or a Section.
 *
 * ```tsx
 * <KeyValueList items={[{ label: 'Release', value: run.id, mono: true }, { label: 'Started', value: <Time value={run.startedAt} /> }]} />
 * ```
 */
export function KeyValueList({
    items,
    empty = '—',
    className,
}: {
    items: readonly KeyValueItem[]
    empty?: string
    className?: string
}) {
    return (
        <dl className={cn('divide-border divide-y', className)}>
            {items
                .filter((item) => item.hidden !== true)
                .map((item) => {
                    const missing =
                        item.value === null ||
                        item.value === undefined ||
                        item.value === ''
                    return (
                        <div
                            key={item.label}
                            className="grid gap-0.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] sm:gap-4"
                        >
                            <dt className="text-muted-foreground">
                                {item.label}
                            </dt>
                            <dd className="min-w-0 break-words">
                                {missing ? (
                                    <span className="text-muted-foreground">
                                        {empty}
                                    </span>
                                ) : item.mono &&
                                  typeof item.value === 'string' ? (
                                    <MonoId
                                        value={item.value}
                                        label={item.label.toLowerCase()}
                                    />
                                ) : (
                                    item.value
                                )}
                            </dd>
                        </div>
                    )
                })}
        </dl>
    )
}
