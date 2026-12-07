import { cn } from '../lib/cn'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * An empty list says what it would hold and offers the next action. Left-aligned, no
 * illustration: the sentence and the button are the content.
 *
 * ```tsx
 * <EmptyState title="No projects yet" hint="A project groups services…" action={<Button>New project</Button>} />
 * ```
 */
export function EmptyState({
    title,
    hint,
    action,
    icon: Icon,
    className,
}: {
    title: string
    hint?: string
    action?: ReactNode
    icon?: LucideIcon
    className?: string
}) {
    return (
        <div
            className={cn(
                'flex flex-col items-start gap-1 px-4 py-8',
                className
            )}
        >
            {Icon ? (
                <Icon
                    aria-hidden
                    className="text-muted-foreground mb-2 size-5"
                />
            ) : null}
            <p className="font-medium">{title}</p>
            {hint ? (
                <p className="text-muted-foreground max-w-prose">{hint}</p>
            ) : null}
            {action ? <div className="mt-3">{action}</div> : null}
        </div>
    )
}
