import type { ReactNode } from 'react'

import ModeToggle from '@n0safe-labs/ui/components/shadcn/mode-toggle'

/**
 * The frame of the setup page: chassis background, a slim brand bar, and one
 * centred column for the content.
 *
 * WHY THE PAGE OWNS IT: the setup route renders with `layout: null` (see
 * `wizard-page.controller.ts`), so the SSR layout system supplies no chrome. The
 * frame therefore has to be part of the page itself — rendered identically by
 * the server and the client, which keeps hydration consistent without touching
 * the layout machinery. `layout.tsx` re-exports this same shell, so the two can
 * never drift.
 *
 * The column is at least as tall as the viewport, and `main` scrolls when the
 * content (a long preflight list, or a screen shorter than the wizard's minimum
 * height) needs more room, so nothing is ever clipped. The wizard card has its
 * own fixed height, so it never changes size between steps.
 */
export function SetupShell({ children }: { children: ReactNode }) {
    return (
        <div className="setup-chassis bg-background text-foreground flex h-dvh flex-col overflow-hidden antialiased">
            <header className="border-border bg-card/60 shrink-0 border-b backdrop-blur">
                <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3 md:px-6">
                    <div className="flex items-center gap-2.5 text-sm font-semibold">
                        <span
                            aria-hidden="true"
                            className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-md text-xs"
                        >
                            ◆
                        </span>
                        <span>Deployer Platform</span>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="text-muted-foreground hidden font-mono text-[10px] tracking-[0.18em] uppercase sm:inline">
                            First-run setup
                        </span>
                        <ModeToggle />
                    </div>
                </div>
            </header>
            <main className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-6 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:px-6 md:py-8">
                    {children}
                </div>
            </main>
        </div>
    )
}
