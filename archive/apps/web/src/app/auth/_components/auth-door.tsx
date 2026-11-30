'use client'

import * as React from 'react'

/**
 * The auth door shell (AUTH §1).
 *
 * A door, not a lobby: a 380 px column top-aligned at 12 vh, a hairline strip
 * with the host, one eyebrow, one h1 and one slot. Never vertically centred —
 * centring slides the whole form when an alert appears.
 *
 * The `<main id="main-content">` landmark stays in `app/auth/layout.tsx`, so
 * every auth route has exactly one landmark and one h1 without owning either.
 */
export function AuthDoor({
    eyebrow,
    title,
    description,
    footer,
    children,
}: {
    eyebrow: string
    title: string
    description?: React.ReactNode
    footer?: React.ReactNode
    children: React.ReactNode
}) {
    return (
        <div className="mx-auto w-full max-w-[380px] px-4 pt-[12vh] pb-16 sm:px-0">
            <AuthStrip />
            <div className="mt-6">
                <p className="text-muted-foreground font-mono text-[11px] tracking-[0.08em] uppercase">
                    {eyebrow}
                </p>
                <h1 className="text-foreground mt-1 text-[1.75rem] leading-[1.15] tracking-tight [font-weight:560]">
                    {title}
                </h1>
                {description ? (
                    <p className="text-muted-foreground mt-2 text-sm">
                        {description}
                    </p>
                ) : null}
            </div>
            <div className="mt-8 space-y-5">{children}</div>
            {footer ? (
                <div className="border-border/60 text-muted-foreground mt-8 space-y-1 border-t pt-4 text-xs">
                    {footer}
                </div>
            ) : null}
        </div>
    )
}

/**
 * Strip: product name + host, hairline under. The host is read through an
 * external-store snapshot because the server cannot know it; nothing else is
 * invented here — there is no version or liveness constant this surface can
 * resolve.
 */
const subscribeNoop = (): (() => void) => () => undefined

function AuthStrip() {
    const host = React.useSyncExternalStore(
        subscribeNoop,
        () => window.location.host,
        () => ''
    )
    return (
        <div className="border-border/60 text-muted-foreground flex items-baseline justify-between border-b pb-2 font-mono text-[11px]">
            <span className="text-foreground">deployer</span>
            <span>{host}</span>
        </div>
    )
}

/** Hairline + tiny word, between the passkey control and the password form. */
export function AuthOr() {
    return (
        <div className="text-muted-foreground flex items-center gap-3 text-[11px] tracking-[0.08em] uppercase">
            <span className="bg-border/60 h-px flex-1" aria-hidden />
            or
            <span className="bg-border/60 h-px flex-1" aria-hidden />
        </div>
    )
}
