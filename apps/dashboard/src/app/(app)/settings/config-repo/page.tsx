'use client'

import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useApplyConfigRepoPlan,
    useConfigRepoConnections,
    useConfigRepoDrift,
    useConfigRepoHistory,
    useConfigRepoManaged,
    useConfigRepoPlan,
    useConfigRepoStatus,
    useConfigRepoSync,
    useConnectConfigRepo,
    useDisconnectConfigRepo,
    usePublishConfigRepo,
    usePublishPreview,
    useRollbackConfigRepo,
} from '@/domains/config-repo/hooks'
import {
    applyConfirmationProblem,
    applyResultViewModel,
    classifyConfigRepoError,
    CONFIG_REPO_COPY,
    CONFIG_REPO_PROVIDER_OPTIONS,
    CONFIG_REPO_PUBLISH_MODE_OPTIONS,
    connectionFormToInput,
    connectionsView,
    driftViewModel,
    errorTitle,
    historyViewModel,
    managedViewModel,
    planViewModel,
    publishConfirmationProblem,
    publishFormToDraft,
    publishPreviewViewModel,
    publishResultViewModel,
    rollbackConfirmationProblem,
    rollbackResultViewModel,
    statusViewModel,
    syncViewModel,
} from '@/domains/config-repo/models/config-repo-model'

function Refusal({
    error,
    title,
}: {
    readonly error: unknown
    readonly title: string
}) {
    if (error === null || error === undefined) return null
    const classified = classifyConfigRepoError(error)
    return (
        <InlineAlert tone="danger" title={errorTitle(error) || title}>
            {classified.message}
        </InlineAlert>
    )
}

export default function ConfigRepoSettingsPage() {
    const connections = useConfigRepoConnections()
    const status = useConfigRepoStatus()
    const history = useConfigRepoHistory()
    const connect = useConnectConfigRepo()
    const disconnect = useDisconnectConfigRepo()
    const driftMutation = useConfigRepoDrift()
    const planMutation = useConfigRepoPlan()
    const applyMutation = useApplyConfigRepoPlan()
    const rollbackMutation = useRollbackConfigRepo()
    const syncMutation = useConfigRepoSync()
    const managedMutation = useConfigRepoManaged()
    const previewMutation = usePublishPreview()
    const publishMutation = usePublishConfigRepo()

    const [name, setName] = useState('')
    const [provider, setProvider] = useState('')
    const [remoteUrl, setRemoteUrl] = useState('')
    const [branch, setBranch] = useState('main')
    const [accessToken, setAccessToken] = useState('')
    const [disconnecting, setDisconnecting] = useState<string | null>(null)

    const [driftCommit, setDriftCommit] = useState('')
    const [planCommit, setPlanCommit] = useState('')
    const [typedPlanHash, setTypedPlanHash] = useState('')

    const [rollbackTarget, setRollbackTarget] = useState('')
    const [rollbackPlanHash, setRollbackPlanHash] = useState('')
    const [rollbackTyped, setRollbackTyped] = useState('')

    const [publishPath, setPublishPath] = useState('')
    const [publishContent, setPublishContent] = useState('')
    const [publishMode, setPublishMode] = useState<'push' | 'pull-request'>(
        'push'
    )
    const [publishBranch, setPublishBranch] = useState('')
    const [publishMessage, setPublishMessage] = useState('')
    const [typedPreviewHash, setTypedPreviewHash] = useState('')
    const [typedBaseCommit, setTypedBaseCommit] = useState('')

    const [syncBranch, setSyncBranch] = useState('')

    const providerOptions = [
        { value: '', label: CONFIG_REPO_COPY.connectProviderAuto },
        ...CONFIG_REPO_PROVIDER_OPTIONS,
    ]
    const statusView = status.data ? statusViewModel(status.data) : null
    const connectionRows = connectionsView(connections.data)
    const driftView = driftMutation.data
        ? driftViewModel(driftMutation.data)
        : null
    const planView = planMutation.data ? planViewModel(planMutation.data) : null
    const applyView = applyMutation.data
        ? applyResultViewModel(applyMutation.data)
        : null
    const rollbackView = rollbackMutation.data
        ? rollbackResultViewModel(rollbackMutation.data)
        : null
    const previewView = previewMutation.data
        ? publishPreviewViewModel(previewMutation.data)
        : null
    const publishView = publishMutation.data
        ? publishResultViewModel(publishMutation.data)
        : null
    const syncView = syncMutation.data ? syncViewModel(syncMutation.data) : null
    const historyRows = historyViewModel(history.data)
    const managedRows = managedViewModel(managedMutation.data)

    const planProblem =
        planMutation.data === undefined
            ? null
            : applyConfirmationProblem(planMutation.data, typedPlanHash)
    const rollbackProblem =
        rollbackTarget.trim() === ''
            ? CONFIG_REPO_COPY.rollbackConfirmMismatch
            : rollbackConfirmationProblem(rollbackTarget, rollbackTyped)
    const publishProblem =
        previewMutation.data === undefined
            ? null
            : publishConfirmationProblem(
                  previewMutation.data,
                  typedPreviewHash,
                  typedBaseCommit
              )
    const draft = publishFormToDraft({
        path: publishPath,
        content: publishContent,
    })

    const submitConnect = () => {
        const input = connectionFormToInput({
            name,
            provider,
            remoteUrl,
            branch,
            accessToken,
        })
        connect.mutate(input, {
            onSuccess: () => {
                setName('')
                setProvider('')
                setRemoteUrl('')
                setBranch('main')
            },
        })
        setAccessToken('')
    }

    const submitPreview = () => {
        if (draft === null) return
        const trimmedMessage = publishMessage.trim()
        previewMutation.mutate(
            {
                files: [draft],
                mode: publishMode,
                message:
                    trimmedMessage === ''
                        ? CONFIG_REPO_COPY.publishMessagePlaceholder
                        : trimmedMessage,
                ...(publishBranch.trim() === ''
                    ? {}
                    : { branch: publishBranch.trim() }),
            },
            {
                onSuccess: () => {
                    setTypedPreviewHash('')
                    setTypedBaseCommit('')
                },
            }
        )
    }

    const submitPublish = () => {
        if (draft === null || previewMutation.data === undefined) return
        const preview = previewMutation.data
        publishMutation.mutate({
            files: [draft],
            mode: publishMode,
            message:
                publishMessage.trim() === ''
                    ? CONFIG_REPO_COPY.publishMessagePlaceholder
                    : publishMessage.trim(),
            ...(publishBranch.trim() === ''
                ? {}
                : { branch: publishBranch.trim() }),
            previewHash: typedPreviewHash.trim(),
            baseCommit: preview.baseCommit,
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title={CONFIG_REPO_COPY.pageTitle}
                description={CONFIG_REPO_COPY.pageDescription}
                actions={
                    <Button
                        variant="secondary"
                        loading={
                            connections.isFetching ||
                            status.isFetching ||
                            history.isFetching
                        }
                        onClick={() => {
                            void connections.refetch()
                            void status.refetch()
                            void history.refetch()
                        }}
                    >
                        {CONFIG_REPO_COPY.refresh}
                    </Button>
                }
            />

            <div className="flex flex-col gap-6">
                <Panel
                    title={CONFIG_REPO_COPY.connectionsTitle}
                    description={CONFIG_REPO_COPY.connectionsDescription}
                    meta={String(connectionRows.length)}
                    padded
                >
                    <div className="flex flex-col gap-4">
                        {connections.isError &&
                        connections.data === undefined ? (
                            <ReadError
                                what={CONFIG_REPO_COPY.connectionsTitle}
                                onRetry={() => {
                                    void connections.refetch()
                                }}
                            />
                        ) : null}
                        {connections.isPending &&
                        connections.data === undefined ? (
                            <p className="text-muted-foreground text-sm">
                                {CONFIG_REPO_COPY.loading}
                            </p>
                        ) : connectionRows.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {CONFIG_REPO_COPY.connectionsEmpty}
                            </p>
                        ) : (
                            <ul className="divide-y">
                                {connectionRows.map((row) => (
                                    <li
                                        key={row.id}
                                        className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <div className="font-medium">
                                                {row.name}
                                            </div>
                                            <div className="text-muted-foreground break-all text-xs">
                                                {row.providerLabel}{' '}
                                                {row.remoteUrl} {row.branch}{' '}
                                                {row.tokenLabel}
                                            </div>
                                        </div>
                                        <Button
                                            variant="quiet"
                                            size="sm"
                                            onClick={() => {
                                                setDisconnecting(row.id)
                                            }}
                                        >
                                            {CONFIG_REPO_COPY.disconnectAction}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label={CONFIG_REPO_COPY.connectNameLabel}>
                                <TextInput
                                    value={name}
                                    onChange={(event) => {
                                        setName(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.connectNamePlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={CONFIG_REPO_COPY.connectProviderLabel}
                            >
                                <Select
                                    value={provider}
                                    onValueChange={setProvider}
                                    options={providerOptions}
                                />
                            </Field>
                            <Field
                                label={CONFIG_REPO_COPY.connectRemoteLabel}
                                hint={CONFIG_REPO_COPY.connectRemoteHint}
                            >
                                <TextInput
                                    value={remoteUrl}
                                    onChange={(event) => {
                                        setRemoteUrl(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.connectRemotePlaceholder
                                    }
                                />
                            </Field>
                            <Field label={CONFIG_REPO_COPY.connectBranchLabel}>
                                <TextInput
                                    value={branch}
                                    onChange={(event) => {
                                        setBranch(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.connectBranchPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={CONFIG_REPO_COPY.connectTokenLabel}
                                hint={CONFIG_REPO_COPY.connectTokenHint}
                            >
                                <TextInput
                                    type="password"
                                    value={accessToken}
                                    onChange={(event) => {
                                        setAccessToken(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.connectTokenPlaceholder
                                    }
                                    autoComplete="new-password"
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="primary"
                                loading={connect.isPending}
                                disabled={
                                    name.trim() === '' ||
                                    remoteUrl.trim() === ''
                                }
                                onClick={submitConnect}
                            >
                                {CONFIG_REPO_COPY.connectSubmit}
                            </Button>
                        </div>
                        <Refusal
                            error={connections.error}
                            title={CONFIG_REPO_COPY.connectionsReadRefused}
                        />
                        <Refusal
                            error={connect.error}
                            title={CONFIG_REPO_COPY.connectRefused}
                        />
                        <Refusal
                            error={disconnect.error}
                            title={CONFIG_REPO_COPY.disconnectRefused}
                        />
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.statusTitle}
                    description={CONFIG_REPO_COPY.statusDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        {status.isError && status.data === undefined ? (
                            <ReadError
                                what={CONFIG_REPO_COPY.statusTitle}
                                onRetry={() => {
                                    void status.refetch()
                                }}
                            />
                        ) : null}
                        {statusView === null ? (
                            status.isPending ? (
                                <p className="text-muted-foreground">
                                    {CONFIG_REPO_COPY.loading}
                                </p>
                            ) : null
                        ) : (
                            <>
                                <p className="font-medium">
                                    {statusView.headline}
                                </p>
                                <div>
                                    {CONFIG_REPO_COPY.statusHeadLabel}{' '}
                                    {statusView.headSha} · {statusView.subject}
                                </div>
                                <div>
                                    {CONFIG_REPO_COPY.statusRemoteLabel}{' '}
                                    {statusView.remoteUrl} · {statusView.branch}
                                </div>
                                <div>
                                    {CONFIG_REPO_COPY.statusDirtyLabel}{' '}
                                    {statusView.dirtyLabel}
                                </div>
                                <div>
                                    {CONFIG_REPO_COPY.statusTrustLabel}{' '}
                                    {statusView.trustLabel}
                                </div>
                                <div>
                                    {CONFIG_REPO_COPY.statusRevisionLabel}{' '}
                                    {statusView.revisionCount}
                                </div>
                                <div className="text-muted-foreground break-all text-xs">
                                    {CONFIG_REPO_COPY.statusPolicyLabel}{' '}
                                    {statusView.policySummary}
                                </div>
                            </>
                        )}
                        <Refusal
                            error={status.error}
                            title={CONFIG_REPO_COPY.statusReadRefused}
                        />
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.driftTitle}
                    description={CONFIG_REPO_COPY.driftDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <div className="flex flex-wrap items-end gap-2">
                            <Field label={CONFIG_REPO_COPY.planCommitLabel}>
                                <TextInput
                                    mono
                                    value={driftCommit}
                                    onChange={(event) => {
                                        setDriftCommit(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.planCommitPlaceholder
                                    }
                                />
                            </Field>
                            <Button
                                variant="secondary"
                                loading={driftMutation.isPending}
                                onClick={() => {
                                    const commit = driftCommit.trim()
                                    driftMutation.mutate(
                                        commit === '' ? {} : { commit }
                                    )
                                }}
                            >
                                {CONFIG_REPO_COPY.driftAction}
                            </Button>
                        </div>
                        <Refusal
                            error={driftMutation.error}
                            title={CONFIG_REPO_COPY.driftRefused}
                        />
                        {driftView === null ? null : (
                            <>
                                <p className="font-medium">
                                    {driftView.headline}
                                </p>
                                <div className="text-muted-foreground text-xs">
                                    {CONFIG_REPO_COPY.driftCommit}{' '}
                                    {driftView.commit} ·{' '}
                                    {CONFIG_REPO_COPY.driftPlanHash}{' '}
                                    {driftView.planHash}
                                </div>
                                {driftView.projects.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        {CONFIG_REPO_COPY.driftNoProjects}
                                    </p>
                                ) : (
                                    <ul className="space-y-2">
                                        {driftView.projects.map((project) => (
                                            <li key={project.project}>
                                                <div className="font-medium">
                                                    {project.project}
                                                </div>
                                                <ul className="text-muted-foreground text-xs">
                                                    {project.changes.map(
                                                        (change, index) => (
                                                            <li
                                                                key={`${project.project}-${String(index)}`}
                                                            >
                                                                {change.action}{' '}
                                                                {change.entity}{' '}
                                                                {change.name}{' '}
                                                                {
                                                                    change.fieldsLabel
                                                                }
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                {driftView.hasUnmanaged ? (
                                    <div>
                                        <div className="font-medium">
                                            {CONFIG_REPO_COPY.driftUnmanaged}
                                        </div>
                                        <ul className="text-muted-foreground text-xs">
                                            {driftView.unmanaged.map(
                                                (entry, index) => (
                                                    <li
                                                        key={`${entry.kind}-${entry.name}-${String(index)}`}
                                                    >
                                                        {entry.kind}{' '}
                                                        {entry.name}
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.planTitle}
                    description={CONFIG_REPO_COPY.planDescription}
                    padded
                >
                    <div className="flex flex-col gap-4 text-sm">
                        <div className="flex flex-wrap items-end gap-2">
                            <Field label={CONFIG_REPO_COPY.planCommitLabel}>
                                <TextInput
                                    mono
                                    value={planCommit}
                                    onChange={(event) => {
                                        setPlanCommit(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.planCommitPlaceholder
                                    }
                                />
                            </Field>
                            <Button
                                variant="secondary"
                                loading={planMutation.isPending}
                                onClick={() => {
                                    const commit = planCommit.trim()
                                    setTypedPlanHash('')
                                    planMutation.mutate(
                                        commit === '' ? {} : { commit }
                                    )
                                }}
                            >
                                {CONFIG_REPO_COPY.planAction}
                            </Button>
                        </div>
                        <Refusal
                            error={planMutation.error}
                            title={CONFIG_REPO_COPY.planRefused}
                        />
                        {planView === null ? null : (
                            <>
                                <p className="font-medium">
                                    {planView.headline} · {planView.summaryLine}
                                </p>
                                <div className="break-all text-xs">
                                    {CONFIG_REPO_COPY.planHashLabel}{' '}
                                    {planView.planHash}
                                </div>
                                <div className="text-xs">
                                    {CONFIG_REPO_COPY.planTrustLabel}{' '}
                                    {planView.trustLabel} ·{' '}
                                    {planView.canApply
                                        ? CONFIG_REPO_COPY.planCanApply
                                        : CONFIG_REPO_COPY.planHasErrors}
                                </div>
                                {planView.errors.length > 0 ? (
                                    <ul className="text-xs">
                                        {planView.errors.map((issue, index) => (
                                            <li
                                                key={`${issue.file}-${String(index)}`}
                                            >
                                                {issue.file}: {issue.message}
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                                {planView.projects.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        {CONFIG_REPO_COPY.planNoProjects}
                                    </p>
                                ) : (
                                    <ul className="space-y-2">
                                        {planView.projects.map((project) => (
                                            <li key={project.project}>
                                                <div className="font-medium">
                                                    {project.project} ·{' '}
                                                    {project.summaryLine}
                                                </div>
                                                <ul className="text-muted-foreground text-xs">
                                                    {project.changes.map(
                                                        (change, index) => (
                                                            <li
                                                                key={`${project.project}-${String(index)}`}
                                                            >
                                                                {change.action}{' '}
                                                                {change.entity}{' '}
                                                                {change.name}{' '}
                                                                {
                                                                    change.fieldsLabel
                                                                }
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                <div className="border-border border-t pt-3">
                                    <div className="font-medium">
                                        {CONFIG_REPO_COPY.planApplyTitle}
                                    </div>
                                    <Field
                                        label={CONFIG_REPO_COPY.planApplyLabel}
                                    >
                                        <TextInput
                                            mono
                                            value={typedPlanHash}
                                            onChange={(event) => {
                                                setTypedPlanHash(
                                                    event.target.value
                                                )
                                            }}
                                            placeholder={
                                                CONFIG_REPO_COPY.planApplyPlaceholder
                                            }
                                        />
                                    </Field>
                                    {planProblem === null ? null : (
                                        <p className="text-muted-foreground text-xs">
                                            {planProblem}
                                        </p>
                                    )}
                                    <Button
                                        variant="primary"
                                        loading={applyMutation.isPending}
                                        disabled={planProblem !== null}
                                        onClick={() => {
                                            if (planMutation.data === undefined)
                                                return
                                            applyMutation.mutate({
                                                commit: planMutation.data
                                                    .commit,
                                                planHash: typedPlanHash.trim(),
                                            })
                                        }}
                                    >
                                        {CONFIG_REPO_COPY.planApplyAction}
                                    </Button>
                                </div>
                            </>
                        )}
                        <Refusal
                            error={applyMutation.error}
                            title={CONFIG_REPO_COPY.planApplyRefused}
                        />
                        {applyView === null ? null : (
                            <div className="text-xs">
                                {applyView.headline} · {applyView.commit} ·{' '}
                                {applyView.planHash}
                            </div>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.rollbackTitle}
                    description={CONFIG_REPO_COPY.rollbackDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <Field label={CONFIG_REPO_COPY.rollbackTargetLabel}>
                            <TextInput
                                mono
                                value={rollbackTarget}
                                onChange={(event) => {
                                    setRollbackTarget(event.target.value)
                                }}
                                placeholder={
                                    CONFIG_REPO_COPY.rollbackTargetPlaceholder
                                }
                            />
                        </Field>
                        <Field label={CONFIG_REPO_COPY.rollbackPlanHashLabel}>
                            <TextInput
                                mono
                                value={rollbackPlanHash}
                                onChange={(event) => {
                                    setRollbackPlanHash(event.target.value)
                                }}
                                placeholder={
                                    CONFIG_REPO_COPY.rollbackPlanHashPlaceholder
                                }
                            />
                        </Field>
                        <Field label={CONFIG_REPO_COPY.rollbackConfirmLabel}>
                            <TextInput
                                mono
                                value={rollbackTyped}
                                onChange={(event) => {
                                    setRollbackTyped(event.target.value)
                                }}
                                placeholder={
                                    CONFIG_REPO_COPY.rollbackConfirmPlaceholder
                                }
                            />
                        </Field>
                        {rollbackProblem === null ? null : (
                            <p className="text-muted-foreground text-xs">
                                {rollbackProblem}
                            </p>
                        )}
                        <Button
                            variant="primary"
                            loading={rollbackMutation.isPending}
                            disabled={rollbackProblem !== null}
                            onClick={() => {
                                const planHash = rollbackPlanHash.trim()
                                rollbackMutation.mutate({
                                    toCommit: rollbackTarget.trim(),
                                    ...(planHash === '' ? {} : { planHash }),
                                })
                            }}
                        >
                            {CONFIG_REPO_COPY.rollbackAction}
                        </Button>
                        <Refusal
                            error={rollbackMutation.error}
                            title={CONFIG_REPO_COPY.rollbackRefused}
                        />
                        {rollbackView === null ? null : (
                            <div className="text-xs">
                                {rollbackView.commit} ·{' '}
                                {rollbackView.rolledBackTo} ·{' '}
                                {rollbackView.planHash}
                            </div>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.publishTitle}
                    description={CONFIG_REPO_COPY.publishDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label={CONFIG_REPO_COPY.publishPathLabel}>
                                <TextInput
                                    mono
                                    value={publishPath}
                                    onChange={(event) => {
                                        setPublishPath(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.publishPathPlaceholder
                                    }
                                />
                            </Field>
                            <Field label={CONFIG_REPO_COPY.publishModeLabel}>
                                <Select
                                    value={publishMode}
                                    onValueChange={(value) => {
                                        setPublishMode(
                                            value as 'push' | 'pull-request'
                                        )
                                    }}
                                    options={CONFIG_REPO_PUBLISH_MODE_OPTIONS}
                                />
                            </Field>
                            <Field label={CONFIG_REPO_COPY.publishBranchLabel}>
                                <TextInput
                                    value={publishBranch}
                                    onChange={(event) => {
                                        setPublishBranch(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.publishBranchPlaceholder
                                    }
                                />
                            </Field>
                            <Field label={CONFIG_REPO_COPY.publishMessageLabel}>
                                <TextInput
                                    value={publishMessage}
                                    onChange={(event) => {
                                        setPublishMessage(event.target.value)
                                    }}
                                    placeholder={
                                        CONFIG_REPO_COPY.publishMessagePlaceholder
                                    }
                                />
                            </Field>
                        </div>
                        <Field label={CONFIG_REPO_COPY.publishContentLabel}>
                            <Textarea
                                mono
                                rows={8}
                                value={publishContent}
                                onChange={(event) => {
                                    setPublishContent(event.target.value)
                                }}
                                placeholder={
                                    CONFIG_REPO_COPY.publishContentPlaceholder
                                }
                            />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="secondary"
                                loading={previewMutation.isPending}
                                disabled={draft === null}
                                onClick={submitPreview}
                            >
                                {CONFIG_REPO_COPY.publishPreviewAction}
                            </Button>
                        </div>
                        <Refusal
                            error={previewMutation.error}
                            title={CONFIG_REPO_COPY.publishPreviewRefused}
                        />
                        {previewView === null ? null : (
                            <>
                                <p className="font-medium">
                                    {previewView.headline} ·{' '}
                                    {previewView.modeLabel} ·{' '}
                                    {previewView.branch}
                                </p>
                                <div className="break-all text-xs">
                                    {CONFIG_REPO_COPY.publishPreviewHashLabel}{' '}
                                    {previewView.previewHash}
                                </div>
                                <div className="break-all text-xs">
                                    {CONFIG_REPO_COPY.publishBaseCommitLabel}{' '}
                                    {previewView.baseCommit === ''
                                        ? CONFIG_REPO_COPY.none
                                        : previewView.baseCommit}
                                </div>
                                <div className="text-xs">
                                    {previewView.canPublish
                                        ? CONFIG_REPO_COPY.publishCanPublish
                                        : CONFIG_REPO_COPY.publishBlocked}
                                </div>
                                {previewView.blockers.length > 0 ? (
                                    <ul className="text-xs">
                                        {previewView.blockers.map(
                                            (blocker, index) => (
                                                <li
                                                    key={`${blocker}-${String(index)}`}
                                                >
                                                    {blocker}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                ) : null}
                                <ul className="text-muted-foreground text-xs">
                                    {previewView.fileDiff.map((entry) => (
                                        <li key={entry.path}>
                                            {entry.status} {entry.path}
                                        </li>
                                    ))}
                                </ul>
                                <Field
                                    label={
                                        CONFIG_REPO_COPY.publishConfirmHashLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={typedPreviewHash}
                                        onChange={(event) => {
                                            setTypedPreviewHash(
                                                event.target.value
                                            )
                                        }}
                                        placeholder={
                                            CONFIG_REPO_COPY.publishConfirmHashPlaceholder
                                        }
                                    />
                                </Field>
                                <Field
                                    label={
                                        CONFIG_REPO_COPY.publishConfirmBaseLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={typedBaseCommit}
                                        onChange={(event) => {
                                            setTypedBaseCommit(
                                                event.target.value
                                            )
                                        }}
                                        placeholder={
                                            CONFIG_REPO_COPY.publishConfirmBasePlaceholder
                                        }
                                    />
                                </Field>
                                {publishProblem === null ? null : (
                                    <p className="text-muted-foreground text-xs">
                                        {publishProblem}
                                    </p>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        variant="primary"
                                        loading={publishMutation.isPending}
                                        disabled={publishProblem !== null}
                                        onClick={submitPublish}
                                    >
                                        {CONFIG_REPO_COPY.publishAction}
                                    </Button>
                                </div>
                            </>
                        )}
                        <Refusal
                            error={publishMutation.error}
                            title={CONFIG_REPO_COPY.publishRefused}
                        />
                        {publishView === null ? null : (
                            <div className="space-y-1 text-xs">
                                <div className="font-medium">
                                    {publishView.headline} ·{' '}
                                    {publishView.modeLabel} ·{' '}
                                    {publishView.commit} · {publishView.branch}
                                </div>
                                <div>
                                    {CONFIG_REPO_COPY.publishPushedLabel}{' '}
                                    {publishView.pushedLabel} ·{' '}
                                    {publishView.pullRequestLabel}
                                </div>
                                {publishView.pullRequestUrl === null ? null : (
                                    <div className="break-all">
                                        {
                                            CONFIG_REPO_COPY.publishPullRequestLabel
                                        }{' '}
                                        {publishView.pullRequestUrl}
                                    </div>
                                )}
                                {publishView.compareUrl === null ? null : (
                                    <div className="break-all">
                                        {CONFIG_REPO_COPY.publishCompareLabel}{' '}
                                        {publishView.compareUrl}
                                    </div>
                                )}
                                {publishView.degraded &&
                                publishView.degradedMessage !== null ? (
                                    <InlineAlert tone="warn">
                                        {publishView.degradedMessage}
                                    </InlineAlert>
                                ) : null}
                            </div>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.syncTitle}
                    description={CONFIG_REPO_COPY.syncDescription}
                    padded
                >
                    <div className="flex flex-wrap items-end gap-2 text-sm">
                        <Field label={CONFIG_REPO_COPY.publishBranchLabel}>
                            <TextInput
                                value={syncBranch}
                                onChange={(event) => {
                                    setSyncBranch(event.target.value)
                                }}
                                placeholder={
                                    CONFIG_REPO_COPY.publishBranchPlaceholder
                                }
                            />
                        </Field>
                        <Button
                            variant="secondary"
                            loading={syncMutation.isPending}
                            onClick={() => {
                                const branch = syncBranch.trim()
                                syncMutation.mutate(
                                    branch === '' ? {} : { branch }
                                )
                            }}
                        >
                            {CONFIG_REPO_COPY.syncAction}
                        </Button>
                        <Refusal
                            error={syncMutation.error}
                            title={CONFIG_REPO_COPY.syncRefused}
                        />
                        {syncView === null ? null : (
                            <div className="text-xs">
                                {syncView.headline} {syncView.from} →{' '}
                                {syncView.to} · {syncView.remoteUrl}
                            </div>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.managedTitle}
                    description={CONFIG_REPO_COPY.managedDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <div>
                            <Button
                                variant="secondary"
                                loading={managedMutation.isPending}
                                onClick={() => {
                                    managedMutation.mutate({})
                                }}
                            >
                                {CONFIG_REPO_COPY.managedAction}
                            </Button>
                        </div>
                        <Refusal
                            error={managedMutation.error}
                            title={CONFIG_REPO_COPY.managedRefused}
                        />
                        {managedMutation.data ===
                        undefined ? null : managedRows.length === 0 ? (
                            <p className="text-muted-foreground">
                                {CONFIG_REPO_COPY.managedEmpty}
                            </p>
                        ) : (
                            <ul className="space-y-1 text-xs">
                                {managedRows.map((row, index) => (
                                    <li
                                        key={`${row.resource}-${row.name}-${String(index)}`}
                                    >
                                        {row.resource} {row.name} · {row.fields}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Panel>

                <Panel
                    title={CONFIG_REPO_COPY.historyTitle}
                    description={CONFIG_REPO_COPY.historyDescription}
                    padded
                >
                    <div className="flex flex-col gap-2 text-sm">
                        {history.isError && history.data === undefined ? (
                            <ReadError
                                what={CONFIG_REPO_COPY.historyTitle}
                                onRetry={() => {
                                    void history.refetch()
                                }}
                            />
                        ) : null}
                        {history.isPending && history.data === undefined ? (
                            <p className="text-muted-foreground">
                                {CONFIG_REPO_COPY.loading}
                            </p>
                        ) : history.isError &&
                          history.data ===
                              undefined ? null : historyRows.length === 0 ? (
                            <p className="text-muted-foreground">
                                {CONFIG_REPO_COPY.historyEmpty}
                            </p>
                        ) : (
                            <ul className="divide-y text-xs">
                                {historyRows.map((revision) => (
                                    <li
                                        key={revision.id}
                                        className="space-y-1 py-2"
                                    >
                                        <div>
                                            {revision.operation} ·{' '}
                                            {revision.commit} ·{' '}
                                            {revision.author} ·{' '}
                                            {revision.appliedAt}
                                        </div>
                                        <div className="text-muted-foreground break-all">
                                            {
                                                CONFIG_REPO_COPY.historyPlanHashLabel
                                            }{' '}
                                            {revision.actualPlanHash}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <Refusal
                            error={history.error}
                            title={CONFIG_REPO_COPY.historyRefused}
                        />
                    </div>
                </Panel>
            </div>

            <ConfirmDialog
                open={disconnecting !== null}
                onOpenChange={(open) => {
                    if (!open) setDisconnecting(null)
                }}
                title={CONFIG_REPO_COPY.disconnectTitle}
                consequence={CONFIG_REPO_COPY.disconnectConsequence}
                confirmLabel={CONFIG_REPO_COPY.disconnectConfirm}
                pending={disconnect.isPending}
                onConfirm={() =>
                    disconnecting === null
                        ? undefined
                        : disconnect.mutateAsync(disconnecting).then(() => {
                              setDisconnecting(null)
                          })
                }
            />
        </PageFrame>
    )
}
