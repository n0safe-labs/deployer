import { PageHeader } from '@/components/dashboard'
import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * PublicShell — the one frame for every surface a person sees without a console
 * (wave-3/32 §2): sign in, invite, device approval, the appliance console, the
 * 404 and the setup report.
 *
 * One column, one `main`, one `h1`, one exit. The wordmark is text, not a status
 * glyph; the surface is a hairline, not a card (wave-3/REWORK §1). Nothing here
 * is a live region — the page's own state speaks.
 *
 * Server-renderable on purpose: it owns no hooks, so a server page (404, setup
 * report fallback) and a client view mount the identical landmark and header.
 */
export interface PublicShellProps {
    /** Uppercase micro-label above the title. */
    eyebrow?: ReactNode
    /** The single `h1`. */
    title: ReactNode
    /** One sentence: why this gate exists. */
    description?: ReactNode
    /** At most a primary action and one quiet alternative. */
    actions?: ReactNode
    /**
     * `gate` is the 26rem ceremony column (sign in, invite, device, 404).
     * `report` is the 42rem ledger column (setup report, appliance console).
     */
    width?: 'gate' | 'report'
    /** One line after the hairline — install identity, a fact, a link. */
    footer?: ReactNode
    children?: ReactNode
}

export function PublicShell({
    eyebrow,
    title,
    description,
    actions,
    width = 'gate',
    footer,
    children,
}: PublicShellProps) {
    return (
        <div className="flex min-h-dvh flex-col items-center px-6 pt-[12vh] pb-10 max-md:pt-10">
            <a
                href="#main-content"
                className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:absolute focus:top-3 focus:left-3"
            >
                Skip to main content
            </a>

            <div
                className={cn(
                    'w-full',
                    width === 'gate' ? 'max-w-[26rem]' : 'max-w-2xl'
                )}
            >
                <p className="font-display mb-8 text-base font-semibold tracking-tight">
                    Deployer
                </p>

                <main id="main-content" tabIndex={-1} className="outline-none">
                    <PageHeader
                        eyebrow={eyebrow}
                        title={title}
                        description={description}
                        actions={actions}
                    />

                    {children ? (
                        <div className="mt-6 space-y-6">{children}</div>
                    ) : null}

                    {footer ? (
                        <div className="border-border/60 text-muted-foreground mt-6 border-t pt-4 text-xs">
                            {footer}
                        </div>
                    ) : null}
                </main>
            </div>
        </div>
    )
}
