'use client'

import { RefreshCw } from 'lucide-react'

import type { SetupPreflightReport } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Disclosure,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

type Outcome = SetupPreflightReport['checks'][number]['outcome']

const TONE = { ok: 'live', failed: 'fault', skipped: 'idle' } as const
const WORD: Record<Outcome, string> = {
    ok: 'Passed',
    failed: 'Failed',
    skipped: 'Not checked',
}
/** Failures first, then what could not be checked, then passes; stable inside a group. */
const ORDER: Record<Outcome, number> = { failed: 0, skipped: 1, ok: 2 }

/**
 * The host checks: one row per check, with the exact fix beside a failure.
 *
 * Honest by construction. The report is the orchestrator's typed answer, rendered as it is: a check
 * the service could not observe says "Not checked" and is never upgraded to a pass here, and there
 * is no success banner above a failed row.
 */
function CheckList({ report }: { report: SetupPreflightReport }) {
    const rows = [...report.checks].sort(
        (a, b) => ORDER[a.outcome] - ORDER[b.outcome]
    )
    return (
        <ul className="divide-border divide-y">
            {rows.map((check) => (
                <li key={check.id} className="space-y-1 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <StatusMark
                            tone={TONE[check.outcome]}
                            word={WORD[check.outcome]}
                        />
                        <span className="font-medium">{check.label}</span>
                        {check.required ? null : <Badge>Optional</Badge>}
                    </div>
                    <p className="text-muted-foreground">{check.detail}</p>
                    {check.outcome === 'failed' && check.fix ? (
                        <p>
                            <span className="font-medium">How to fix it: </span>
                            <span className="text-muted-foreground">
                                {check.fix}
                            </span>
                        </p>
                    ) : null}
                    {check.outcome === 'skipped' && check.fix ? (
                        <p className="text-muted-foreground">
                            Check it yourself: {check.fix}
                        </p>
                    ) : null}
                </li>
            ))}
        </ul>
    )
}

function counts(report: SetupPreflightReport) {
    return {
        passed: report.checks.filter((check) => check.outcome === 'ok').length,
        failed: report.checks.filter((check) => check.outcome === 'failed')
            .length,
        total: report.checks.length,
    }
}

/** The whole screen, when a required check failed: setup stays closed until it passes. */
export function PreflightBlocked({
    report,
    onRecheck,
    rechecking,
}: {
    report: SetupPreflightReport
    onRecheck: () => void
    rechecking: boolean
}) {
    const { passed, failed, total } = counts(report)
    return (
        <PageFrame>
            <PageHeader
                title="This server needs a fix before setup"
                description="Setup installs software on this machine, so it stays closed until every required check passes. Nothing has been written yet."
            />
            <InlineAlert
                tone="danger"
                title={`${String(failed)} ${failed === 1 ? 'check' : 'checks'} failed`}
            >
                Fix what is listed under “How to fix it”, then check again.
            </InlineAlert>
            <Panel
                title="Host checks"
                meta={`${String(passed)} of ${String(total)} passed`}
                actions={
                    <Button
                        variant="primary"
                        loading={rechecking}
                        iconStart={<RefreshCw aria-hidden />}
                        onClick={onRecheck}
                    >
                        Check again
                    </Button>
                }
                footer={
                    <p className="text-muted-foreground">
                        Checked <Time value={report.checkedAt} />
                    </p>
                }
            >
                <CheckList report={report} />
            </Panel>
        </PageFrame>
    )
}

/** Once everything passes the list steps aside, but the evidence stays one click away. */
export function PreflightSummary({
    report,
    onRecheck,
    rechecking,
}: {
    report: SetupPreflightReport
    onRecheck: () => void
    rechecking: boolean
}) {
    const { passed, total } = counts(report)
    return (
        <Disclosure
            title="This server meets the requirements"
            meta={`${String(passed)} of ${String(total)} checks passed`}
        >
            <div className="space-y-3">
                <div className="-mx-4 -mt-3">
                    <CheckList report={report} />
                </div>
                <Button
                    size="sm"
                    loading={rechecking}
                    iconStart={<RefreshCw aria-hidden />}
                    onClick={onRecheck}
                >
                    Check again
                </Button>
            </div>
        </Disclosure>
    )
}

/**
 * What setup found on this machine, shown up front on the first screen: the install decides from
 * these facts, so the person sees them before they choose anything. The same typed answer the
 * checks screen renders, as plain facts; a check that could not be observed says so and is never
 * shown as a pass.
 */
export function ServerFacts({
    report,
    onRecheck,
    rechecking,
}: {
    report: SetupPreflightReport
    onRecheck: () => void
    rechecking: boolean
}) {
    const facts = report.checks.filter(
        (check) => check.id !== 'already-installed'
    )
    return (
        <section aria-labelledby="server-facts" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3
                    id="server-facts"
                    className="font-display text-xl leading-[26px] font-semibold"
                >
                    Found on this server
                </h3>
                <Button
                    size="sm"
                    variant="quiet"
                    loading={rechecking}
                    iconStart={<RefreshCw aria-hidden />}
                    onClick={onRecheck}
                >
                    Check again
                </Button>
            </div>
            <dl className="border-border grid gap-x-8 gap-y-3 border-y py-4 sm:grid-cols-2">
                {facts.map((check) => (
                    <div key={check.id} className="min-w-0">
                        <dt className="text-muted-foreground">{check.label}</dt>
                        <dd className="flex flex-wrap items-center gap-x-2 font-medium">
                            <span className="min-w-0 break-words">
                                {check.detail}
                            </span>
                            {check.outcome === 'ok' ? null : (
                                <StatusMark
                                    tone={TONE[check.outcome]}
                                    word={WORD[check.outcome]}
                                />
                            )}
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    )
}
