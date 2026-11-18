import type { SetupPreflightReport } from '@deployer/bff-contracts'

/**
 * The welcome screen's preflight rows: one line per check, with the exact fix
 * beside a failure.
 *
 * Deliberately dumber than a dashboard: no counts, no "everything is fine!"
 * banner above a failed row. The report is the orchestrator's typed answer,
 * rendered as-is — a check the process could not observe says so (`skipped`),
 * and is never upgraded to a pass here.
 */
const MARK = {
    ok: '✓',
    failed: '✕',
    skipped: '–',
} as const

const TONE = {
    ok: 'text-emerald-600 dark:text-emerald-400',
    failed: 'text-destructive',
    skipped: 'text-muted-foreground',
} as const

const OUTCOME_LABEL = {
    ok: 'passed',
    failed: 'failed',
    skipped: 'not checked',
} as const

export function PreflightList({
    report,
}: {
    report: SetupPreflightReport
}) {
    const failures = report.checks.filter((c) => c.outcome === 'failed').length

    return (
        <section aria-labelledby="preflight-heading" className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
                <h2 id="preflight-heading" className="text-lg font-semibold">
                    Before you start
                </h2>
                <span className="text-muted-foreground text-xs">
                    checked just now
                </span>
            </div>

            <p className="text-muted-foreground text-sm">
                {report.ready
                    ? 'This host meets the requirements. Continue below.'
                    : `${String(failures)} blocking ${failures === 1 ? 'check needs' : 'checks need'} fixing before setup can write anything to this host.`}
            </p>

            <ul className="divide-y rounded-md border">
                {report.checks.map((check) => (
                    <li key={check.id} className="space-y-1 px-4 py-3">
                        <div className="flex items-start gap-3">
                            <span
                                aria-hidden="true"
                                className={`mt-0.5 font-mono ${TONE[check.outcome]}`}
                            >
                                {MARK[check.outcome]}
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
                                <p className="text-muted-foreground text-sm">
                                    {check.detail}
                                </p>
                                {check.outcome === 'failed' && check.fix && (
                                    <p className="mt-1 text-sm">
                                        <span className="font-medium">
                                            Fix:{' '}
                                        </span>
                                        {check.fix}
                                    </p>
                                )}
                                {check.outcome === 'skipped' && check.fix && (
                                    <p className="text-muted-foreground mt-1 text-sm">
                                        Verify: {check.fix}
                                    </p>
                                )}
                            </div>
                            <span className="sr-only">
                                {OUTCOME_LABEL[check.outcome]}
                            </span>
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    )
}
