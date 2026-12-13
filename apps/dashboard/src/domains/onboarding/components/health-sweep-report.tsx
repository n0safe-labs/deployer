'use client'

import {
    Button,
    EmptyState,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import type { HealthSweepReport as HealthSweepReportData } from '@deployer/bff-contracts/modules/onboarding'

import { AppLink } from '@/lib/nav/app-link'

import { healthItemView, sweepOverallView, sweepSummary } from '../model'

/**
 * The latest post-setup health sweep.
 *
 * Each item shows its server verdict, evidence and fix (link and exact
 * command when present). A failed item reads as failed — never green — and
 * the overall line is never greener than the worst item. Running a sweep
 * again replaces this report via the refreshed server state.
 */
export function HealthSweepReport({
    report,
    onRunSweep,
    sweepRunning,
}: {
    report: HealthSweepReportData | null
    onRunSweep: () => void
    sweepRunning: boolean
}) {
    const overall = report === null ? null : sweepOverallView(report)

    return (
        <Panel
            title="Health sweep"
            meta={
                overall === null ? undefined : (
                    <StatusMark tone={overall.tone} word={overall.word} />
                )
            }
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    loading={sweepRunning}
                    disabled={sweepRunning}
                    onClick={onRunSweep}
                >
                    Run health sweep
                </Button>
            }
        >
            {report === null ? (
                <EmptyState
                    title="No health sweep has run yet"
                    hint="Run one to check the API, database, ingress, your sign-in and the background workers."
                />
            ) : (
                <>
                    <div className="border-border flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3">
                        <span className="text-muted-foreground text-sm">
                            {sweepSummary(report)}
                        </span>
                        <span className="text-muted-foreground ml-auto text-xs">
                            {report.startedAt !== null ? (
                                <>
                                    {'Started '}
                                    <Time value={report.startedAt} />
                                </>
                            ) : null}
                            {report.finishedAt !== null ? (
                                <>
                                    {' · Finished '}
                                    <Time value={report.finishedAt} />
                                </>
                            ) : null}
                        </span>
                    </div>
                    <ol className="divide-border divide-y">
                        {report.items.map((item) => {
                            const view = healthItemView(item)
                            return (
                                <li
                                    key={item.id}
                                    className="space-y-1 px-4 py-3"
                                >
                                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <span className="font-medium">
                                            {item.title}
                                        </span>
                                        <StatusMark
                                            tone={view.tone}
                                            word={view.word}
                                        />
                                    </p>
                                    {item.evidence !== null ? (
                                        <p className="text-muted-foreground text-sm">
                                            {item.evidence}
                                        </p>
                                    ) : null}
                                    {item.fix.label !== '' ||
                                    item.fix.href !== null ||
                                    item.fix.command !== null ? (
                                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                                            {item.fix.label !== '' ? (
                                                item.fix.href !== null ? (
                                                    <AppLink
                                                        href={item.fix.href}
                                                        className="text-primary font-medium hover:underline"
                                                    >
                                                        {item.fix.label}
                                                    </AppLink>
                                                ) : (
                                                    <span>
                                                        {item.fix.label}
                                                    </span>
                                                )
                                            ) : null}
                                            {item.fix.command !== null ? (
                                                <code className="bg-muted text-foreground inline-flex items-center rounded-md px-2 py-0.5 font-mono text-xs">
                                                    {item.fix.command}
                                                </code>
                                            ) : null}
                                        </p>
                                    ) : null}
                                </li>
                            )
                        })}
                    </ol>
                </>
            )}
        </Panel>
    )
}
