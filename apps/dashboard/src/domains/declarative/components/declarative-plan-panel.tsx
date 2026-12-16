'use client'

import { useState } from 'react'

import type {
    DeclarativeApplyResult,
    DeclarativePlan,
} from '@deployer/bff-contracts/modules/declarative'
import {
    Badge,
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Textarea,
} from '@deployer/ui/dashboard'

import { useDeclarativeApply, useDeclarativePlan } from '../hooks'
import {
    PLAN_ENVIRONMENT_NONE,
    applyRequestBody,
    declarativeErrorMessage,
    isStalePlanHashError,
    planApplyBlockedReason,
    planFingerprint,
    planReport,
    parseDeclarativeSource,
    planRequestBody,
} from '../model'

import type { PlanDiagnostic } from '../model'

interface PendingPlan {
    plan: DeclarativePlan
    document: unknown
    environment: string | undefined
    fingerprint: string
}

/**
 * Declarative deploy: edit a deployer.yaml (or JSON), plan it against live
 * state, review the diff names/counts/diagnostics/secret refs, then confirm
 * apply with the plan's hash.
 *
 * The screen never renders resolved config, preview values, change from/to
 * values or secret values: only entity names, action words, field NAMES,
 * counts, diagnostics, secret reference names/presence and hashes. An edit
 * after plan marks it stale; a stale-hash refusal from apply clears the plan
 * and requires a fresh plan — no automatic retry.
 */
export function DeclarativePlanPanel({
    projectId,
    environmentNames,
    onApplied,
}: {
    projectId: string
    environmentNames: readonly string[]
    onApplied?: () => void
}) {
    const [source, setSource] = useState('')
    const [environmentChoice, setEnvironmentChoice] = useState<string>(
        PLAN_ENVIRONMENT_NONE
    )
    const environment =
        environmentChoice === PLAN_ENVIRONMENT_NONE
            ? undefined
            : environmentChoice
    const [parseDiagnostics, setParseDiagnostics] = useState<PlanDiagnostic[]>(
        []
    )
    const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null)
    const [planError, setPlanError] = useState<string | null>(null)
    const [applyError, setApplyError] = useState<string | null>(null)
    const [confirming, setConfirming] = useState(false)
    const [applied, setApplied] = useState<DeclarativeApplyResult | null>(null)
    const planMutation = useDeclarativePlan()
    const applyMutation = useDeclarativeApply()

    const currentFingerprint = planFingerprint(source, environment)
    const stale =
        pendingPlan !== null && pendingPlan.fingerprint !== currentFingerprint
    const report = pendingPlan === null ? null : planReport(pendingPlan.plan)
    const blockedReason =
        report === null
            ? 'Run Plan to compute the diff first.'
            : report.applyBlockedReason
    const canApply =
        pendingPlan !== null &&
        report !== null &&
        !stale &&
        blockedReason === null &&
        !applyMutation.isPending

    const clearResult = () => {
        setPlanError(null)
        setApplyError(null)
        setApplied(null)
    }

    const runPlan = async () => {
        const parsed = parseDeclarativeSource(source)
        setParseDiagnostics(parsed.diagnostics)
        clearResult()
        if (parsed.diagnostics.length > 0) return
        const requestEnvironment = environment
        const fingerprint = planFingerprint(source, requestEnvironment)
        try {
            const result = await planMutation.mutateAsync({
                params: { projectId },
                body: planRequestBody(parsed.value, requestEnvironment),
            })
            setPendingPlan({
                plan: result,
                document: parsed.value,
                environment: requestEnvironment,
                fingerprint,
            })
        } catch (error) {
            setPendingPlan(null)
            setPlanError(
                declarativeErrorMessage(
                    error,
                    'The plan could not be computed. Nothing was applied.'
                )
            )
        }
    }

    const confirmApply = async () => {
        if (
            pendingPlan === null ||
            pendingPlan.fingerprint !== planFingerprint(source, environment) ||
            planApplyBlockedReason(pendingPlan.plan) !== null
        ) {
            setConfirming(false)
            return
        }
        const captured = pendingPlan
        try {
            const result = await applyMutation.mutateAsync({
                params: { projectId },
                body: applyRequestBody(
                    captured.document,
                    captured.plan.planHash,
                    captured.environment
                ),
            })
            setApplied(result)
            setPendingPlan(null)
            setParseDiagnostics([])
            setConfirming(false)
            onApplied?.()
        } catch (error) {
            setConfirming(false)
            if (isStalePlanHashError(error)) {
                // Never retry the old hash: require a fresh plan.
                setPendingPlan(null)
                setApplyError(
                    'The plan changed since it was approved. Run Plan again and approve the new diff before applying.'
                )
            } else {
                setApplyError(
                    declarativeErrorMessage(
                        error,
                        'The plan could not be applied; nothing was changed.'
                    )
                )
            }
        }
    }

    const uniqueNames = [...new Set(environmentNames.filter(Boolean))]

    return (
        <Panel
            title="Declarative plan and apply"
            description="Plan a deployer.yaml or JSON document against live state, review the diff, then apply the exact plan hash you approved."
            padded
        >
            <div className="space-y-4">
                <InlineAlert tone="info" title="Secrets stay hidden">
                    The diff shows change names, field names, counts and secret
                    reference names/presence only. Secret values, resolved
                    config values and literal from/to values are never shown.
                </InlineAlert>

                <Field
                    label="deployer.yaml or JSON"
                    hint="Paste an apiVersion: deployer/v1 document. Plan has no effects."
                >
                    <Textarea
                        value={source}
                        rows={14}
                        mono
                        aria-label="Deployer manifest source"
                        placeholder={
                            'apiVersion: deployer/v1\nkind: Project\nproject:\n  name: shop\n'
                        }
                        onChange={(event) => {
                            setSource(event.target.value)
                            clearResult()
                        }}
                    />
                </Field>

                <div className="flex flex-wrap items-end gap-3">
                    <Field
                        label="Environment (optional)"
                        hint="Used for preview resolution and environment-scoped refs."
                        className="min-w-56"
                    >
                        <Select
                            value={environmentChoice}
                            onValueChange={(value) => {
                                setEnvironmentChoice(value)
                                clearResult()
                            }}
                            options={[
                                {
                                    value: PLAN_ENVIRONMENT_NONE,
                                    label: 'Project scope (no environment)',
                                },
                                ...uniqueNames.map((name) => ({
                                    value: name,
                                    label: name,
                                })),
                            ]}
                            aria-label="Plan environment"
                        />
                    </Field>
                    <Button
                        type="button"
                        variant="primary"
                        loading={planMutation.pending}
                        disabled={planMutation.pending || source.trim() === ''}
                        onClick={() => {
                            void runPlan()
                        }}
                    >
                        Plan
                    </Button>
                </div>

                {parseDiagnostics.length > 0 ? (
                    <InlineAlert
                        tone="danger"
                        title="The document could not be parsed"
                    >
                        <ul className="list-disc space-y-1 pl-4">
                            {parseDiagnostics.map((diagnostic, index) => (
                                <li key={`${diagnostic.path}-${String(index)}`}>
                                    <span className="font-mono text-xs">
                                        {diagnostic.path}
                                    </span>{' '}
                                    — {diagnostic.message}{' '}
                                    <span className="text-muted-foreground font-mono text-xs">
                                        [{diagnostic.code}]
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </InlineAlert>
                ) : null}

                {planError !== null ? (
                    <InlineAlert tone="danger" title="Plan failed">
                        {planError}
                    </InlineAlert>
                ) : null}

                {applyError !== null ? (
                    <InlineAlert tone="danger" title="Apply was refused">
                        {applyError}
                    </InlineAlert>
                ) : null}

                {applied !== null ? (
                    <InlineAlert tone="info" title="Plan applied">
                        Applied {String(applied.applied.length)} change
                        {applied.applied.length === 1 ? '' : 's'}
                        {applied.skipped.length > 0
                            ? `; ${String(applied.skipped.length)} skipped`
                            : ''}
                        .
                        {applied.issues.length > 0 ? (
                            <ul className="mt-1 list-disc space-y-1 pl-4">
                                {applied.issues.map((issue, index) => (
                                    <li key={`${issue.path}-${String(index)}`}>
                                        <span className="font-mono text-xs">
                                            {issue.path}
                                        </span>{' '}
                                        — {issue.message}
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </InlineAlert>
                ) : null}

                {pendingPlan !== null && report !== null ? (
                    <div className="border-border space-y-3 rounded-lg border p-4">
                        {stale ? (
                            <InlineAlert
                                tone="warn"
                                title="This plan is out of date"
                            >
                                The document or environment changed after this
                                plan was computed. Run Plan again before
                                applying.
                            </InlineAlert>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark
                                tone={report.noop ? 'idle' : 'motion'}
                                word={report.noop ? 'No changes' : 'Changes'}
                            />
                            <Badge>{report.summaryText}</Badge>
                            {pendingPlan.environment !== undefined ? (
                                <Badge>{pendingPlan.environment}</Badge>
                            ) : null}
                        </div>

                        <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
                            <span>plan {report.shortPlanHash}</span>
                            <span className="break-all">{report.planHash}</span>
                        </p>
                        <p className="text-muted-foreground font-mono text-xs">
                            manifest {report.shortManifestHash}
                        </p>

                        {report.changeLines.length > 0 ? (
                            <div className="space-y-1">
                                <p className="text-sm font-medium">Changes</p>
                                <ul className="space-y-1 text-sm">
                                    {report.changeLines.map((line, index) => (
                                        <li key={`${line}-${String(index)}`}>
                                            {line}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}

                        {report.issues.length > 0 ? (
                            <div className="space-y-1">
                                <p className="text-sm font-medium">Issues</p>
                                <ul className="list-disc space-y-1 pl-4 text-sm">
                                    {report.issues.map((issue, index) => (
                                        <li
                                            key={`${issue.path}-${String(index)}`}
                                        >
                                            <span className="font-mono text-xs">
                                                {issue.path}
                                            </span>{' '}
                                            — {issue.message}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}

                        {report.diagnostics.length > 0 ? (
                            <div className="space-y-1">
                                <p className="text-sm font-medium">
                                    Diagnostics
                                </p>
                                <ul className="space-y-1 text-sm">
                                    {report.diagnostics.map(
                                        (diagnostic, index) => (
                                            <li
                                                key={`${diagnostic.path}-${String(index)}`}
                                            >
                                                <Badge>
                                                    {diagnostic.severity}
                                                </Badge>{' '}
                                                <span className="font-mono text-xs">
                                                    {diagnostic.path}
                                                </span>{' '}
                                                — {diagnostic.message}{' '}
                                                <span className="text-muted-foreground font-mono text-xs">
                                                    [{diagnostic.code}]
                                                </span>
                                            </li>
                                        )
                                    )}
                                </ul>
                            </div>
                        ) : null}

                        {report.secretRefs.length > 0 ? (
                            <div className="space-y-1">
                                <p className="text-sm font-medium">
                                    Secret references
                                </p>
                                <ul className="flex flex-wrap gap-1.5">
                                    {report.secretRefs.map((reference) => (
                                        <li key={reference.name}>
                                            <Badge>
                                                {reference.name} ·{' '}
                                                {reference.ref} ·{' '}
                                                {reference.present
                                                    ? 'present'
                                                    : 'absent'}
                                            </Badge>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="button"
                                variant="primary"
                                disabled={!canApply}
                                loading={applyMutation.pending}
                                onClick={() => {
                                    setConfirming(true)
                                }}
                            >
                                Apply plan
                            </Button>
                            {blockedReason !== null ? (
                                <span className="text-muted-foreground text-sm">
                                    {blockedReason}
                                </span>
                            ) : null}
                        </div>
                    </div>
                ) : null}
            </div>

            <ConfirmDialog
                open={confirming && pendingPlan !== null && report !== null}
                onOpenChange={(open) => {
                    setConfirming(open)
                }}
                title="Apply this plan?"
                consequence={
                    report === null
                        ? ''
                        : `Apply ${report.summaryText} to this project. The server runs only this exact plan hash; if live state moved since the plan, apply is refused and you will need a fresh plan.`
                }
                confirmLabel="Apply plan"
                destructive={false}
                pending={applyMutation.pending}
                onConfirm={confirmApply}
            >
                {pendingPlan !== null && report !== null ? (
                    <div className="space-y-2">
                        <p className="text-muted-foreground text-sm">
                            {report.summaryText}
                        </p>
                        <p className="font-mono text-xs break-all">
                            Plan hash: {report.planHash}
                        </p>
                        {report.changeLines.length > 0 ? (
                            <ul className="list-disc space-y-1 pl-4 text-sm">
                                {report.changeLines
                                    .slice(0, 8)
                                    .map((line, index) => (
                                        <li key={`${line}-${String(index)}`}>
                                            {line}
                                        </li>
                                    ))}
                            </ul>
                        ) : null}
                    </div>
                ) : null}
            </ConfirmDialog>
        </Panel>
    )
}
