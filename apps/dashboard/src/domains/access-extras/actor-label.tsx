'use client'

import { cn, MonoId } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { useActorNames } from './hooks'

import type { ActorInput, ActorView } from './model'

/**
 * A person (or system) as a name, with their email under it when asked. The pure view: pass it
 * what `useActorNames().resolve(...)` returned, so a table resolves once, not once per row.
 */
export function ActorLabelView({
    view,
    showEmail = false,
    className,
}: {
    view: ActorView
    showEmail?: boolean
    className?: string
}) {
    return (
        <span className={cn('inline-flex min-w-0 flex-col', className)}>
            {view.href === null ? (
                <span className="truncate">{view.label}</span>
            ) : (
                <AppLink href={view.href} className="truncate hover:underline">
                    {view.label}
                </AppLink>
            )}
            {showEmail && view.email !== null ? (
                <span className="text-muted-foreground truncate text-xs">
                    {view.email}
                </span>
            ) : null}
        </span>
    )
}

/**
 * Self-contained version for a single place (a header, a detail): looks the actor up in the real
 * people list itself. In a table, prefer `ActorLabelView` with one `useActorNames()` above it.
 */
export function ActorLabel({
    actor,
    showEmail = false,
    showId = false,
    className,
}: {
    actor: ActorInput
    showEmail?: boolean
    /** Add the short id after the name, for people who need to match it elsewhere. */
    showId?: boolean
    className?: string
}) {
    const names = useActorNames()
    const view = names.resolve(actor)
    return (
        <span className="inline-flex items-center gap-2">
            <ActorLabelView
                view={view}
                showEmail={showEmail}
                {...(className === undefined ? {} : { className })}
            />
            {showId && actor.id !== null ? (
                <MonoId value={actor.id} short />
            ) : null}
        </span>
    )
}
