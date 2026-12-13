import { RefreshCw } from 'lucide-react'

import {
    Badge,
    Button,
    Disclosure,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import type { SetupPreflightReport } from '@/transport/session-channel'

type CheckStatus = SetupPreflightReport['checks'][number]['status']

const TONE = {
    ok: 'live',
    warn: 'motion',
    fail: 'fault',
    skipped: 'idle',
} as const
const WORD: Record<CheckStatus, string> = {
    ok: 'Passed',
    warn: 'Warning',
    fail: 'Failed',
    skipped: 'Not checked',
}
/** Failures first, then warnings, then what could not be checked, then passes. */
const ORDER: Record<CheckStatus, number> = {
    fail: 0,
    warn: 1,
    skipped: 2,
    ok: 3,
}

/**
 * The host checks: one row per check, with the exact fix beside a failure.
 *
 * Honest by construction. The report is the engine's typed answer, rendered as
 * it is: a check the service could not observe says "Not checked" and is never
 * upgraded to a pass here.
 */
function CheckList({ report }: { report: SetupPreflightReport }) {
    const rows = [...report.checks].sort(
        (a, b) => ORDER[a.status] - ORDER[b.status]
    )
    return (
        <ul className="divide-border divide-y">
            {rows.map((check) => (
                <li key={check.id} className="space-y-1 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <StatusMark
                            tone={TONE[check.status]}
                            word={WORD[check.status]}
                        />
                        <span className="font-medium">{check.label}</span>
                        {check.status === 'warn' ? (
                            <Badge>Warning</Badge>
                        ) : null}
                    </div>
                    {check.detail === undefined ? null : (
                        <p className="text-muted-foreground">{check.detail}</p>
                    )}
                </li>
            ))}
        </ul>
    )
}

function counts(report: SetupPreflightReport) {
    return {
        passed: report.checks.filter((check) => check.status === 'ok').length,
        failed: report.checks.filter((check) => check.status === 'fail').length,
        total: report.checks.length,
    }
}

/** The whole screen, when a required check failed. */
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
                Fix what is listed below, then check again.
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
 * What setup found on this machine, shown up front on the first screen: the
 * install decides from these facts, so the person sees them before they choose
 * anything.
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
                {report.checks.map((check) => (
                    <div key={check.id} className="min-w-0">
                        <dt className="text-muted-foreground">{check.label}</dt>
                        <dd className="flex flex-wrap items-center gap-x-2 font-medium">
                            <span className="min-w-0 break-words">
                                {check.detail ?? 'Checked'}
                            </span>
                            {check.status === 'ok' ? null : (
                                <StatusMark
                                    tone={TONE[check.status]}
                                    word={WORD[check.status]}
                                />
                            )}
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    )
}
