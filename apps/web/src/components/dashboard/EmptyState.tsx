'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import Link from 'next/link'

import { cn } from '@/lib/utils'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** Which absence this is. The variant decides the exit, not just the copy. */
export type EmptyStateVariant = 'zero' | 'filtered' | 'first-run' | 'denied'

/**
 * Docs targets for the absences nothing the viewer can do changes. One map, so
 * the "one link to the reason" cannot rot into 48 hand-written URLs. Slugs are
 * pages that exist in `apps/doc/content/docs`.
 */
export const EMPTY_DOCS = {
    fleet: 'deployment/swarm-orchestration',
    access: 'dev/auth-access-control',
    audit: 'dev/auth-access-control',
    storage: 'docker/docker-compose',
    logs: 'deployment/services-supervised',
} as const

export type EmptyDocId = keyof typeof EMPTY_DOCS

/**
 * Absolute docs link, or `undefined` when this install has no docs host — no
 * link beats a dead one.
 */
export function emptyDocsHref(id: EmptyDocId): string | undefined {
    const base = process.env.NEXT_PUBLIC_DOC_URL
    if (base === undefined || base === '') return undefined
    return `${base.replace(/\/+$/, '')}/docs/${EMPTY_DOCS[id]}`
}

export interface EmptyStateAction {
    label: string
    /** Click handler. Navigation belongs to the caller, which knows the route. */
    onClick?: () => void
    /** Route for a navigation action. Rendered as a link; `onClick` wins when both are set. */
    href?: string
    /**
     * `false` when the viewer lacks the capability the action needs: the
     * sentence renders, never a button that cannot work (AUDIT §4.5).
     */
    can?: boolean
}

/**
 * EmptyState — one sentence (what would occupy the block), one scope clause
 * (why it is empty *here*), and exactly one action that can change the outcome
 * — or no action plus one docs link when nothing the viewer can do changes it.
 *
 * Inline typeset form on the row-1 baseline: no dashed card, no icon disc, no
 * second heading, no live region. The frame/region above owns those.
 */
export function EmptyState({
    title,
    reason,
    scope,
    action,
    docsUrl,
    docs,
    docsLabel = 'Read the docs',
    variant = 'zero',
    subject,
    onClear,
    capability,
    onRequestAccess,
    description,
    secondaryAction,
    className,
    compact = false,
}: {
    /** One sentence: what would occupy this block. */
    title?: string
    /** Why it is empty in the current scope. */
    reason?: ReactNode
    /** Scope clause appended to the reason: "on atlas-2", "in production". */
    scope?: ReactNode
    /** The one action that can change the outcome. */
    action?: EmptyStateAction
    /** When nothing the viewer can do changes it, link the reason instead. */
    docsUrl?: string
    /** Registry spelling of `docsUrl`; ignored when `docsUrl` is set. */
    docs?: EmptyDocId
    docsLabel?: string
    variant?: EmptyStateVariant
    /** Noun for the filtered variant: `No ${subject} match these filters`. */
    subject?: string
    /** Filtered variant exit. */
    onClear?: () => void
    /** Denied variant: the capability the viewer is missing. */
    capability?: string
    /** Denied variant exit. */
    onRequestAccess?: () => void
    /** Legacy alias for `reason`. Kept for the 48 existing call sites. */
    description?: ReactNode
    /** Legacy prop; no icon disc renders, accepted so old call sites compile. */
    icon?: LucideIcon
    /** Legacy quieter second action; prefer `docsUrl` for the one link. */
    secondaryAction?: EmptyStateAction
    className?: string
    compact?: boolean
}) {
    const heading =
        title ??
        (variant === 'filtered'
            ? `No ${subject ?? 'items'} match these filters`
            : variant === 'denied'
              ? "You don't have access"
              : 'Nothing here yet')

    const bodies: ReactNode[] = []
    const reasonNode = reason ?? description
    if (reasonNode) bodies.push(reasonNode)
    if (variant === 'denied' && capability) {
        bodies.push(`This needs the ${capability} capability.`)
    }

    const requested: EmptyStateAction | undefined =
        variant === 'filtered'
            ? onClear
                ? { label: 'Clear filters', onClick: onClear }
                : undefined
            : variant === 'denied'
              ? onRequestAccess
                  ? { label: 'Request access', onClick: onRequestAccess }
                  : action
              : action

    const primary = requested?.can === false ? undefined : requested
    const isLinkStyle = variant === 'filtered' || variant === 'denied'
    const quiet = secondaryAction?.can === false ? undefined : secondaryAction
    const docsHref = docsUrl ?? (docs ? emptyDocsHref(docs) : undefined)

    return (
        <div
            className={cn(
                'flex flex-col items-start gap-1 text-left',
                compact ? 'py-2' : 'py-6',
                className
            )}
        >
            <p className="text-foreground text-sm font-medium">{heading}</p>
            {bodies.length > 0 || scope ? (
                <p className="text-muted-foreground max-w-prose text-sm">
                    {bodies.map((body, index) => (
                        <span key={index}>
                            {index > 0 ? ' ' : null}
                            {body}
                        </span>
                    ))}
                    {scope ? (
                        <>
                            {bodies.length > 0 ? ' ' : null}
                            <span>{scope}</span>
                        </>
                    ) : null}
                </p>
            ) : null}
            {primary || quiet || docsHref ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {primary ? (
                        primary.href ? (
                            <Link
                                href={primary.href}
                                className="text-foreground text-sm font-medium underline underline-offset-4"
                            >
                                {primary.label}
                            </Link>
                        ) : (
                            <Button
                                variant={isLinkStyle ? 'link' : 'default'}
                                size="sm"
                                className={
                                    isLinkStyle ? 'h-auto p-0' : undefined
                                }
                                onClick={primary.onClick}
                            >
                                {primary.label}
                            </Button>
                        )
                    ) : null}
                    {docsHref ? (
                        <a
                            href={docsHref}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
                        >
                            {docsLabel}
                        </a>
                    ) : quiet ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-auto p-0"
                            onClick={quiet.onClick}
                        >
                            {quiet.label}
                        </Button>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}

/**
 * FilteredEmptyState — a list that HAS data but everything is filtered out.
 * Kept as the legacy shape; it now delegates to `EmptyState variant="filtered"`
 * so both spellings render the same block and only one owns the geometry.
 */
export function FilteredEmptyState({
    onClear,
    label = 'Nothing matches the current filters.',
    className,
}: {
    onClear?: () => void
    label?: string
    className?: string
}) {
    return (
        <EmptyState
            variant="filtered"
            title={label}
            onClear={onClear}
            className={className}
            compact
        />
    )
}
