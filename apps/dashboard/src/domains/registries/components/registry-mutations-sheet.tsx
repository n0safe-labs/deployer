'use client'

import { useState } from 'react'

import type {
    RegistryMutationCopyInput,
    RegistryMutationDeleteManifestInput,
    RegistryMutationDeleteTagInput,
    RegistryMutationOperation,
    RegistryMutationRetagInput,
} from '@deployer/bff-contracts/modules/registry-mutations/registry-mutations'

import {
    Button,
    Checkbox,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    SegmentedControl,
    Select,
    Sheet,
    SheetContent,
    SkeletonRows,
    StatusMark,
    Switch,
    Textarea,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'

import {
    useCopyRegistryTag,
    useCreateRegistryPolicy,
    useDeleteRegistryManifest,
    useDeleteRegistryPolicy,
    useDeleteRegistryTag,
    useRegistryMutationManifests,
    useRegistryMutationOperations,
    useRegistryMutationPolicies,
    useRegistryMutationTags,
    useRetagRegistryTag,
    useUpdateRegistryPolicy,
} from '@/domains/registries/hooks'
import type { Registry } from '@/domains/registries/model'

import type { RegistryBrowserTarget } from '../models/browse-model'
import { shortDigest } from '../models/browse-model'
import {
    mutationsCopy,
    registryMutationFormErrorText,
} from '../models/mutations-copy'
import {
    buildCopyPayload,
    buildCreatePolicyPayload,
    buildDeleteManifestPayload,
    buildDeleteTagPayload,
    buildRetagPayload,
    buildUpdatePolicyPayload,
    newIdempotencyKey,
} from '../models/mutations-form'
import {
    buildRegistryMutationsView,
    operationView,
    type RegistryMutationManifestView,
    type RegistryMutationOperationView,
    type RegistryMutationPolicyView,
    type RegistryMutationTagView,
} from '../models/mutations-model'

type MutationsTab = 'tags' | 'policies' | 'operations'

type LastAttempt =
    | { kind: 'deleteTag'; input: RegistryMutationDeleteTagInput }
    | { kind: 'deleteManifest'; input: RegistryMutationDeleteManifestInput }
    | { kind: 'retag'; input: RegistryMutationRetagInput }
    | { kind: 'copy'; input: RegistryMutationCopyInput }

function PolicyFields({
    repositoryPattern,
    protectedTagsText,
    preventDelete,
    preventOverwrite,
    enabled,
    onRepositoryPatternChange,
    onProtectedTagsTextChange,
    onPreventDeleteChange,
    onPreventOverwriteChange,
    onEnabledChange,
}: {
    repositoryPattern: string
    protectedTagsText: string
    preventDelete: boolean
    preventOverwrite: boolean
    enabled: boolean
    onRepositoryPatternChange: (value: string) => void
    onProtectedTagsTextChange: (value: string) => void
    onPreventDeleteChange: (value: boolean) => void
    onPreventOverwriteChange: (value: boolean) => void
    onEnabledChange: (value: boolean) => void
}) {
    return (
        <>
            <Field
                label={mutationsCopy.policies.repositoryPatternLabel}
                hint={mutationsCopy.policies.repositoryPatternHint}
                required
            >
                <TextInput
                    value={repositoryPattern}
                    onChange={(event) => {
                        onRepositoryPatternChange(event.target.value)
                    }}
                    placeholder={
                        mutationsCopy.policies.repositoryPatternPlaceholder
                    }
                    mono
                    autoComplete="off"
                />
            </Field>
            <Field
                label={mutationsCopy.policies.protectedTagsLabel}
                hint={mutationsCopy.policies.protectedTagsHint}
                required
            >
                <Textarea
                    value={protectedTagsText}
                    onChange={(event) => {
                        onProtectedTagsTextChange(event.target.value)
                    }}
                    placeholder={
                        mutationsCopy.policies.protectedTagsPlaceholder
                    }
                    mono
                    rows={3}
                />
            </Field>
            <div className="space-y-3">
                <Switch
                    checked={preventDelete}
                    onCheckedChange={onPreventDeleteChange}
                    label={mutationsCopy.policies.preventDeleteLabel}
                    description={
                        mutationsCopy.policies.preventDeleteDescription
                    }
                />
                <Switch
                    checked={preventOverwrite}
                    onCheckedChange={onPreventOverwriteChange}
                    label={mutationsCopy.policies.preventOverwriteLabel}
                    description={
                        mutationsCopy.policies.preventOverwriteDescription
                    }
                />
                <Switch
                    checked={enabled}
                    onCheckedChange={onEnabledChange}
                    label={mutationsCopy.policies.enabledLabel}
                    description={mutationsCopy.policies.enabledDescription}
                />
            </div>
        </>
    )
}

/**
 * Sibling sheet for registry mutations: tags/manifests actions, protected-tag
 * policies and the operations ledger. Separate from the read-only browser.
 *
 * Every mutation goes through the domain trio hooks; operation-returning
 * mutations report failed/refused/partial outcomes as failures, never green
 * success, and the sheet never issues reads for a role without `registry:write`.
 */
export function RegistryMutationsSheet({
    registry,
    registries,
    open,
    onOpenChange,
}: {
    registry: RegistryBrowserTarget | null
    registries: readonly Registry[]
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const canWrite = useCan('registry:write')
    const activeRegistryId = canWrite && registry !== null ? registry.id : null

    const [tab, setTab] = useState<MutationsTab>('tags')
    const [typedRepository, setTypedRepository] = useState('')
    const [repository, setRepository] = useState('')

    const [lastOperation, setLastOperation] =
        useState<RegistryMutationOperation | null>(null)
    const [lastAttempt, setLastAttempt] = useState<LastAttempt | null>(null)

    const [retagSource, setRetagSource] = useState('')
    const [retagTargetTag, setRetagTargetTag] = useState('')
    const [retagError, setRetagError] = useState<string | null>(null)
    const [copySource, setCopySource] = useState('')
    const [copyTargetRegistryId, setCopyTargetRegistryId] = useState(
        registry?.id ?? ''
    )
    const [copyTargetRepository, setCopyTargetRepository] = useState('')
    const [copyTargetTag, setCopyTargetTag] = useState('')
    const [copyError, setCopyError] = useState<string | null>(null)

    const [deleteTagTarget, setDeleteTagTarget] =
        useState<RegistryMutationTagView | null>(null)
    const [deleteManifestTarget, setDeleteManifestTarget] =
        useState<RegistryMutationManifestView | null>(null)
    const [ackSharedTags, setAckSharedTags] = useState(false)
    const [ackReferrers, setAckReferrers] = useState(false)
    const [confirmError, setConfirmError] = useState<string | null>(null)

    const [policyPattern, setPolicyPattern] = useState('')
    const [policyTagsText, setPolicyTagsText] = useState('')
    const [policyPreventDelete, setPolicyPreventDelete] = useState(true)
    const [policyPreventOverwrite, setPolicyPreventOverwrite] = useState(true)
    const [policyEnabled, setPolicyEnabled] = useState(true)
    const [createPolicyError, setCreatePolicyError] = useState<string | null>(
        null
    )
    const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null)
    const [editPolicyPattern, setEditPolicyPattern] = useState('')
    const [editPolicyTagsText, setEditPolicyTagsText] = useState('')
    const [editPolicyPreventDelete, setEditPolicyPreventDelete] = useState(true)
    const [editPolicyPreventOverwrite, setEditPolicyPreventOverwrite] =
        useState(true)
    const [editPolicyEnabled, setEditPolicyEnabled] = useState(true)
    const [editPolicyError, setEditPolicyError] = useState<string | null>(null)
    const [deletePolicyTarget, setDeletePolicyTarget] =
        useState<RegistryMutationPolicyView | null>(null)

    const tagsQuery = useRegistryMutationTags(activeRegistryId, repository)
    const manifestsQuery = useRegistryMutationManifests(
        activeRegistryId,
        repository
    )
    const policiesQuery = useRegistryMutationPolicies(activeRegistryId)
    const operationsQuery = useRegistryMutationOperations(activeRegistryId)

    function handleOperationResult(operation: RegistryMutationOperation) {
        setLastOperation(operation)
    }

    const deleteTagMutation = useDeleteRegistryTag(handleOperationResult)
    const deleteManifestMutation = useDeleteRegistryManifest(
        handleOperationResult
    )
    const retagMutation = useRetagRegistryTag(handleOperationResult)
    const copyMutation = useCopyRegistryTag(handleOperationResult)
    const createPolicyMutation = useCreateRegistryPolicy(() => {
        setPolicyPattern('')
        setPolicyTagsText('')
        setPolicyPreventDelete(true)
        setPolicyPreventOverwrite(true)
        setPolicyEnabled(true)
        setCreatePolicyError(null)
    })
    const updatePolicyMutation = useUpdateRegistryPolicy(() => {
        setEditingPolicyId(null)
        setEditPolicyError(null)
    })
    const deletePolicyMutation = useDeleteRegistryPolicy(() => {
        setDeletePolicyTarget(null)
    })

    const hasRepository = repository !== ''
    const active = activeRegistryId !== null && activeRegistryId !== ''

    const tagLoading =
        active &&
        hasRepository &&
        (tagsQuery.isPending || policiesQuery.isPending)
    const tagResult = buildRegistryMutationsView({
        registryId: activeRegistryId,
        repository: hasRepository ? repository : null,
        tags: tagsQuery.data ?? null,
        policies: policiesQuery.data?.policies ?? null,
        loading: tagLoading,
        error: tagsQuery.isError ? errorMessage(tagsQuery.error) : null,
    })

    const manifestLoading = active && hasRepository && manifestsQuery.isPending
    const manifestResult = buildRegistryMutationsView({
        registryId: activeRegistryId,
        repository: hasRepository ? repository : null,
        manifests: manifestsQuery.data ?? null,
        loading: manifestLoading,
        error: manifestsQuery.isError
            ? errorMessage(manifestsQuery.error)
            : null,
    })

    const policyLoading = active && policiesQuery.isPending
    const policyResult = buildRegistryMutationsView({
        registryId: activeRegistryId,
        policies: policiesQuery.data?.policies ?? null,
        loading: policyLoading,
        error: policiesQuery.isError ? errorMessage(policiesQuery.error) : null,
    })

    const operationLoading = active && operationsQuery.isPending
    const operationResult = buildRegistryMutationsView({
        registryId: activeRegistryId,
        operations: operationsQuery.data?.operations ?? null,
        loading: operationLoading,
        error: operationsQuery.isError
            ? errorMessage(operationsQuery.error)
            : null,
    })

    function loadRepository() {
        const next = typedRepository.trim()
        if (next === '') return
        const changed = next !== repository
        setRepository(next)
        setTypedRepository(next)
        if (changed) {
            setRetagSource('')
            setRetagTargetTag('')
            setRetagError(null)
            setCopySource('')
            setCopyTargetRepository('')
            setCopyTargetTag('')
            setCopyError(null)
            setLastOperation(null)
            setLastAttempt(null)
        }
    }

    function openDeleteTag(tag: RegistryMutationTagView) {
        setDeleteTagTarget(tag)
        setAckSharedTags(false)
        setAckReferrers(false)
        setConfirmError(null)
    }

    function closeDeleteTag() {
        setDeleteTagTarget(null)
        setAckSharedTags(false)
        setAckReferrers(false)
        setConfirmError(null)
    }

    function openDeleteManifest(manifest: RegistryMutationManifestView) {
        setDeleteManifestTarget(manifest)
        setAckSharedTags(false)
        setAckReferrers(false)
        setConfirmError(null)
    }

    function closeDeleteManifest() {
        setDeleteManifestTarget(null)
        setAckSharedTags(false)
        setAckReferrers(false)
        setConfirmError(null)
    }

    function submitRetag() {
        if (registry === null || repository === '') return
        const built = buildRetagPayload({
            registryId: registry.id,
            repository,
            sourceReference: retagSource,
            targetTag: retagTargetTag,
            idempotencyKey: newIdempotencyKey(),
        })
        if (!built.ok) {
            setRetagError(registryMutationFormErrorText(built.error))
            return
        }
        setRetagError(null)
        setLastAttempt({ kind: 'retag', input: built.value })
        retagMutation.mutate(built.value)
    }

    function submitCopy() {
        if (registry === null || repository === '') return
        const built = buildCopyPayload({
            sourceRegistryId: registry.id,
            sourceRepository: repository,
            sourceReference: copySource,
            targetRegistryId: copyTargetRegistryId,
            targetRepository: copyTargetRepository,
            targetTag: copyTargetTag,
            idempotencyKey: newIdempotencyKey(),
        })
        if (!built.ok) {
            setCopyError(registryMutationFormErrorText(built.error))
            return
        }
        setCopyError(null)
        setLastAttempt({ kind: 'copy', input: built.value })
        copyMutation.mutate(built.value)
    }

    function retryLastOperation(): void {
        if (lastAttempt === null) return
        switch (lastAttempt.kind) {
            case 'deleteTag': {
                const next = {
                    ...lastAttempt.input,
                    idempotencyKey: newIdempotencyKey(),
                }
                setLastAttempt({ kind: 'deleteTag', input: next })
                deleteTagMutation.mutate(next)
                return
            }
            case 'deleteManifest': {
                const next = {
                    ...lastAttempt.input,
                    idempotencyKey: newIdempotencyKey(),
                }
                setLastAttempt({ kind: 'deleteManifest', input: next })
                deleteManifestMutation.mutate(next)
                return
            }
            case 'retag': {
                const next = {
                    ...lastAttempt.input,
                    idempotencyKey: newIdempotencyKey(),
                }
                setLastAttempt({ kind: 'retag', input: next })
                retagMutation.mutate(next)
                return
            }
            case 'copy': {
                const next = {
                    ...lastAttempt.input,
                    idempotencyKey: newIdempotencyKey(),
                }
                setLastAttempt({ kind: 'copy', input: next })
                copyMutation.mutate(next)
                return
            }
        }
    }

    function submitCreatePolicy() {
        if (registry === null) return
        const built = buildCreatePolicyPayload({
            registryId: registry.id,
            repositoryPattern: policyPattern,
            protectedTagsText: policyTagsText,
            preventDelete: policyPreventDelete,
            preventOverwrite: policyPreventOverwrite,
            enabled: policyEnabled,
        })
        if (!built.ok) {
            setCreatePolicyError(registryMutationFormErrorText(built.error))
            return
        }
        setCreatePolicyError(null)
        createPolicyMutation.mutate(built.value)
    }

    function startEditPolicy(policy: RegistryMutationPolicyView) {
        setEditingPolicyId(policy.id)
        setEditPolicyPattern(policy.repositoryPattern)
        setEditPolicyTagsText(
            mutationsCopy.policies.formatProtectedTags(policy.protectedTags)
        )
        setEditPolicyPreventDelete(policy.preventDelete)
        setEditPolicyPreventOverwrite(policy.preventOverwrite)
        setEditPolicyEnabled(policy.enabled)
        setEditPolicyError(null)
    }

    function cancelEditPolicy() {
        setEditingPolicyId(null)
        setEditPolicyError(null)
    }

    function submitUpdatePolicy() {
        if (editingPolicyId === null) return
        const built = buildUpdatePolicyPayload({
            policyId: editingPolicyId,
            repositoryPattern: editPolicyPattern,
            protectedTagsText: editPolicyTagsText,
            preventDelete: editPolicyPreventDelete,
            preventOverwrite: editPolicyPreventOverwrite,
            enabled: editPolicyEnabled,
        })
        if (!built.ok) {
            setEditPolicyError(registryMutationFormErrorText(built.error))
            return
        }
        setEditPolicyError(null)
        updatePolicyMutation.mutate(built.value)
    }

    const retryPending =
        lastAttempt === null
            ? false
            : lastAttempt.kind === 'deleteTag'
              ? deleteTagMutation.pending
              : lastAttempt.kind === 'deleteManifest'
                ? deleteManifestMutation.pending
                : lastAttempt.kind === 'retag'
                  ? retagMutation.pending
                  : copyMutation.pending

    if (registry === null) return null

    if (!canWrite) {
        return (
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent
                    title={mutationsCopy.sheet.title(registry.name)}
                    description={mutationsCopy.sheet.description(registry.host)}
                    size="xl"
                    footer={
                        <Button
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            {mutationsCopy.sheet.close}
                        </Button>
                    }
                >
                    <InlineAlert
                        tone="warn"
                        title={mutationsCopy.refusal.title}
                    >
                        {mutationsCopy.refusal.detail}
                    </InlineAlert>
                </SheetContent>
            </Sheet>
        )
    }

    const deleteTagTitle =
        deleteTagTarget === null
            ? mutationsCopy.confirmDeleteTag.fallbackTitle
            : mutationsCopy.confirmDeleteTag.title(
                  deleteTagTarget.name,
                  repository
              )
    const deleteManifestTitle =
        deleteManifestTarget === null
            ? mutationsCopy.confirmDeleteManifest.fallbackTitle
            : mutationsCopy.confirmDeleteManifest.title(
                  deleteManifestTarget.digest
              )
    const deletePolicyTitle =
        deletePolicyTarget === null
            ? mutationsCopy.confirmDeletePolicy.fallbackTitle
            : mutationsCopy.confirmDeletePolicy.title(
                  deletePolicyTarget.repositoryPattern
              )

    function renderOperationResult() {
        if (lastOperation === null) return null
        const view = operationView(lastOperation)
        const refusal = view.refusal
        return (
            <section
                aria-labelledby="registry-mutation-result-heading"
                className="border-border bg-card space-y-3 rounded-lg border p-4"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                        id="registry-mutation-result-heading"
                        className="text-sm font-medium"
                    >
                        {mutationsCopy.result.heading}
                    </h3>
                    <StatusMark tone={view.tone} word={view.statusWord} />
                </div>
                <div className="space-y-1 text-sm">
                    <p className="font-medium">{view.actionLabel}</p>
                    <p className="font-mono text-xs break-all">
                        {mutationsCopy.result.sourceAndTarget(
                            view.sourceLabel,
                            view.targetLabel
                        )}
                    </p>
                    {view.resolvedDigest === null ? null : (
                        <p className="text-muted-foreground text-xs">
                            {mutationsCopy.result.resolvedDigest(
                                shortDigest(view.resolvedDigest)
                            )}
                        </p>
                    )}
                    <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                        <span>{mutationsCopy.result.startedLabel}</span>
                        <Time value={view.startedAt} />
                    </p>
                </div>
                {view.detail === null ? null : (
                    <p className="text-muted-foreground text-xs break-words">
                        {view.detail}
                    </p>
                )}
                {view.error === null ? null : (
                    <p className="text-fault text-xs break-words">
                        {mutationsCopy.result.errorLine(view.error)}
                    </p>
                )}
                {refusal === null ? null : (
                    <div className="border-border space-y-1 rounded-md border p-3 text-xs">
                        <p className="font-medium">{refusal.title}</p>
                        <p>{refusal.detail}</p>
                        {refusal.dependency === null ? null : (
                            <p>
                                {mutationsCopy.result.dependencyLine(
                                    refusal.dependency
                                )}
                            </p>
                        )}
                        {refusal.manualPath === null ? null : (
                            <p>
                                {mutationsCopy.result.manualPathLine(
                                    refusal.manualPath
                                )}
                            </p>
                        )}
                        {refusal.retryAfterSeconds === null ? null : (
                            <p>
                                {mutationsCopy.result.retryAfterLine(
                                    refusal.retryAfterSeconds
                                )}
                            </p>
                        )}
                    </div>
                )}
                {view.canRetryWithNewKey ? (
                    lastAttempt === null ? (
                        <p className="text-muted-foreground text-xs">
                            {mutationsCopy.result.retryHint}
                        </p>
                    ) : (
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={retryPending}
                            onClick={retryLastOperation}
                        >
                            {mutationsCopy.result.retryButton}
                        </Button>
                    )
                ) : null}
            </section>
        )
    }

    function renderTagState() {
        const state = tagResult.tagState
        if (state.kind === 'loading') {
            return (
                <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                        {state.title}
                    </p>
                    <SkeletonRows rows={3} />
                </div>
            )
        }
        if (state.kind === 'error') {
            return (
                <InlineAlert
                    tone="danger"
                    title={state.title}
                    action={
                        <Button
                            size="sm"
                            onClick={() => {
                                void tagsQuery.refetch()
                            }}
                        >
                            {mutationsCopy.common.tryAgain}
                        </Button>
                    }
                >
                    {state.detail}
                </InlineAlert>
            )
        }
        if (state.kind === 'empty') {
            return (
                <EmptyState
                    title={state.title}
                    hint={state.detail ?? undefined}
                />
            )
        }
        if (state.kind !== 'ready') return null
        return (
            <DataTable
                caption={mutationsCopy.tags.caption(repository)}
                rows={tagResult.tags}
                getRowId={(tag) => tag.name}
                rowActions={(tag) => [
                    {
                        label: mutationsCopy.tags.deleteAction,
                        tone: 'danger',
                        onSelect: () => {
                            openDeleteTag(tag)
                        },
                    },
                    {
                        label: mutationsCopy.tags.retagAction,
                        onSelect: () => {
                            setRetagSource(tag.name)
                        },
                    },
                    {
                        label: mutationsCopy.tags.copyAction,
                        onSelect: () => {
                            setCopySource(tag.name)
                        },
                    },
                ]}
                rowActionsLabel={(tag) =>
                    mutationsCopy.tags.rowActionsLabel(tag.name)
                }
                maxHeight="20rem"
                columns={[
                    {
                        id: 'tag',
                        header: mutationsCopy.tags.columns.tag,
                        primary: true,
                        cell: (tag) => (
                            <span className="flex flex-col gap-0.5">
                                <span className="font-mono text-xs break-all">
                                    {tag.name}
                                </span>
                                {tag.manifestNote === null ? null : (
                                    <span className="text-muted-foreground text-xs">
                                        {tag.manifestNote}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'digest',
                        header: mutationsCopy.tags.columns.digest,
                        hideBelow: 'sm',
                        cell: (tag) => (
                            <span
                                className="font-mono text-xs"
                                title={tag.digest ?? undefined}
                            >
                                {tag.digestLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'size',
                        header: mutationsCopy.tags.columns.size,
                        align: 'end',
                        hideBelow: 'md',
                        cell: (tag) => (
                            <span className="font-mono text-xs">
                                {tag.sizeLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'updated',
                        header: mutationsCopy.tags.columns.updated,
                        hideBelow: 'lg',
                        cell: (tag) =>
                            tag.updatedAt === null ? (
                                <span className="text-muted-foreground text-xs">
                                    {mutationsCopy.common.notReported}
                                </span>
                            ) : (
                                <Time value={tag.updatedAt} />
                            ),
                    },
                    {
                        id: 'protection',
                        header: mutationsCopy.tags.columns.protection,
                        cell: (tag) => (
                            <span className="flex flex-col gap-0.5 text-xs">
                                {tag.protectedDelete ? (
                                    <span>
                                        {mutationsCopy.tags.deleteProtected}
                                    </span>
                                ) : null}
                                {tag.deleteDisabledReason === null ? null : (
                                    <span className="text-muted-foreground">
                                        {tag.deleteDisabledReason}
                                    </span>
                                )}
                                {tag.protectedOverwrite ? (
                                    <span>
                                        {mutationsCopy.tags.overwriteProtected}
                                    </span>
                                ) : null}
                                {tag.overwriteDisabledReason === null ? null : (
                                    <span className="text-muted-foreground">
                                        {tag.overwriteDisabledReason}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                ]}
            />
        )
    }

    function renderManifestState() {
        const state = manifestResult.manifestState
        if (state.kind === 'loading') {
            return (
                <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                        {state.title}
                    </p>
                    <SkeletonRows rows={3} />
                </div>
            )
        }
        if (state.kind === 'error') {
            return (
                <InlineAlert
                    tone="danger"
                    title={state.title}
                    action={
                        <Button
                            size="sm"
                            onClick={() => {
                                void manifestsQuery.refetch()
                            }}
                        >
                            {mutationsCopy.common.tryAgain}
                        </Button>
                    }
                >
                    {state.detail}
                </InlineAlert>
            )
        }
        if (state.kind === 'empty') {
            return (
                <EmptyState
                    title={state.title}
                    hint={state.detail ?? undefined}
                />
            )
        }
        if (state.kind !== 'ready') return null
        return (
            <DataTable
                caption={mutationsCopy.manifests.caption(repository)}
                rows={manifestResult.manifests}
                getRowId={(manifest) => manifest.digest}
                rowActions={(manifest) => [
                    {
                        label: mutationsCopy.manifests.deleteAction,
                        tone: 'danger',
                        onSelect: () => {
                            openDeleteManifest(manifest)
                        },
                    },
                    {
                        label: mutationsCopy.manifests.copyAction,
                        onSelect: () => {
                            setCopySource(manifest.digest)
                        },
                    },
                ]}
                rowActionsLabel={(manifest) =>
                    mutationsCopy.manifests.rowActionsLabel(
                        manifest.digestLabel
                    )
                }
                maxHeight="20rem"
                columns={[
                    {
                        id: 'digest',
                        header: mutationsCopy.manifests.columns.digest,
                        primary: true,
                        cell: (manifest) => (
                            <span
                                className="font-mono text-xs break-all"
                                title={manifest.digest}
                            >
                                {manifest.digestLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'tags',
                        header: mutationsCopy.manifests.columns.tags,
                        cell: (manifest) => (
                            <span className="font-mono text-xs break-all">
                                {manifest.tagsLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'size',
                        header: mutationsCopy.manifests.columns.size,
                        align: 'end',
                        hideBelow: 'md',
                        cell: (manifest) => (
                            <span className="font-mono text-xs">
                                {manifest.sizeLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'mediaType',
                        header: mutationsCopy.manifests.columns.mediaType,
                        hideBelow: 'lg',
                        cell: (manifest) =>
                            manifest.mediaType === null ? (
                                <span className="text-muted-foreground text-xs">
                                    {mutationsCopy.common.notReported}
                                </span>
                            ) : (
                                <span className="font-mono text-xs break-all">
                                    {manifest.mediaType}
                                </span>
                            ),
                    },
                ]}
            />
        )
    }

    function renderTagsTab() {
        return (
            <div className="space-y-5">
                <Field
                    label={mutationsCopy.repository.label}
                    hint={mutationsCopy.repository.hint}
                >
                    <div className="flex gap-2">
                        <TextInput
                            value={typedRepository}
                            onChange={(event) => {
                                setTypedRepository(event.target.value)
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    loadRepository()
                                }
                            }}
                            placeholder={mutationsCopy.repository.placeholder}
                            mono
                            autoComplete="off"
                        />
                        <Button
                            disabled={typedRepository.trim() === ''}
                            onClick={loadRepository}
                        >
                            {mutationsCopy.repository.loadButton}
                        </Button>
                    </div>
                </Field>

                {!hasRepository ? (
                    <EmptyState
                        title={mutationsCopy.repository.emptyTitle}
                        hint={mutationsCopy.repository.emptyHint}
                    />
                ) : (
                    <div className="space-y-5">
                        {renderOperationResult()}

                        <section
                            aria-labelledby="registry-mutations-tags-heading"
                            className="space-y-2"
                        >
                            <h3
                                id="registry-mutations-tags-heading"
                                className="text-sm font-medium"
                            >
                                {mutationsCopy.tags.heading}
                            </h3>
                            {policiesQuery.isError ? (
                                <InlineAlert
                                    tone="warn"
                                    title={
                                        mutationsCopy.tags
                                            .policyUnavailableTitle
                                    }
                                >
                                    {mutationsCopy.tags.policyUnavailableDetail}
                                </InlineAlert>
                            ) : null}
                            {renderTagState()}
                        </section>

                        <section
                            aria-labelledby="registry-mutations-manifests-heading"
                            className="space-y-2"
                        >
                            <h3
                                id="registry-mutations-manifests-heading"
                                className="text-sm font-medium"
                            >
                                {mutationsCopy.manifests.heading}
                            </h3>
                            {renderManifestState()}
                        </section>

                        <section
                            aria-labelledby="registry-mutations-actions-heading"
                            className="space-y-4"
                        >
                            <h3
                                id="registry-mutations-actions-heading"
                                className="text-sm font-medium"
                            >
                                {mutationsCopy.forms.actionsHeading}
                            </h3>
                            <div className="grid gap-5 md:grid-cols-2">
                                <div className="border-border bg-card space-y-3 rounded-lg border p-4">
                                    <h4 className="text-sm font-medium">
                                        {mutationsCopy.forms.retagHeading}
                                    </h4>
                                    <Field
                                        label={
                                            mutationsCopy.forms
                                                .sourceReferenceLabel
                                        }
                                        hint={
                                            mutationsCopy.forms
                                                .sourceReferenceHint
                                        }
                                    >
                                        <TextInput
                                            value={retagSource}
                                            onChange={(event) => {
                                                setRetagSource(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .sourceReferencePlaceholder
                                            }
                                            mono
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <Field
                                        label={
                                            mutationsCopy.forms.targetTagLabel
                                        }
                                    >
                                        <TextInput
                                            value={retagTargetTag}
                                            onChange={(event) => {
                                                setRetagTargetTag(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .targetTagPlaceholder
                                            }
                                            mono
                                            autoComplete="off"
                                        />
                                    </Field>
                                    {retagError === null ? null : (
                                        <InlineAlert
                                            tone="danger"
                                            title={
                                                mutationsCopy.common
                                                    .localErrorTitle
                                            }
                                        >
                                            {retagError}
                                        </InlineAlert>
                                    )}
                                    <Button
                                        variant="secondary"
                                        loading={retagMutation.pending}
                                        onClick={submitRetag}
                                    >
                                        {mutationsCopy.forms.submitRetag}
                                    </Button>
                                </div>

                                <div className="border-border bg-card space-y-3 rounded-lg border p-4">
                                    <h4 className="text-sm font-medium">
                                        {mutationsCopy.forms.copyHeading}
                                    </h4>
                                    <Field
                                        label={
                                            mutationsCopy.forms
                                                .sourceReferenceLabel
                                        }
                                        hint={
                                            mutationsCopy.forms
                                                .sourceReferenceHint
                                        }
                                    >
                                        <TextInput
                                            value={copySource}
                                            onChange={(event) => {
                                                setCopySource(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .sourceReferencePlaceholder
                                            }
                                            mono
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <Field
                                        label={
                                            mutationsCopy.forms
                                                .targetRegistryLabel
                                        }
                                    >
                                        <Select
                                            value={
                                                copyTargetRegistryId === ''
                                                    ? undefined
                                                    : copyTargetRegistryId
                                            }
                                            onValueChange={
                                                setCopyTargetRegistryId
                                            }
                                            options={registries.map(
                                                (entry) => ({
                                                    value: entry.id,
                                                    label: mutationsCopy.forms.registryOptionLabel(
                                                        entry.name,
                                                        entry.host
                                                    ),
                                                })
                                            )}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .targetRegistryPlaceholder
                                            }
                                        />
                                    </Field>
                                    <Field
                                        label={
                                            mutationsCopy.forms
                                                .targetRepositoryLabel
                                        }
                                    >
                                        <TextInput
                                            value={copyTargetRepository}
                                            onChange={(event) => {
                                                setCopyTargetRepository(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .targetRepositoryPlaceholder
                                            }
                                            mono
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <Field
                                        label={
                                            mutationsCopy.forms.targetTagLabel
                                        }
                                    >
                                        <TextInput
                                            value={copyTargetTag}
                                            onChange={(event) => {
                                                setCopyTargetTag(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                mutationsCopy.forms
                                                    .targetTagPlaceholder
                                            }
                                            mono
                                            autoComplete="off"
                                        />
                                    </Field>
                                    {copyError === null ? null : (
                                        <InlineAlert
                                            tone="danger"
                                            title={
                                                mutationsCopy.common
                                                    .localErrorTitle
                                            }
                                        >
                                            {copyError}
                                        </InlineAlert>
                                    )}
                                    <Button
                                        variant="secondary"
                                        loading={copyMutation.pending}
                                        onClick={submitCopy}
                                    >
                                        {mutationsCopy.forms.submitCopy}
                                    </Button>
                                </div>
                            </div>
                        </section>
                    </div>
                )}
            </div>
        )
    }

    function renderPoliciesTab() {
        return (
            <div className="space-y-5">
                <section
                    aria-labelledby="registry-mutations-policies-heading"
                    className="space-y-3"
                >
                    <div className="space-y-1">
                        <h3
                            id="registry-mutations-policies-heading"
                            className="text-sm font-medium"
                        >
                            {mutationsCopy.policies.heading}
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            {mutationsCopy.policies.description}
                        </p>
                    </div>
                    {renderPolicyState()}
                </section>

                <section
                    aria-labelledby="registry-mutations-create-policy-heading"
                    className="border-border bg-card space-y-4 rounded-lg border p-4"
                >
                    <h3
                        id="registry-mutations-create-policy-heading"
                        className="text-sm font-medium"
                    >
                        {mutationsCopy.policies.createHeading}
                    </h3>
                    <PolicyFields
                        repositoryPattern={policyPattern}
                        protectedTagsText={policyTagsText}
                        preventDelete={policyPreventDelete}
                        preventOverwrite={policyPreventOverwrite}
                        enabled={policyEnabled}
                        onRepositoryPatternChange={setPolicyPattern}
                        onProtectedTagsTextChange={setPolicyTagsText}
                        onPreventDeleteChange={setPolicyPreventDelete}
                        onPreventOverwriteChange={setPolicyPreventOverwrite}
                        onEnabledChange={setPolicyEnabled}
                    />
                    {createPolicyError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={mutationsCopy.policies.formErrorTitle}
                        >
                            {createPolicyError}
                        </InlineAlert>
                    )}
                    <Button
                        variant="secondary"
                        loading={createPolicyMutation.pending}
                        onClick={submitCreatePolicy}
                    >
                        {mutationsCopy.policies.createButton}
                    </Button>
                </section>
            </div>
        )
    }

    function renderPolicyState() {
        const state = policyResult.policyState
        if (state.kind === 'loading') {
            return (
                <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                        {state.title}
                    </p>
                    <SkeletonRows rows={3} />
                </div>
            )
        }
        if (state.kind === 'error') {
            return (
                <InlineAlert
                    tone="danger"
                    title={state.title}
                    action={
                        <Button
                            size="sm"
                            onClick={() => {
                                void policiesQuery.refetch()
                            }}
                        >
                            {mutationsCopy.common.tryAgain}
                        </Button>
                    }
                >
                    {state.detail}
                </InlineAlert>
            )
        }
        if (state.kind === 'empty') {
            return (
                <EmptyState
                    title={state.title}
                    hint={state.detail ?? undefined}
                />
            )
        }
        if (state.kind !== 'ready') return null
        return (
            <ul className="space-y-3">
                {policyResult.policies.map((policy) => (
                    <li
                        key={policy.id}
                        className="border-border bg-card space-y-3 rounded-lg border p-4"
                    >
                        {editingPolicyId === policy.id ? (
                            <div className="space-y-4">
                                <h4 className="text-sm font-medium">
                                    {mutationsCopy.policies.editHeading}
                                </h4>
                                <PolicyFields
                                    repositoryPattern={editPolicyPattern}
                                    protectedTagsText={editPolicyTagsText}
                                    preventDelete={editPolicyPreventDelete}
                                    preventOverwrite={
                                        editPolicyPreventOverwrite
                                    }
                                    enabled={editPolicyEnabled}
                                    onRepositoryPatternChange={
                                        setEditPolicyPattern
                                    }
                                    onProtectedTagsTextChange={
                                        setEditPolicyTagsText
                                    }
                                    onPreventDeleteChange={
                                        setEditPolicyPreventDelete
                                    }
                                    onPreventOverwriteChange={
                                        setEditPolicyPreventOverwrite
                                    }
                                    onEnabledChange={setEditPolicyEnabled}
                                />
                                {editPolicyError === null ? null : (
                                    <InlineAlert
                                        tone="danger"
                                        title={
                                            mutationsCopy.policies
                                                .formErrorTitle
                                        }
                                    >
                                        {editPolicyError}
                                    </InlineAlert>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        variant="primary"
                                        loading={updatePolicyMutation.pending}
                                        onClick={submitUpdatePolicy}
                                    >
                                        {mutationsCopy.policies.saveButton}
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        onClick={cancelEditPolicy}
                                    >
                                        {
                                            mutationsCopy.policies
                                                .cancelEditButton
                                        }
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="space-y-1">
                                    <p className="font-mono text-sm font-medium break-all">
                                        {policy.repositoryPattern}
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        {policy.summary}
                                    </p>
                                    <p className="text-muted-foreground text-xs break-all">
                                        {mutationsCopy.policies.protectedTagsLine(
                                            policy.protectedTagsLabel
                                        )}
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            startEditPolicy(policy)
                                        }}
                                    >
                                        {mutationsCopy.policies.editButton}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            setDeletePolicyTarget(policy)
                                        }}
                                    >
                                        {mutationsCopy.policies.deleteButton}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        )
    }

    function renderOperationRow(operation: RegistryMutationOperationView) {
        const refusal = operation.refusal
        return (
            <li
                key={operation.id}
                className="border-border bg-card space-y-3 rounded-lg border p-4"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusMark
                            tone={operation.tone}
                            word={operation.statusWord}
                        />
                        <span className="text-sm font-medium">
                            {operation.actionLabel}
                        </span>
                    </div>
                    <Time value={operation.startedAt} />
                </div>
                <div className="space-y-1 text-xs">
                    <p className="font-mono break-all">
                        {mutationsCopy.operations.route(
                            operation.sourceLabel,
                            operation.targetLabel
                        )}
                    </p>
                    {operation.resolvedDigest === null ? null : (
                        <p className="text-muted-foreground">
                            {mutationsCopy.operations.resolvedDigest(
                                shortDigest(operation.resolvedDigest)
                            )}
                        </p>
                    )}
                    {operation.detail === null ? null : (
                        <p className="text-muted-foreground break-words">
                            {mutationsCopy.operations.detailLine(
                                operation.detail
                            )}
                        </p>
                    )}
                    {operation.error === null ? null : (
                        <p className="text-fault break-words">
                            {mutationsCopy.operations.errorLine(
                                operation.error
                            )}
                        </p>
                    )}
                </div>
                {refusal === null ? null : (
                    <div className="border-border space-y-1 rounded-md border p-3 text-xs">
                        <p className="font-medium">{refusal.title}</p>
                        <p>{refusal.detail}</p>
                        {refusal.dependency === null ? null : (
                            <p>
                                {mutationsCopy.operations.dependencyLine(
                                    refusal.dependency
                                )}
                            </p>
                        )}
                        {refusal.manualPath === null ? null : (
                            <p>
                                {mutationsCopy.operations.manualPathLine(
                                    refusal.manualPath
                                )}
                            </p>
                        )}
                        {refusal.retryAfterSeconds === null ? null : (
                            <p>
                                {mutationsCopy.operations.retryAfterLine(
                                    refusal.retryAfterSeconds
                                )}
                            </p>
                        )}
                    </div>
                )}
                {operation.canRetryWithNewKey ? (
                    <p className="text-muted-foreground text-xs">
                        {mutationsCopy.operations.retryIndicator}
                    </p>
                ) : null}
            </li>
        )
    }

    function renderOperationsTab() {
        const state = operationResult.operationState
        return (
            <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                        <h3 className="text-sm font-medium">
                            {mutationsCopy.operations.heading}
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            {mutationsCopy.operations.description}
                        </p>
                    </div>
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={operationsQuery.isFetching}
                        onClick={() => {
                            void operationsQuery.refetch()
                        }}
                    >
                        {mutationsCopy.operations.refresh}
                    </Button>
                </div>
                {state.kind === 'loading' ? (
                    <div className="space-y-2">
                        <p className="text-muted-foreground text-sm">
                            {state.title}
                        </p>
                        <SkeletonRows rows={4} />
                    </div>
                ) : state.kind === 'error' ? (
                    <InlineAlert
                        tone="danger"
                        title={state.title}
                        action={
                            <Button
                                size="sm"
                                onClick={() => {
                                    void operationsQuery.refetch()
                                }}
                            >
                                {mutationsCopy.common.tryAgain}
                            </Button>
                        }
                    >
                        {state.detail}
                    </InlineAlert>
                ) : state.kind === 'empty' ? (
                    <EmptyState
                        title={state.title}
                        hint={state.detail ?? undefined}
                    />
                ) : state.kind === 'ready' ? (
                    <ul className="space-y-3">
                        {operationResult.operations.map((operation) =>
                            renderOperationRow(operation)
                        )}
                    </ul>
                ) : null}
            </div>
        )
    }

    return (
        <>
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent
                    title={mutationsCopy.sheet.title(registry.name)}
                    description={mutationsCopy.sheet.description(registry.host)}
                    size="xl"
                    footer={
                        <Button
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            {mutationsCopy.sheet.close}
                        </Button>
                    }
                >
                    <div className="space-y-5">
                        <SegmentedControl
                            aria-label={mutationsCopy.tabs.ariaLabel}
                            value={tab}
                            onValueChange={(next) => {
                                if (
                                    next === 'tags' ||
                                    next === 'policies' ||
                                    next === 'operations'
                                ) {
                                    setTab(next)
                                }
                            }}
                            options={[
                                {
                                    value: 'tags',
                                    label: mutationsCopy.tabs.tags,
                                },
                                {
                                    value: 'policies',
                                    label: mutationsCopy.tabs.policies,
                                },
                                {
                                    value: 'operations',
                                    label: mutationsCopy.tabs.operations,
                                },
                            ]}
                        />
                        {tab === 'tags' ? renderTagsTab() : null}
                        {tab === 'policies' ? renderPoliciesTab() : null}
                        {tab === 'operations' ? renderOperationsTab() : null}
                    </div>
                </SheetContent>
            </Sheet>

            <ConfirmDialog
                open={deleteTagTarget !== null}
                onOpenChange={(next) => {
                    if (!next) closeDeleteTag()
                }}
                title={deleteTagTitle}
                consequence={mutationsCopy.confirmDeleteTag.consequence}
                confirmLabel={mutationsCopy.confirmDeleteTag.confirmLabel}
                destructive
                confirmPhrase={deleteTagTarget?.name}
                pending={deleteTagMutation.pending}
                onConfirm={async () => {
                    if (
                        registry === null ||
                        deleteTagTarget === null ||
                        repository === ''
                    ) {
                        return
                    }
                    const built = buildDeleteTagPayload({
                        registryId: registry.id,
                        repository,
                        tag: deleteTagTarget.name,
                        expectedDigest: deleteTagTarget.digest ?? undefined,
                        acknowledgeSharedTags: ackSharedTags,
                        acknowledgeReferrers: ackReferrers,
                        idempotencyKey: newIdempotencyKey(),
                    })
                    if (!built.ok) {
                        const message = registryMutationFormErrorText(
                            built.error
                        )
                        setConfirmError(message)
                        throw new Error(message)
                    }
                    setConfirmError(null)
                    setLastAttempt({ kind: 'deleteTag', input: built.value })
                    await deleteTagMutation.mutateAsync(built.value)
                }}
            >
                <div className="space-y-3">
                    <Checkbox
                        checked={ackSharedTags}
                        onCheckedChange={setAckSharedTags}
                        label={mutationsCopy.acknowledgements.sharedLabel}
                        description={
                            mutationsCopy.acknowledgements.sharedDescription
                        }
                    />
                    <Checkbox
                        checked={ackReferrers}
                        onCheckedChange={setAckReferrers}
                        label={mutationsCopy.acknowledgements.referrersLabel}
                        description={
                            mutationsCopy.acknowledgements.referrersDescription
                        }
                    />
                    {confirmError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={mutationsCopy.common.localErrorTitle}
                        >
                            {confirmError}
                        </InlineAlert>
                    )}
                </div>
            </ConfirmDialog>

            <ConfirmDialog
                open={deleteManifestTarget !== null}
                onOpenChange={(next) => {
                    if (!next) closeDeleteManifest()
                }}
                title={deleteManifestTitle}
                consequence={mutationsCopy.confirmDeleteManifest.consequence}
                confirmLabel={mutationsCopy.confirmDeleteManifest.confirmLabel}
                destructive
                confirmPhrase={deleteManifestTarget?.digest}
                pending={deleteManifestMutation.pending}
                onConfirm={async () => {
                    if (
                        registry === null ||
                        deleteManifestTarget === null ||
                        repository === ''
                    ) {
                        return
                    }
                    const built = buildDeleteManifestPayload({
                        registryId: registry.id,
                        repository,
                        digest: deleteManifestTarget.digest,
                        acknowledgeSharedTags: ackSharedTags,
                        acknowledgeReferrers: ackReferrers,
                        idempotencyKey: newIdempotencyKey(),
                    })
                    if (!built.ok) {
                        const message = registryMutationFormErrorText(
                            built.error
                        )
                        setConfirmError(message)
                        throw new Error(message)
                    }
                    setConfirmError(null)
                    setLastAttempt({
                        kind: 'deleteManifest',
                        input: built.value,
                    })
                    await deleteManifestMutation.mutateAsync(built.value)
                }}
            >
                <div className="space-y-3">
                    <Checkbox
                        checked={ackSharedTags}
                        onCheckedChange={setAckSharedTags}
                        label={mutationsCopy.acknowledgements.sharedLabel}
                        description={
                            mutationsCopy.acknowledgements.sharedDescription
                        }
                    />
                    <Checkbox
                        checked={ackReferrers}
                        onCheckedChange={setAckReferrers}
                        label={mutationsCopy.acknowledgements.referrersLabel}
                        description={
                            mutationsCopy.acknowledgements.referrersDescription
                        }
                    />
                    {confirmError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={mutationsCopy.common.localErrorTitle}
                        >
                            {confirmError}
                        </InlineAlert>
                    )}
                </div>
            </ConfirmDialog>

            <ConfirmDialog
                open={deletePolicyTarget !== null}
                onOpenChange={(next) => {
                    if (!next) setDeletePolicyTarget(null)
                }}
                title={deletePolicyTitle}
                consequence={mutationsCopy.confirmDeletePolicy.consequence}
                confirmLabel={mutationsCopy.confirmDeletePolicy.confirmLabel}
                destructive
                confirmPhrase={deletePolicyTarget?.repositoryPattern}
                pending={deletePolicyMutation.pending}
                onConfirm={async () => {
                    if (deletePolicyTarget === null) return
                    await deletePolicyMutation.mutateAsync({
                        params: { id: deletePolicyTarget.id },
                    })
                }}
            />
        </>
    )
}
