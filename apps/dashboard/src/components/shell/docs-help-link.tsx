'use client'

import { BookOpen } from 'lucide-react'
import { usePathname } from 'next/navigation'

import { Button, IconButton } from '@deployer/ui/dashboard'

import {
    resolveContextualDocs,
    resolveDocsHomeHref,
} from '@/lib/docs/contextual-docs'
import { DOCS_HELP_COPY } from '@/lib/docs/docs-copy'
import { AppLink } from '@/lib/nav/app-link'

/**
 * Contextual "Documentation" link for the current dashboard screen.
 *
 * Renders nothing when the route has no docs mapping or the docs site base URL
 * is not configured: a missing link beats a dead or guessed one. `baseUrl` is
 * passed by the shell from the app config boundary (it never reads `process.env`
 * here). The docs site is a static export, so the href carries its trailing slash.
 */
export function DocsHelpLink({
    baseUrl,
    pathname,
    className,
}: {
    baseUrl?: string | null
    pathname?: string
    className?: string
}) {
    const currentPathname = usePathname()
    const resolved = resolveContextualDocs(pathname ?? currentPathname, baseUrl)
    if (resolved.state !== 'ready') return null

    return (
        <Button variant="quiet" size="sm" asChild className={className}>
            <AppLink
                href={resolved.href}
                target="_blank"
                rel="noreferrer"
                aria-label={DOCS_HELP_COPY.contextualAriaLabel}
            >
                <BookOpen aria-hidden />
                <span>{DOCS_HELP_COPY.contextualLabel}</span>
            </AppLink>
        </Button>
    )
}

/**
 * Shell header entry to the docs portal home. Renders nothing unless the docs
 * site base URL is configured; the same URL resolver and trailing-slash rule
 * as the contextual link.
 */
export function ShellDocsLink({
    baseUrl,
    className,
}: {
    baseUrl?: string | null
    className?: string
}) {
    const href = resolveDocsHomeHref(baseUrl)
    if (href === null) return null

    return (
        <IconButton
            aria-label={DOCS_HELP_COPY.shellAriaLabel}
            asChild
            className={className}
        >
            <AppLink href={href} target="_blank" rel="noreferrer">
                <BookOpen aria-hidden />
            </AppLink>
        </IconButton>
    )
}
