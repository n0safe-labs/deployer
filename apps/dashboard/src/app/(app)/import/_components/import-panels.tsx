'use client'

import { FileWarning } from 'lucide-react'

import type {
    ConfigImportNeedsValue,
    ConfigImportWarning,
    ImportApplyPlan,
} from '@deployer/deployer-config'
import { InlineAlert, Panel } from '@deployer/ui/dashboard'

export function ImportWarningsPanel({
    warnings,
}: {
    warnings: readonly ConfigImportWarning[]
}) {
    return (
        <Panel
            title="Warnings"
            meta={`${String(warnings.length)} reported`}
            description="Unsupported fields are listed here with their source path. Nothing is dropped silently."
        >
            {warnings.length === 0 ? (
                <p className="text-muted-foreground px-4 py-4 text-sm">
                    No warnings. Every field the target schema can represent was
                    imported.
                </p>
            ) : (
                <div className="overflow-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted/50">
                            <tr>
                                <th className="px-4 py-2 font-medium">Path</th>
                                <th className="px-4 py-2 font-medium">Code</th>
                                <th className="px-4 py-2 font-medium">
                                    Message
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {warnings.map((warning, index) => (
                                <tr
                                    key={`${String(index)}-${warning.path}-${warning.code}`}
                                    className="border-border border-t align-top"
                                >
                                    <td className="px-4 py-2 font-mono text-xs">
                                        {warning.path}
                                    </td>
                                    <td className="px-4 py-2 font-mono text-xs whitespace-nowrap">
                                        {warning.code}
                                    </td>
                                    <td className="px-4 py-2">
                                        {warning.message}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Panel>
    )
}

export function ImportNeedsValuePanel({
    needsValue,
}: {
    needsValue: readonly ConfigImportNeedsValue[]
}) {
    return (
        <Panel
            title="Values to supply"
            meta={`${String(needsValue.length)} needed`}
            description="These values cannot be imported safely. The YAML uses IMPORT_NEEDS_VALUE; apply is refused until every placeholder is replaced."
        >
            {needsValue.length === 0 ? (
                <p className="text-muted-foreground px-4 py-4 text-sm">
                    No values need to be supplied.
                </p>
            ) : (
                <ul className="divide-border divide-y">
                    {needsValue.map((entry) => (
                        <li
                            key={`${entry.service}.${entry.key}`}
                            className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-sm"
                        >
                            <FileWarning
                                aria-hidden
                                className="text-muted-foreground mt-0.5 size-4 shrink-0"
                            />
                            <span className="font-mono text-xs">
                                {entry.service}.{entry.key}
                            </span>
                            {entry.secret ? (
                                <span className="bg-muted rounded px-1.5 py-0.5 text-xs font-medium">
                                    secret
                                </span>
                            ) : null}
                            <span className="text-muted-foreground basis-full pl-7 font-mono text-xs">
                                {entry.path}
                            </span>
                            <span className="text-muted-foreground basis-full pl-7">
                                {entry.reason}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

function StepLine({
    order,
    label,
    target,
    reason,
    blockedBy,
}: {
    order: number
    label: string
    target: string
    reason: string
    blockedBy?: readonly string[]
}) {
    return (
        <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-sm">
            <span className="text-muted-foreground w-6 shrink-0 text-right font-mono text-xs">
                {String(order)}
            </span>
            <span className="bg-muted rounded px-1.5 py-0.5 text-xs font-medium">
                {label}
            </span>
            <span className="font-mono text-xs">{target}</span>
            <span className="text-muted-foreground basis-full pl-9">
                {reason}
            </span>
            {blockedBy === undefined || blockedBy.length === 0 ? null : (
                <span className="text-destructive basis-full pl-9 text-xs">
                    Blocked: {blockedBy.join('; ')}
                </span>
            )}
        </li>
    )
}

export function ImportApplyPlanPanel({ plan }: { plan: ImportApplyPlan }) {
    return (
        <Panel
            title="Apply, cutover and rollback plan"
            meta={plan.planHash}
            description="A plan, not an applied import. The old provider stays live until the new services are healthy; no data migration is implied."
        >
            <div className="border-border space-y-3 border-b px-4 py-3 text-sm">
                <p>
                    {String(plan.summary.create)} create step(s),{' '}
                    {String(plan.summary.blocked)} blocked,{' '}
                    {String(plan.summary.risk)} risk item(s).
                </p>
                {plan.risk.length === 0 ? null : (
                    <InlineAlert
                        tone="warn"
                        title="Review before apply"
                        className="px-3 py-2"
                    >
                        <ul className="list-disc space-y-1 pl-4">
                            {plan.risk.map((item) => (
                                <li key={`${item.code}-${item.path}`}>
                                    <span className="font-mono text-xs">
                                        {item.code} {item.path}
                                    </span>
                                    : {item.message}
                                </li>
                            ))}
                        </ul>
                    </InlineAlert>
                )}
            </div>

            <div className="border-border border-b">
                <h3 className="px-4 pt-4 font-medium">Apply order</h3>
                <ul className="divide-border divide-y">
                    {plan.steps.map((step) => (
                        <StepLine
                            key={`${String(step.order)}-${step.phase}-${step.target}`}
                            order={step.order}
                            label={`${step.phase} · ${step.action}`}
                            target={step.target}
                            reason={step.reason}
                            blockedBy={step.blockedBy}
                        />
                    ))}
                </ul>
            </div>

            <div className="border-border border-b">
                <h3 className="px-4 pt-4 font-medium">Cutover</h3>
                <p className="text-muted-foreground px-4 pt-1 text-sm">
                    {plan.cutover.statement}
                </p>
                <ul className="divide-border divide-y">
                    {plan.cutover.steps.map((step) => (
                        <StepLine
                            key={`cutover-${String(step.order)}-${step.target}`}
                            order={step.order}
                            label={step.action}
                            target={step.target}
                            reason={step.reason}
                        />
                    ))}
                </ul>
            </div>

            <div>
                <h3 className="px-4 pt-4 font-medium">
                    Rollback · {plan.rollback.strategy}
                </h3>
                <ul className="divide-border divide-y">
                    {plan.rollback.steps.map((step) => (
                        <StepLine
                            key={`rollback-${String(step.order)}-${step.target}`}
                            order={step.order}
                            label={step.action}
                            target={step.target}
                            reason={step.reason}
                        />
                    ))}
                </ul>
                <div className="px-4 py-3 text-sm">
                    <p className="font-medium">Irreversible operations</p>
                    <ul className="text-muted-foreground list-disc space-y-1 pl-5 pt-1">
                        {plan.rollback.irreversible.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                </div>
            </div>
        </Panel>
    )
}
