'use client'

import { useState } from 'react'

import type { RetentionPolicy } from '@deployer/bff-contracts/modules/retention/retention'
import {
    Button,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Switch,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { copy } from '../copy'
import {
    archiveStatusModel,
    classifyRetentionError,
    emptyRetentionPolicyForm,
    lastRunTimeline,
    policyFormToInput,
    policyLimitsSummary,
    policyScopeLabel,
    policyStatusModel,
    runStatusModel,
    type RetentionPolicyForm,
} from '../model'
import {
    useDeleteRetentionPolicy,
    useDryRunRetention,
    useEnforceRetention,
    useRetentionPolicies,
    useRetentionRuns,
    useRetentionStatus,
    useUpsertRetentionPolicy,
} from '../hooks'

function PolicyRowActions({ policy }: { policy: RetentionPolicy }) {
    const dryRun = useDryRunRetention()
    const enforce = useEnforceRetention()
    const remove = useDeleteRetentionPolicy()
    const [problem, setProblem] = useState<string | null>(null)

    const runAction = (action: () => void) => {
        setProblem(null)
        try {
            action()
        } catch (error) {
            setProblem(classifyRetentionError(error).detail)
        }
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button
                size="sm"
                variant="secondary"
                loading={dryRun.isPending}
                onClick={() => {
                    runAction(() => {
                        dryRun.mutate(
                            { policyId: policy.id },
                            {
                                onError: (error) => {
                                    setProblem(
                                        classifyRetentionError(error).detail
                                    )
                                },
                            }
                        )
                    })
                }}
            >
                {copy.policies.dryRunAction}
            </Button>
            <Button
                size="sm"
                variant="secondary"
                loading={enforce.isPending}
                onClick={() => {
                    runAction(() => {
                        enforce.mutate(
                            { policyId: policy.id },
                            {
                                onError: (error) => {
                                    setProblem(
                                        classifyRetentionError(error).detail
                                    )
                                },
                            }
                        )
                    })
                }}
            >
                {copy.policies.enforceAction}
            </Button>
            <Button
                size="sm"
                variant="secondary"
                loading={remove.isPending}
                onClick={() => {
                    setProblem(null)
                    remove.mutate(policy.id, {
                        onError: (error) => {
                            setProblem(classifyRetentionError(error).detail)
                        },
                    })
                }}
            >
                {copy.policies.deleteAction}
            </Button>
            {problem === null ? null : (
                <InlineAlert tone="warn" title={copy.errors.refused}>
                    {problem}
                </InlineAlert>
            )}
        </div>
    )
}

export function RuntimeLogRetentionPanel() {
    const policies = useRetentionPolicies()
    const status = useRetentionStatus()
    const runs = useRetentionRuns()
    const upsert = useUpsertRetentionPolicy()
    const [form, setForm] = useState<RetentionPolicyForm>(
        emptyRetentionPolicyForm
    )
    const [formError, setFormError] = useState<string | null>(null)

    const statusModel =
        status.data === undefined
            ? null
            : archiveStatusModel(status.data.archive)
    const timeline =
        runs.data === undefined ? [] : lastRunTimeline(runs.data.items)
    const policyItems = policies.data?.items ?? []
    const runItems = runs.data?.items ?? []

    const submit = () => {
        const parsed = policyFormToInput(form)
        if (!parsed.ok) {
            setFormError(parsed.error)
            return
        }
        setFormError(null)
        upsert.mutate(parsed.input, {
            onSuccess: () => {
                setForm(emptyRetentionPolicyForm())
            },
            onError: (error) => {
                setFormError(classifyRetentionError(error).detail)
            },
        })
    }

    return (
        <div className="space-y-4">
            <Panel
                title={copy.status.title}
                description={copy.status.description}
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={status.isFetching || policies.isFetching}
                        onClick={() => {
                            void status.refetch()
                            void policies.refetch()
                            void runs.refetch()
                        }}
                    >
                        {copy.page.refresh}
                    </Button>
                }
            >
                {status.isPending && status.data === undefined ? (
                    <div className="p-4">
                        <SkeletonRows rows={4} />
                    </div>
                ) : status.isError &&
                  status.data === undefined &&
                  isForbiddenError(status.error) ? (
                    <div className="p-4">
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.statusWhat)}
                        </InlineAlert>
                    </div>
                ) : status.isError && status.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what={copy.reads.statusWhat}
                            onRetry={() => {
                                void status.refetch()
                            }}
                        />
                    </div>
                ) : status.data === undefined || statusModel === null ? (
                    <div className="p-4">
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.statusWhat)}
                        </InlineAlert>
                    </div>
                ) : (
                    <div className="space-y-4 p-4">
                        {status.isError ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.reads.staleTitle}
                            >
                                {copy.reads.staleMessage}
                            </InlineAlert>
                        ) : null}
                        <KeyValueList
                            items={[
                                {
                                    label: copy.status.archiveLabel,
                                    value: (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <StatusMark
                                                tone={statusModel.tone}
                                                word={statusModel.word}
                                            />
                                            <span className="text-muted-foreground text-sm">
                                                {statusModel.detail}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    label: copy.status.manualPathLabel,
                                    value: statusModel.manualPath,
                                    hidden: status.data.archive.available,
                                },
                                {
                                    label: copy.status.lastRunLabel,
                                    value:
                                        status.data.lastRun === null ? (
                                            copy.status.noRun
                                        ) : (
                                            <span className="flex items-center gap-2">
                                                <StatusMark
                                                    tone={
                                                        runStatusModel(
                                                            status.data.lastRun
                                                        ).tone
                                                    }
                                                    word={
                                                        runStatusModel(
                                                            status.data.lastRun
                                                        ).word
                                                    }
                                                />
                                                <Time
                                                    value={
                                                        status.data.lastRun
                                                            .startedAt
                                                    }
                                                    mode="absolute"
                                                />
                                            </span>
                                        ),
                                },
                                {
                                    label: copy.status.generatedAtLabel,
                                    value: (
                                        <Time
                                            value={status.data.generatedAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                            ]}
                        />
                        <p className="text-muted-foreground text-sm">
                            {copy.status.workerNote}
                        </p>
                    </div>
                )}
            </Panel>

            <Panel
                title={copy.policies.title}
                description={copy.policies.description}
            >
                {policies.isPending && policies.data === undefined ? (
                    <div className="p-4">
                        <SkeletonRows rows={4} />
                    </div>
                ) : policies.isError &&
                  policies.data === undefined &&
                  isForbiddenError(policies.error) ? (
                    <div className="p-4">
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.policiesWhat)}
                        </InlineAlert>
                    </div>
                ) : policies.isError && policies.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what={copy.policies.listReadRefused}
                            onRetry={() => {
                                void policies.refetch()
                            }}
                        />
                    </div>
                ) : (
                    <div className="space-y-4 p-4">
                        {policies.isError ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.reads.staleTitle}
                            >
                                {copy.reads.staleMessage}
                            </InlineAlert>
                        ) : null}
                        {policyItems.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {copy.policies.empty}
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {policyItems.map((policy) => {
                                    const state = policyStatusModel(policy)
                                    return (
                                        <div
                                            key={policy.id}
                                            className="rounded-md border p-3"
                                        >
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="space-y-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="font-medium">
                                                            {policy.name === ''
                                                                ? policyScopeLabel(
                                                                      policy
                                                                  )
                                                                : policy.name}
                                                        </span>
                                                        <StatusMark
                                                            tone={state.tone}
                                                            word={state.word}
                                                        />
                                                    </div>
                                                    <div className="text-muted-foreground text-sm">
                                                        {policyScopeLabel(
                                                            policy
                                                        )}
                                                    </div>
                                                    <div className="text-muted-foreground text-sm">
                                                        {policyLimitsSummary(
                                                            policy
                                                        )}
                                                    </div>
                                                    <div className="text-muted-foreground text-sm">
                                                        {policy.archiveBeforeDelete
                                                            ? copy.policies
                                                                  .archiveBeforeDelete
                                                            : copy.policies
                                                                  .archiveDisabled}
                                                    </div>
                                                </div>
                                                <PolicyRowActions
                                                    policy={policy}
                                                />
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        )}

                        <div className="space-y-3 border-t pt-4">
                            <div>
                                <h3 className="font-medium">
                                    {copy.policies.createTitle}
                                </h3>
                                <p className="text-muted-foreground text-sm">
                                    {copy.policies.createDescription}
                                </p>
                            </div>
                            {formError === null ? null : (
                                <InlineAlert
                                    tone="warn"
                                    title={copy.errors.validation}
                                >
                                    {formError}
                                </InlineAlert>
                            )}
                            <Field label={copy.policies.form.nameLabel}>
                                <TextInput
                                    value={form.name}
                                    placeholder={
                                        copy.policies.form.namePlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            name: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label={copy.policies.form.projectIdLabel}>
                                <TextInput
                                    mono
                                    value={form.projectId}
                                    placeholder={
                                        copy.policies.form.projectIdPlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            projectId: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label={copy.policies.form.serviceIdLabel}>
                                <TextInput
                                    mono
                                    value={form.serviceId}
                                    placeholder={
                                        copy.policies.form.serviceIdPlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            serviceId: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label={copy.policies.form.daysLabel}>
                                <TextInput
                                    value={form.retentionDays}
                                    placeholder={
                                        copy.policies.form.daysPlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            retentionDays: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label={copy.policies.form.maxBytesLabel}>
                                <TextInput
                                    value={form.maxBytes}
                                    placeholder={
                                        copy.policies.form.maxBytesPlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            maxBytes: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label={copy.policies.form.maxEntriesLabel}>
                                <TextInput
                                    value={form.maxEntries}
                                    placeholder={
                                        copy.policies.form.maxEntriesPlaceholder
                                    }
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            maxEntries: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Switch
                                checked={form.enabled}
                                onCheckedChange={(checked) => {
                                    setForm({ ...form, enabled: checked })
                                }}
                                label={copy.policies.form.enabledLabel}
                            />
                            <Switch
                                checked={form.archiveBeforeDelete}
                                onCheckedChange={(checked) => {
                                    setForm({
                                        ...form,
                                        archiveBeforeDelete: checked,
                                    })
                                }}
                                label={
                                    copy.policies.form.archiveBeforeDeleteLabel
                                }
                            />
                            <Button loading={upsert.isPending} onClick={submit}>
                                {copy.policies.form.submit}
                            </Button>
                        </div>
                    </div>
                )}
            </Panel>

            <Panel title={copy.runs.title} description={copy.runs.description}>
                {runs.isPending && runs.data === undefined ? (
                    <div className="p-4">
                        <SkeletonRows rows={4} />
                    </div>
                ) : runs.isError &&
                  runs.data === undefined &&
                  isForbiddenError(runs.error) ? (
                    <div className="p-4">
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.runsWhat)}
                        </InlineAlert>
                    </div>
                ) : runs.isError && runs.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what={copy.runs.listReadRefused}
                            onRetry={() => {
                                void runs.refetch()
                            }}
                        />
                    </div>
                ) : (
                    <div className="space-y-4 p-4">
                        {runs.isError ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.reads.staleTitle}
                            >
                                {copy.reads.staleMessage}
                            </InlineAlert>
                        ) : null}
                        {runItems.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {copy.runs.empty}
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {timeline.map((item) => (
                                    <div
                                        key={item.id}
                                        className="rounded-md border p-3"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <StatusMark
                                                tone={item.status.tone}
                                                word={item.status.word}
                                            />
                                            <span className="text-sm">
                                                {item.mode}
                                            </span>
                                            <Time
                                                value={item.startedAt}
                                                mode="absolute"
                                            />
                                        </div>
                                        <div className="text-muted-foreground text-sm">
                                            {item.counts}
                                        </div>
                                        {item.detail === null ? null : (
                                            <div className="text-sm">
                                                {item.detail}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </Panel>
        </div>
    )
}
