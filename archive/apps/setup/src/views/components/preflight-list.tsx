import { Check, ChevronDown, Minus, RefreshCw, X } from 'lucide-react'

import { cn } from '@n0safe-labs/ui/lib/utils'

import type { SetupPreflightReport } from '@deployer/bff-contracts'

/**
 * The welcome screen's preflight: one row per check, with the exact fix beside a
 * failure.
 *
 * Honest by construction: the report is the orchestrator's typed answer rendered
 * as-is. A check the process could not observe says so (`skipped`) and is never
 * upgraded to a pass here, and there is no "all good!" banner above a failed row.
 *
 * Two states, one component:
 *  - blocked: the list is the whole screen, failures first and tinted, each with
 *    its fix and a single "Re-check" action;
 *  - ready: the list collapses to one quiet line so the wizard is what the
 *    operator sees, with the evidence still one click away.
 */
type Outcome = SetupPreflightReport['checks'][number]['outcome']

const ICON = { ok: Check, failed: X, skipped: Minus } as const

const BADGE: Record<Outcome, string> = {
    ok: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    failed: 'bg-destructive/12 text-destructive',
    skipped: 'bg-muted text-muted-foreground',
}

const OUTCOME_LABEL: Record<Outcome, string> = {
    ok: 'passed',
    failed: 'failed',
    skipped: 'not checked',
}

/** Failures first, then what could not be checked, then passes; stable inside a group. */
const ORDER: Record<Outcome, number> = { failed: 0, skipped: 1, ok: 2 }

export function PreflightList({
    report,
    onRecheck,
    rechecking = false,
}: {
    report: SetupPreflightReport
    /** Re-run the checks after the operator fixed something. */
    onRecheck: () => void
    rechecking?: boolean
}) {
    const failures = report.checks.filter((c) => c.outcome === 'failed').length
    const passed = report.checks.filter((c) => c.outcome === 'ok').length
    const rows = [...report.checks].sort(
        (a, b) => ORDER[a.outcome] - ORDER[b.outcome]
    )

    const list = (
        <ul className="divide-border/60 divide-y">
            {rows.map((check) => {
                const Icon = ICON[check.outcome]
                return (
                    <li
                        key={check.id}
                        className={cn(
                            'flex items-start gap-3 px-4 py-3.5',
                            check.outcome === 'failed' && 'bg-destructive/[0.04]'
                        )}
                    >
                        <span
                            aria-hidden="true"
                            className={cn(
                                'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full',
                                BADGE[check.outcome]
                            )}
                        >
                            <Icon className="size-3" strokeWidth={3} />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">
                                {check.label}
                                {!check.required && (
                                    <span className="text-muted-foreground ml-2 text-xs font-normal">
                                        optional
                                    </span>
                                )}
                            </p>
                            <p className="text-muted-foreground mt-0.5 text-sm">
                                {check.detail}
                            </p>
                            {check.outcome === 'failed' && check.fix ? (
                                <p className="bg-muted/60 mt-2 rounded-md px-3 py-2 text-sm">
                                    <span className="font-medium">Fix </span>
                                    <span className="text-muted-foreground">
                                        {check.fix}
                                    </span>
                                </p>
                            ) : null}
                            {check.outcome === 'skipped' && check.fix ? (
                                <p className="text-muted-foreground mt-1.5 text-xs">
                                    Verify yourself: {check.fix}
                                </p>
                            ) : null}
                        </div>
                        <span className="sr-only">
                            {OUTCOME_LABEL[check.outcome]}
                        </span>
                    </li>
                )
            })}
        </ul>
    )

    if (report.ready) {
        return (
            <details className="group mx-auto w-full max-w-2xl shrink-0">
                <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center justify-center gap-2 px-2 py-1 text-xs transition-colors [&::-webkit-details-marker]:hidden">
                    <span
                        aria-hidden="true"
                        className={cn(
                            'flex size-4 items-center justify-center rounded-full',
                            BADGE.ok
                        )}
                    >
                        <Check className="size-2.5" strokeWidth={3} />
                    </span>
                    <span>
                        This host meets the requirements ({String(passed)} of{' '}
                        {String(report.checks.length)} checks passed)
                    </span>
                    <ChevronDown
                        aria-hidden="true"
                        className="size-3.5 transition-transform group-open:rotate-180"
                    />
                </summary>
                <div className="border-border bg-card mt-2 overflow-hidden rounded-xl border">
                    {list}
                </div>
            </details>
        )
    }

    return (
        <section
            aria-labelledby="preflight-heading"
            className="mx-auto flex w-full max-w-2xl flex-col gap-5 py-4 md:py-8"
        >
            <div className="flex flex-col gap-2">
                <p className="text-destructive font-mono text-[11px] font-medium tracking-[0.18em] uppercase">
                    {String(failures)} blocking{' '}
                    {failures === 1 ? 'check' : 'checks'}
                </p>
                <h2
                    id="preflight-heading"
                    className="text-2xl font-semibold tracking-tight text-balance md:text-[1.7rem]"
                >
                    This host needs a fix before setup
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed text-pretty">
                    Setup installs software on this machine, so it stays closed
                    until every required check passes. Nothing has been written
                    yet.
                </p>
            </div>

            <div className="border-border/70 bg-card/90 overflow-hidden rounded-2xl border shadow-[0_24px_60px_-36px_rgba(0,0,0,0.6)]">
                {list}
            </div>

            <div className="flex items-center justify-between gap-3">
                <p className="text-muted-foreground text-xs">
                    {String(passed)} of {String(report.checks.length)} checks
                    passed
                </p>
                <button
                    type="button"
                    onClick={onRecheck}
                    disabled={rechecking}
                    className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
                >
                    <RefreshCw
                        aria-hidden="true"
                        className={cn('size-4', rechecking && 'animate-spin')}
                    />
                    {rechecking ? 'Checking…' : 'Re-check this host'}
                </button>
            </div>
        </section>
    )
}
