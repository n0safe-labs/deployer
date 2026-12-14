'use client'

import { cn, Logo } from '@deployer/ui/dashboard'

import { STEP_LABEL } from '@/lib/setup/machine/machine'

import { RouteProvider, useRoute } from './route-context'
import { ThemeToggle } from './theme-toggle'

import type { ReactNode } from 'react'

/**
 * The frame of the setup page.
 *
 * From `lg` up it is two panes. On the left, a sign: the wordmark, one tall line of condensed type,
 * and the install drawn as a ROUTE. The route is the memorable thing on this page and it is also
 * information: each step is a station on one hairline, finished ones filled, the current one set
 * large, the ones ahead hollow. On the right, the step itself, straight on the page (no card
 * inside a card), in a column that keeps a form line readable.
 *
 * Below `lg` there is no room for a sign, so the same facts collapse into a slim header and the
 * wizard's own "Step N of M" bar.
 */
export function SetupShell({ children }: { children: ReactNode }) {
    return (
        <RouteProvider>
            <div className="bg-background text-foreground min-h-dvh lg:grid lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)]">
                <a
                    href="#setup-main"
                    className="bg-card border-input sr-only rounded-lg border px-3 py-2 focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50"
                >
                    Skip to setup
                </a>

                <Sign />

                <div className="flex min-h-dvh flex-col">
                    <header className="bg-card border-border flex h-14 items-center justify-between gap-4 border-b px-4 lg:hidden">
                        <p className="flex items-center gap-3">
                            <Logo className="h-5" />
                            <span className="text-muted-foreground">
                                First-run setup
                            </span>
                        </p>
                        <ThemeToggle />
                    </header>
                    <main
                        id="setup-main"
                        className="w-full max-w-[40rem] flex-1 px-5 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8 sm:py-12 lg:px-14 lg:py-16"
                    >
                        {children}
                    </main>
                </div>
            </div>
        </RouteProvider>
    )
}

/** The left pane. Ink in both themes: it is a sign, not a surface of the page. */
function Sign() {
    const route = useRoute()
    return (
        <aside
            aria-label="Deployer setup"
            className="hidden bg-[var(--sidebar)] text-[var(--sidebar-foreground)] lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:justify-between lg:overflow-y-auto lg:px-12 lg:py-12"
        >
            <div className="flex items-center justify-between gap-4">
                <Logo tone="on-ink" className="h-7" />
                <ThemeToggle />
            </div>

            <div className="space-y-10 py-12">
                <div className="space-y-4">
                    <p
                        aria-hidden
                        className="font-display text-[4.25rem] leading-[0.92] font-bold tracking-[-0.005em] text-[var(--sidebar-primary)]"
                    >
                        Bring this server online.
                    </p>
                    <p className="max-w-[26ch] text-base leading-6 text-[var(--sidebar-foreground)]/75">
                        Nothing is installed until the last step.
                    </p>
                </div>

                {route === null ? null : (
                    <nav aria-label="Setup steps">
                        <ol>
                            {route.steps.map((id, index) => {
                                const state =
                                    index < route.current
                                        ? 'done'
                                        : index === route.current
                                          ? 'current'
                                          : 'ahead'
                                const last = index === route.steps.length - 1
                                return (
                                    <li
                                        key={id}
                                        className={cn(
                                            'relative pl-9',
                                            // The hairline joins this station to the next one.
                                            !last &&
                                                'before:absolute before:top-4 before:bottom-[-0.5rem] before:left-[0.4375rem] before:w-px',
                                            !last &&
                                                (state === 'done'
                                                    ? 'before:bg-[var(--live)]'
                                                    : 'before:bg-[var(--sidebar-foreground)]/25'),
                                            last ? 'pb-0' : 'pb-4'
                                        )}
                                    >
                                        <Station state={state} />
                                        {state === 'done' ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    route.onSelect(id)
                                                }}
                                                className="font-display rounded text-left text-2xl leading-7 font-semibold text-[var(--sidebar-foreground)] hover:text-[var(--sidebar-primary)] hover:underline"
                                            >
                                                {STEP_LABEL[id]}
                                                <span className="sr-only">
                                                    , done. Go back to change it
                                                </span>
                                            </button>
                                        ) : (
                                            <span
                                                aria-current={
                                                    state === 'current'
                                                        ? 'step'
                                                        : undefined
                                                }
                                                className={cn(
                                                    'font-display block text-2xl leading-7',
                                                    state === 'current'
                                                        ? 'font-bold text-[var(--sidebar-primary)]'
                                                        : 'font-semibold text-[var(--sidebar-foreground)]/45'
                                                )}
                                            >
                                                {STEP_LABEL[id]}
                                                <span className="sr-only">
                                                    {state === 'current'
                                                        ? ', current step'
                                                        : ', not started'}
                                                </span>
                                            </span>
                                        )}
                                    </li>
                                )
                            })}
                        </ol>
                    </nav>
                )}
            </div>

            <p className="max-w-[34ch] text-sm leading-5 text-[var(--sidebar-foreground)]/60">
                The installer printed a one-time link when this service started.
                Only the browser that opened it can start the install.
            </p>
        </aside>
    )
}

/** One station on the route: a filled disc when finished, a ring when current, hollow ahead. */
function Station({ state }: { state: 'done' | 'current' | 'ahead' }) {
    return (
        <span
            aria-hidden
            className={cn(
                'absolute top-[0.4375rem] left-0 block size-4 rounded-full border-2',
                state === 'done' && 'border-[var(--live)] bg-[var(--live)]',
                state === 'current' &&
                    'border-[var(--sidebar-primary)] bg-transparent shadow-[0_0_0_4px_color-mix(in_srgb,var(--sidebar-primary)_18%,transparent)]',
                state === 'ahead' &&
                    'border-[var(--sidebar-foreground)]/35 bg-transparent'
            )}
        />
    )
}
