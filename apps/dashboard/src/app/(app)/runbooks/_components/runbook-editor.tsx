'use client'

import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type {
    Runbook,
    RunbookActionKind,
    RunbookTriggerKind,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import {
    Button,
    Field,
    Form,
    FormActions,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    Select,
    Switch,
    TextInput,
    Textarea,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import { useCreateRunbook, useUpdateRunbook } from '@/domains/runbooks/hooks'
import {
    ACTION_KIND_OPTIONS,
    actionKindLabel,
    addActionDraft,
    defaultActionConfigJson,
    emptyRunbookForm,
    formErrors,
    formToCreateInput,
    formToUpdateInput,
    isConflictError,
    moveActionDraft,
    removeActionDraft,
    runbookToForm,
    TRIGGER_OPTIONS,
    updateActionDraft,
    updateFormErrors,
} from '@/domains/runbooks/model'
import { AppLink } from '@/lib/nav/app-link'

import type { RunbookEditorForm } from '@/domains/runbooks/model'

export function RunbookEditor({
    runbook,
    onDone,
    onCancel,
}: {
    /** Undefined creates a new runbook; defined edits that runbook. */
    runbook?: Runbook
    onDone?: (saved: Runbook) => void
    onCancel?: () => void
}) {
    const editing = runbook !== undefined
    const [form, setForm] = useState<RunbookEditorForm>(() =>
        runbook === undefined ? emptyRunbookForm() : runbookToForm(runbook)
    )
    const [errors, setErrors] = useState<string[]>([])
    const create = useCreateRunbook({
        onDone: (saved) => {
            onDone?.(saved)
        },
    })
    const update = useUpdateRunbook({
        onDone: (saved) => {
            onDone?.(saved)
        },
    })
    const mutation = editing ? update : create
    const serverError = mutation.error

    const patch = (next: Partial<RunbookEditorForm>) => {
        setForm((current) => ({ ...current, ...next }))
    }

    const setActions = (
        transform: (
            actions: RunbookEditorForm['actions']
        ) => RunbookEditorForm['actions']
    ) => {
        setForm((current) => ({
            ...current,
            actions: transform(current.actions),
            actionsDirty: true,
        }))
    }

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (runbook === undefined) {
            const validation = formErrors(form)
            setErrors(validation)
            if (validation.length > 0) return
            create.mutate(formToCreateInput(form))
            return
        }
        const validation = updateFormErrors(form, runbook.rowVersion)
        setErrors(validation)
        if (validation.length > 0) return
        update.mutate({
            id: runbook.id,
            body: formToUpdateInput(form, runbook.rowVersion),
        })
    }

    const pending = create.isPending || update.isPending

    return (
        <Panel
            title={editing ? copy.editor.editTitle : copy.editor.createTitle}
            description={copy.editor.description}
            padded
        >
            <Form onSubmit={submit}>
                {runbook?.warning !== null && runbook?.warning !== undefined ? (
                    <InlineAlert tone="warn" title={copy.detail.warningTitle}>
                        <p>{runbook.warning}</p>
                    </InlineAlert>
                ) : null}
                {errors.length > 0 ? (
                    <InlineAlert tone="danger" title={copy.editor.errors.title}>
                        <ul className="list-disc space-y-1 pl-4">
                            {errors.map((error) => (
                                <li key={error}>{error}</li>
                            ))}
                        </ul>
                    </InlineAlert>
                ) : null}
                {serverError !== null && serverError !== undefined ? (
                    <InlineAlert tone="danger" title={copy.editor.errors.title}>
                        <p>
                            {isConflictError(serverError)
                                ? copy.editor.errors.staleConflict
                                : errorMessage(serverError)}
                        </p>
                    </InlineAlert>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label={copy.editor.fields.name}
                        hint={copy.editor.fields.nameHint}
                        required
                    >
                        <TextInput
                            value={form.name}
                            onChange={(event) => {
                                patch({ name: event.target.value })
                            }}
                            placeholder={copy.editor.placeholders.name}
                            autoComplete="off"
                        />
                    </Field>
                    <Field label={copy.editor.fields.triggerKind} required>
                        <Select
                            value={form.triggerKind}
                            onValueChange={(value) => {
                                patch({
                                    triggerKind: value as RunbookTriggerKind,
                                })
                            }}
                            options={TRIGGER_OPTIONS}
                            placeholder={copy.common.placeholder}
                        />
                    </Field>
                </div>

                <Field label={copy.editor.fields.description}>
                    <Textarea
                        value={form.description}
                        onChange={(event) => {
                            patch({ description: event.target.value })
                        }}
                        placeholder={copy.editor.placeholders.description}
                        rows={3}
                    />
                </Field>

                {editing ? (
                    <p className="text-muted-foreground text-sm">
                        {copy.editor.fixedScopeNote}
                    </p>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label={copy.editor.fields.projectId}
                            hint={copy.editor.fields.projectIdHint}
                            optional
                        >
                            <TextInput
                                value={form.projectId}
                                onChange={(event) => {
                                    patch({ projectId: event.target.value })
                                }}
                                placeholder={copy.editor.placeholders.projectId}
                                autoComplete="off"
                                mono
                            />
                        </Field>
                        <Field
                            label={copy.editor.fields.serviceId}
                            hint={copy.editor.fields.serviceIdHint}
                            optional
                        >
                            <TextInput
                                value={form.serviceId}
                                onChange={(event) => {
                                    patch({ serviceId: event.target.value })
                                }}
                                placeholder={copy.editor.placeholders.serviceId}
                                autoComplete="off"
                                mono
                            />
                        </Field>
                    </div>
                )}

                <div className="space-y-3">
                    <h3 className="text-sm font-semibold">
                        {copy.editor.sections.trigger}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {copy.editor.triggerSummary[form.triggerKind]}
                    </p>
                    {form.triggerKind === 'schedule' ? (
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label={copy.editor.fields.scheduleExpression}
                                hint={copy.editor.fields.scheduleExpressionHint}
                                required
                            >
                                <TextInput
                                    value={form.scheduleExpression}
                                    onChange={(event) => {
                                        patch({
                                            scheduleExpression:
                                                event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        copy.editor.placeholders
                                            .scheduleExpression
                                    }
                                    autoComplete="off"
                                    mono
                                />
                            </Field>
                            <Field
                                label={copy.editor.fields.scheduleTimezone}
                                hint={copy.editor.fields.scheduleTimezoneHint}
                                required
                            >
                                <TextInput
                                    value={form.scheduleTimezone}
                                    onChange={(event) => {
                                        patch({
                                            scheduleTimezone:
                                                event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        copy.editor.placeholders
                                            .scheduleTimezone
                                    }
                                    autoComplete="off"
                                />
                            </Field>
                        </div>
                    ) : null}
                    {form.triggerKind === 'alert' ||
                    form.triggerKind === 'incident' ||
                    form.triggerKind === 'webhook' ? (
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label={copy.editor.fields.dedupeKey}
                                hint={copy.editor.fields.dedupeKeyHint}
                                optional
                            >
                                <TextInput
                                    value={form.dedupeKey}
                                    onChange={(event) => {
                                        patch({
                                            dedupeKey: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        copy.editor.placeholders.dedupeKey
                                    }
                                    autoComplete="off"
                                />
                            </Field>
                            <Field
                                label={copy.editor.fields.approvalTtlSeconds}
                                hint={copy.editor.fields.approvalTtlSecondsHint}
                                optional
                            >
                                <TextInput
                                    value={form.approvalTtlSeconds}
                                    onChange={(event) => {
                                        patch({
                                            approvalTtlSeconds:
                                                event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        copy.editor.placeholders
                                            .approvalTtlSeconds
                                    }
                                    inputMode="numeric"
                                    autoComplete="off"
                                />
                            </Field>
                        </div>
                    ) : null}
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-semibold">
                        {copy.editor.sections.approval}
                    </h3>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Switch
                            checked={form.enabled}
                            onCheckedChange={(checked) => {
                                patch({ enabled: checked })
                            }}
                            label={copy.editor.fields.enabled}
                        />
                        <Switch
                            checked={form.approvalRequired}
                            onCheckedChange={(checked) => {
                                patch({ approvalRequired: checked })
                            }}
                            label={copy.editor.fields.approvalRequired}
                        />
                        <Switch
                            checked={form.dryRunDefault}
                            onCheckedChange={(checked) => {
                                patch({ dryRunDefault: checked })
                            }}
                            label={copy.editor.fields.dryRunDefault}
                        />
                    </div>
                    <Field
                        label={copy.editor.fields.approverUserIds}
                        hint={copy.editor.fields.approverUserIdsHint}
                        optional
                    >
                        <TextInput
                            value={form.approverUserIds}
                            onChange={(event) => {
                                patch({
                                    approverUserIds: event.target.value,
                                })
                            }}
                            placeholder={
                                copy.editor.placeholders.approverUserIds
                            }
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={copy.editor.fields.retryLimit}>
                            <TextInput
                                value={form.retryLimit}
                                onChange={(event) => {
                                    patch({ retryLimit: event.target.value })
                                }}
                                placeholder={
                                    copy.editor.placeholders.retryLimit
                                }
                                inputMode="numeric"
                                autoComplete="off"
                            />
                        </Field>
                        <Field label={copy.editor.fields.timeoutSeconds}>
                            <TextInput
                                value={form.timeoutSeconds}
                                onChange={(event) => {
                                    patch({
                                        timeoutSeconds: event.target.value,
                                    })
                                }}
                                placeholder={
                                    copy.editor.placeholders.timeoutSeconds
                                }
                                inputMode="numeric"
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </div>

                <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h3 className="text-sm font-semibold">
                                {copy.editor.actions.title}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {copy.editor.actions.description}
                            </p>
                        </div>
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                                setActions((actions) => addActionDraft(actions))
                            }}
                        >
                            <Plus aria-hidden />
                            {copy.editor.actions.add}
                        </Button>
                    </div>
                    {form.actions.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {copy.editor.actions.empty}
                        </p>
                    ) : (
                        <ol className="space-y-3">
                            {form.actions.map((action, index) => (
                                <li
                                    key={`${String(index)}-${action.kind}`}
                                    className="border-border space-y-3 rounded-lg border p-3"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-sm font-medium">
                                            {copy.editor.actions.itemTitle(
                                                index,
                                                actionKindLabel(action.kind)
                                            )}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-1">
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                aria-label={copy.editor.actions.moveUpLabel(
                                                    index
                                                )}
                                                disabled={index === 0}
                                                onClick={() => {
                                                    setActions((actions) =>
                                                        moveActionDraft(
                                                            actions,
                                                            index,
                                                            -1
                                                        )
                                                    )
                                                }}
                                            >
                                                {copy.editor.actions.moveUp}
                                            </Button>
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                aria-label={copy.editor.actions.moveDownLabel(
                                                    index
                                                )}
                                                disabled={
                                                    index ===
                                                    form.actions.length - 1
                                                }
                                                onClick={() => {
                                                    setActions((actions) =>
                                                        moveActionDraft(
                                                            actions,
                                                            index,
                                                            1
                                                        )
                                                    )
                                                }}
                                            >
                                                {copy.editor.actions.moveDown}
                                            </Button>
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                aria-label={copy.editor.actions.removeLabel(
                                                    index
                                                )}
                                                onClick={() => {
                                                    setActions((actions) =>
                                                        removeActionDraft(
                                                            actions,
                                                            index
                                                        )
                                                    )
                                                }}
                                            >
                                                {copy.editor.actions.remove}
                                            </Button>
                                        </div>
                                    </div>
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <Field
                                            label={
                                                copy.editor.fields.actionKind
                                            }
                                        >
                                            <Select
                                                value={action.kind}
                                                onValueChange={(value) => {
                                                    const nextKind =
                                                        value as RunbookActionKind
                                                    setActions((actions) =>
                                                        updateActionDraft(
                                                            actions,
                                                            index,
                                                            {
                                                                kind: nextKind,
                                                                configJson:
                                                                    action.configJson.trim() ===
                                                                        '' ||
                                                                    action.configJson.trim() ===
                                                                        '{}'
                                                                        ? defaultActionConfigJson(
                                                                              nextKind
                                                                          )
                                                                        : action.configJson,
                                                            }
                                                        )
                                                    )
                                                }}
                                                options={ACTION_KIND_OPTIONS}
                                                placeholder={
                                                    copy.common.placeholder
                                                }
                                            />
                                        </Field>
                                        <Field
                                            label={
                                                copy.editor.fields.actionConfig
                                            }
                                            hint={
                                                copy.editor.fields
                                                    .actionConfigHint
                                            }
                                        >
                                            <Textarea
                                                value={action.configJson}
                                                onChange={(event) => {
                                                    setActions((actions) =>
                                                        updateActionDraft(
                                                            actions,
                                                            index,
                                                            {
                                                                configJson:
                                                                    event.target
                                                                        .value,
                                                            }
                                                        )
                                                    )
                                                }}
                                                placeholder={
                                                    copy.editor.placeholders
                                                        .actionConfig
                                                }
                                                rows={3}
                                                mono
                                            />
                                        </Field>
                                    </div>
                                    <div className="grid gap-4 sm:grid-cols-3">
                                        <Field
                                            label={copy.editor.fields.retries}
                                        >
                                            <TextInput
                                                value={action.retries}
                                                onChange={(event) => {
                                                    setActions((actions) =>
                                                        updateActionDraft(
                                                            actions,
                                                            index,
                                                            {
                                                                retries:
                                                                    event.target
                                                                        .value,
                                                            }
                                                        )
                                                    )
                                                }}
                                                placeholder={
                                                    copy.editor.placeholders
                                                        .actionRetries
                                                }
                                                inputMode="numeric"
                                                autoComplete="off"
                                            />
                                        </Field>
                                        <Field
                                            label={
                                                copy.editor.fields
                                                    .actionTimeoutSeconds
                                            }
                                        >
                                            <TextInput
                                                value={action.timeoutSeconds}
                                                onChange={(event) => {
                                                    setActions((actions) =>
                                                        updateActionDraft(
                                                            actions,
                                                            index,
                                                            {
                                                                timeoutSeconds:
                                                                    event.target
                                                                        .value,
                                                            }
                                                        )
                                                    )
                                                }}
                                                inputMode="numeric"
                                                autoComplete="off"
                                            />
                                        </Field>
                                        <Switch
                                            checked={action.continueOnFailure}
                                            onCheckedChange={(checked) => {
                                                setActions((actions) =>
                                                    updateActionDraft(
                                                        actions,
                                                        index,
                                                        {
                                                            continueOnFailure:
                                                                checked,
                                                        }
                                                    )
                                                )
                                            }}
                                            label={
                                                copy.editor.fields
                                                    .continueOnFailure
                                            }
                                        />
                                    </div>
                                </li>
                            ))}
                        </ol>
                    )}
                    <p className="text-muted-foreground text-xs">
                        {copy.detail.redactionNote}
                    </p>
                </div>

                <FormActions>
                    {onCancel === undefined ? (
                        <Button variant="secondary" asChild>
                            <AppLink href="/runbooks">
                                {copy.common.cancel}
                            </AppLink>
                        </Button>
                    ) : (
                        <Button variant="secondary" onClick={onCancel}>
                            {copy.common.cancel}
                        </Button>
                    )}
                    <Button type="submit" variant="primary" loading={pending}>
                        {copy.common.save}
                    </Button>
                </FormActions>
            </Form>
        </Panel>
    )
}

/** Create screen: saves through the runtime, then opens the new runbook detail. */
export function RunbookCreateScreen() {
    const router = useRouter()
    return (
        <PageFrame width="narrow">
            <PageHeader
                title={copy.editor.createTitle}
                description={copy.editor.createHint}
            />
            <RunbookEditor
                onDone={(saved) => {
                    router.push(`/runbooks/${saved.id}`)
                }}
                onCancel={() => {
                    router.push('/runbooks')
                }}
            />
        </PageFrame>
    )
}
