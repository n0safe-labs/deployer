'use client'

import { Check, Copy, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import {
    Button,
    Checkbox,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    Select,
    SkeletonRows,
    StatusMark,
    Textarea,
    TextInput,
    Time,
    copyText,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    useClusterSetupRevisions,
    useClusterSetupSpec,
    useIssueClusterJoinCode,
    usePreviewClusterJoinCode,
    useReviseClusterSetupSpec,
    useRevokeClusterJoinCode,
} from '@/domains/cluster-setup/hooks'
import {
    CLUSTER_JOIN_DEFAULT_TTL_MINUTES,
    CLUSTER_JOIN_MAX_TTL_MINUTES,
    EMPTY_CLUSTER_SPEC_FORM,
    buildReviseSpecInput,
    canIssueJoinCode,
    canPreviewJoinCode,
    canReviseSpec,
    canRevokeJoinCode,
    clusterSetupFailureOf,
    clusterSpecFormFrom,
    clusterSpecSummary,
    formatJoinCodeExpiry,
    isMissingSpecFailure,
    parseFounderAddresses,
    parseJoinCodeTtlMs,
    roleCapLabel,
    sortRevisionsDescending,
    type ClusterDatabaseMode,
    type ClusterJoinCapabilityStatus,
    type ClusterJoinRoleCap,
    type ClusterSetupFailure,
    type ClusterSpecForm,
    type ClusterSpecRevision,
    type IssuedJoinCode,
    type JoinCodeCapabilitySummary,
} from '@/domains/cluster-setup/model'
import { useT } from '@/i18n/provider'

function AddressList({ addresses }: { addresses: readonly string[] }) {
    return (
        <ul className="space-y-0.5">
            {addresses.map((address, index) => (
                <li
                    key={`${address}:${String(index)}`}
                    className="font-mono text-xs break-all"
                >
                    {address}
                </li>
            ))}
        </ul>
    )
}

function FailureDetails({ failure }: { failure: ClusterSetupFailure }) {
    const t = useT()
    const hasStructured =
        failure.code !== null ||
        failure.dependency !== null ||
        failure.reason !== null ||
        failure.manualPath !== null ||
        failure.currentRevision !== null
    if (!hasStructured && failure.message === '') return null
    return (
        <div className="space-y-1">
            {failure.code !== null ? (
                <p>
                    {t('settings.cluster.failureCode', { code: failure.code })}
                </p>
            ) : null}
            {failure.dependency !== null ? (
                <p>
                    {t('settings.cluster.failureDependency', {
                        dependency: failure.dependency,
                    })}
                </p>
            ) : null}
            {failure.reason !== null ? (
                <p>
                    {t('settings.cluster.failureReason', {
                        reason: failure.reason,
                    })}
                </p>
            ) : null}
            {failure.manualPath !== null ? (
                <p>
                    {t('settings.cluster.failureManualPath')}{' '}
                    <code className="font-mono text-xs break-all">
                        {failure.manualPath}
                    </code>
                </p>
            ) : null}
            {failure.currentRevision !== null ? (
                <p>
                    {t('settings.cluster.failureCurrentRevision', {
                        revision: failure.currentRevision,
                    })}
                </p>
            ) : null}
            {!hasStructured && failure.message !== '' ? (
                <p>{failure.message}</p>
            ) : null}
        </div>
    )
}

function FailureAlert({
    failure,
    title,
    action,
}: {
    failure: ClusterSetupFailure
    title: string
    action?: ReactNode
}) {
    return (
        <InlineAlert tone="danger" title={title} action={action}>
            <FailureDetails failure={failure} />
        </InlineAlert>
    )
}

/**
 * Settings → Cluster: the signed cluster spec, its revision history, CAS
 * revisions, and one-time signed join codes. Raw join codes live only in
 * component state, never storage or the URL; the server stays the authority on
 * the cluster:operate capability.
 */
export default function ClusterSettingsPage() {
    const t = useT()
    const canOperate = useCan('cluster:operate')
    const specQuery = useClusterSetupSpec()
    const revisionsQuery = useClusterSetupRevisions()
    const revise = useReviseClusterSetupSpec()
    const issue = useIssueClusterJoinCode()
    const preview = usePreviewClusterJoinCode()
    const revoke = useRevokeClusterJoinCode()

    const spec = specQuery.data
    const specFailure = specQuery.isError
        ? clusterSetupFailureOf(specQuery.error)
        : null
    const summary = spec === undefined ? null : clusterSpecSummary(spec)
    const revisions =
        revisionsQuery.data === undefined
            ? []
            : sortRevisionsDescending(revisionsQuery.data)
    const revisionsFailure = revisionsQuery.isError
        ? clusterSetupFailureOf(revisionsQuery.error)
        : null

    const refresh = () => {
        void specQuery.refetch()
        void revisionsQuery.refetch()
    }
    const refreshing = specQuery.isFetching || revisionsQuery.isFetching

    const [draft, setDraft] = useState<ClusterSpecForm | null>(null)
    const [attempted, setAttempted] = useState(false)
    const [savedRevision, setSavedRevision] =
        useState<ClusterSpecRevision | null>(null)
    const baseForm =
        spec === undefined ? EMPTY_CLUSTER_SPEC_FORM : clusterSpecFormFrom(spec)
    const form = draft ?? baseForm
    const updateForm = (patch: Partial<ClusterSpecForm>) => {
        setDraft((current) => ({ ...(current ?? baseForm), ...patch }))
    }
    const nameError =
        attempted && form.name.trim() === ''
            ? t('settings.cluster.fieldNameRequired')
            : undefined
    const foundersError =
        attempted && parseFounderAddresses(form.founderAddrsText).length === 0
            ? t('settings.cluster.fieldFoundersRequired')
            : undefined
    const reviseFailure = revise.isError
        ? clusterSetupFailureOf(revise.error)
        : null
    const reviseFailureTitle =
        reviseFailure === null
            ? ''
            : reviseFailure.kind === 'conflict'
              ? t('settings.cluster.reviseConflictTitle')
              : reviseFailure.kind === 'refused'
                ? t('settings.cluster.reviseRefusedTitle')
                : reviseFailure.kind === 'forbidden'
                  ? t('settings.cluster.forbiddenTitle')
                  : t('settings.cluster.reviseErrorTitle')

    const submitRevise = () => {
        setAttempted(true)
        if (!canReviseSpec(canOperate)) return
        const input = buildReviseSpecInput(form, spec ?? null)
        if (input === null) return
        setSavedRevision(null)
        revise.mutate(input, {
            onSuccess: (revision) => {
                setSavedRevision(revision)
                setAttempted(false)
                setDraft(clusterSpecFormFrom(revision))
            },
        })
    }

    const [roleCap, setRoleCap] = useState<ClusterJoinRoleCap>('worker')
    const [ttlText, setTtlText] = useState('')
    const [issued, setIssued] = useState<IssuedJoinCode | null>(null)
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
        'idle'
    )
    const ttl = parseJoinCodeTtlMs(ttlText)
    const issueFailure = issue.isError
        ? clusterSetupFailureOf(issue.error)
        : null
    const issueFailureTitle =
        issueFailure === null
            ? ''
            : issueFailure.kind === 'conflict'
              ? t('settings.cluster.reviseConflictTitle')
              : issueFailure.kind === 'refused'
                ? t('settings.cluster.issueRefusedTitle')
                : issueFailure.kind === 'forbidden'
                  ? t('settings.cluster.forbiddenTitle')
                  : t('settings.cluster.issueRefusedTitle')
    const submitIssue = () => {
        if (!canIssueJoinCode(canOperate, roleCap)) return
        if (!ttl.ok) return
        issue.mutate(
            {
                roleCap,
                ...(ttl.ttlMs === undefined ? {} : { ttlMs: ttl.ttlMs }),
            },
            {
                onSuccess: (result) => {
                    setIssued(result)
                    setCopyState('idle')
                },
            }
        )
    }
    const copyIssued = async () => {
        if (issued === null) return
        const ok = await copyText(issued.code)
        setCopyState(ok ? 'copied' : 'failed')
    }

    const [previewCode, setPreviewCode] = useState('')
    const previewFailure = preview.isError
        ? clusterSetupFailureOf(preview.error)
        : null
    const previewData = preview.data
    const previewDetails =
        previewData !== undefined && previewData.valid
            ? previewData.preview
            : null
    const submitPreview = () => {
        if (!canPreviewJoinCode(previewCode)) return
        preview.mutate({ code: previewCode.trim() })
    }

    const [jti, setJti] = useState('')
    const [revokeAttempted, setRevokeAttempted] = useState(false)
    const [confirmOpen, setConfirmOpen] = useState(false)
    const [revoked, setRevoked] = useState<JoinCodeCapabilitySummary | null>(
        null
    )
    const revokeFailure = revoke.isError
        ? clusterSetupFailureOf(revoke.error)
        : null
    const jtiError =
        revokeAttempted && jti.trim() === ''
            ? t('settings.cluster.revokeJtiRequired')
            : undefined
    const openRevokeConfirm = () => {
        setRevokeAttempted(true)
        if (!canRevokeJoinCode(canOperate, jti)) return
        revoke.reset()
        setConfirmOpen(true)
    }

    const databaseModeWord = (mode: ClusterDatabaseMode): string => {
        switch (mode) {
            case 'managed':
                return t('settings.cluster.databaseMode.managed')
            case 'external':
                return t('settings.cluster.databaseMode.external')
            case 'unknown':
                return t('settings.cluster.databaseMode.unknown')
        }
    }
    const roleCapWords = {
        worker: t('settings.cluster.roleCap.worker'),
        manager: t('settings.cluster.roleCap.manager'),
    }
    const capabilityStatusWord = (
        status: ClusterJoinCapabilityStatus
    ): string => {
        switch (status) {
            case 'issued':
                return t('settings.cluster.revokedStatus.issued')
            case 'used':
                return t('settings.cluster.revokedStatus.used')
            case 'revoked':
                return t('settings.cluster.revokedStatus.revoked')
            case 'expired':
                return t('settings.cluster.revokedStatus.expired')
        }
    }
    const capabilityStatusTone = (
        status: ClusterJoinCapabilityStatus
    ): 'live' | 'fault' | 'idle' => {
        if (status === 'used') return 'live'
        if (status === 'expired') return 'fault'
        return 'idle'
    }

    if (specFailure !== null && specFailure.kind === 'forbidden') {
        return (
            <PageFrame>
                <PageHeader
                    title={t('settings.cluster.title')}
                    description={t('settings.cluster.description')}
                />
                <InlineAlert
                    tone="danger"
                    title={t('settings.cluster.forbiddenTitle')}
                >
                    {t('settings.cluster.forbiddenBody')}
                </InlineAlert>
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title={t('settings.cluster.title')}
                description={t('settings.cluster.description')}
                actions={
                    <Button
                        variant="secondary"
                        loading={refreshing}
                        onClick={refresh}
                    >
                        <RefreshCw aria-hidden />
                        {t('settings.cluster.refresh')}
                    </Button>
                }
            />

            {!canOperate ? (
                <InlineAlert
                    tone="info"
                    title={t('settings.cluster.readOnlyTitle')}
                >
                    {t('settings.cluster.readOnlyBody')}
                </InlineAlert>
            ) : null}

            <Panel
                title={t('settings.cluster.currentTitle')}
                description={t('settings.cluster.currentDescription')}
                padded
            >
                {summary === null ? (
                    specQuery.isPending ? (
                        <SkeletonRows rows={5} />
                    ) : specFailure !== null &&
                      specFailure.kind === 'refused' &&
                      isMissingSpecFailure(specFailure) ? (
                        <InlineAlert
                            tone="info"
                            title={t('settings.cluster.missingTitle')}
                        >
                            <div className="space-y-2">
                                <p>{t('settings.cluster.missingBody')}</p>
                                <FailureDetails failure={specFailure} />
                            </div>
                        </InlineAlert>
                    ) : specFailure !== null &&
                      specFailure.kind === 'refused' ? (
                        <FailureAlert
                            failure={specFailure}
                            title={t('settings.cluster.refusedTitle')}
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={specQuery.isFetching}
                                    onClick={() => {
                                        void specQuery.refetch()
                                    }}
                                >
                                    {t('settings.cluster.refresh')}
                                </Button>
                            }
                        />
                    ) : (
                        <ReadError
                            what={t('settings.cluster.specReadWhat')}
                            onRetry={() => {
                                void specQuery.refetch()
                            }}
                        />
                    )
                ) : (
                    <div className="space-y-4">
                        {specQuery.isError ? (
                            <InlineAlert
                                tone="warn"
                                title={t('settings.cluster.staleTitle')}
                                action={
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        loading={specQuery.isFetching}
                                        onClick={() => {
                                            void specQuery.refetch()
                                        }}
                                    >
                                        {t('settings.cluster.refresh')}
                                    </Button>
                                }
                            >
                                {t('settings.cluster.staleBody')}
                            </InlineAlert>
                        ) : null}
                        <KeyValueList
                            items={[
                                {
                                    label: t('settings.cluster.clusterName'),
                                    value: summary.name,
                                },
                                {
                                    label: t('settings.cluster.clusterId'),
                                    value: (
                                        <MonoId
                                            value={summary.clusterId}
                                            label={t(
                                                'settings.cluster.clusterId'
                                            )}
                                        />
                                    ),
                                },
                                {
                                    label: t('settings.cluster.revision'),
                                    value: String(summary.revision),
                                },
                                {
                                    label: t('settings.cluster.founderAddrs'),
                                    value: (
                                        <AddressList
                                            addresses={summary.founderAddrs}
                                        />
                                    ),
                                },
                                {
                                    label: t('settings.cluster.databaseMode'),
                                    value: databaseModeWord(
                                        summary.databaseMode
                                    ),
                                },
                                {
                                    label: t(
                                        'settings.cluster.dashboardEnabled'
                                    ),
                                    value: (
                                        <StatusMark
                                            tone={
                                                summary.dashboardEnabled
                                                    ? 'live'
                                                    : 'idle'
                                            }
                                            word={t(
                                                summary.dashboardEnabled
                                                    ? 'settings.cluster.enabled'
                                                    : 'settings.cluster.disabled'
                                            )}
                                        />
                                    ),
                                },
                                {
                                    label: t(
                                        'settings.cluster.allowManagerJoins'
                                    ),
                                    value: (
                                        <StatusMark
                                            tone={
                                                summary.allowManagerJoins
                                                    ? 'live'
                                                    : 'idle'
                                            }
                                            word={t(
                                                summary.allowManagerJoins
                                                    ? 'settings.cluster.allowed'
                                                    : 'settings.cluster.notAllowed'
                                            )}
                                        />
                                    ),
                                },
                                {
                                    label: t('settings.cluster.specHash'),
                                    value: (
                                        <MonoId
                                            value={summary.specHash}
                                            label={t(
                                                'settings.cluster.specHash'
                                            )}
                                        />
                                    ),
                                },
                                {
                                    label: t('settings.cluster.signedAt'),
                                    value: (
                                        <Time
                                            value={summary.signedAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                                {
                                    label: t('settings.cluster.signature'),
                                    value: (
                                        <StatusMark
                                            tone={
                                                summary.signaturePresent
                                                    ? 'live'
                                                    : 'fault'
                                            }
                                            word={t(
                                                summary.signaturePresent
                                                    ? 'settings.cluster.signaturePresent'
                                                    : 'settings.cluster.signatureMissing'
                                            )}
                                        />
                                    ),
                                },
                            ]}
                        />
                    </div>
                )}
            </Panel>

            <Panel
                title={t('settings.cluster.revisionsTitle')}
                description={t('settings.cluster.revisionsDescription')}
            >
                <DataTable
                    caption={t('settings.cluster.revisionsCaption')}
                    rows={revisions}
                    getRowId={(row) =>
                        `${row.clusterId}:${String(row.revision)}`
                    }
                    loading={
                        revisionsQuery.isPending &&
                        revisionsQuery.data === undefined
                    }
                    pending={
                        revisionsQuery.isFetching &&
                        revisionsQuery.data !== undefined
                    }
                    error={
                        revisionsQuery.isError &&
                        revisionsQuery.data === undefined ? (
                            revisionsFailure !== null &&
                            revisionsFailure.kind === 'forbidden' ? (
                                <InlineAlert
                                    tone="danger"
                                    title={t('settings.cluster.forbiddenTitle')}
                                >
                                    {t(
                                        'settings.cluster.revisionsForbiddenBody'
                                    )}
                                </InlineAlert>
                            ) : revisionsFailure !== null &&
                              revisionsFailure.kind === 'refused' ? (
                                <FailureAlert
                                    failure={revisionsFailure}
                                    title={t(
                                        'settings.cluster.revisionsRefusedTitle'
                                    )}
                                    action={
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            loading={revisionsQuery.isFetching}
                                            onClick={() => {
                                                void revisionsQuery.refetch()
                                            }}
                                        >
                                            {t('settings.cluster.refresh')}
                                        </Button>
                                    }
                                />
                            ) : (
                                <ReadError
                                    what={t(
                                        'settings.cluster.revisionsReadWhat'
                                    )}
                                    onRetry={() => {
                                        void revisionsQuery.refetch()
                                    }}
                                />
                            )
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={t('settings.cluster.revisionsEmptyTitle')}
                            hint={t('settings.cluster.revisionsEmptyHint')}
                        />
                    }
                    columns={[
                        {
                            id: 'revision',
                            header: t('settings.cluster.columnRevision'),
                            primary: true,
                            width: '8rem',
                            cell: (row) => (
                                <span className="font-mono">
                                    {row.revision}
                                </span>
                            ),
                        },
                        {
                            id: 'name',
                            header: t('settings.cluster.columnName'),
                            cell: (row) => row.spec.name,
                        },
                        {
                            id: 'hash',
                            header: t('settings.cluster.columnHash'),
                            hideBelow: 'md',
                            cell: (row) => (
                                <MonoId
                                    value={row.specHash}
                                    short
                                    label={t('settings.cluster.columnHash')}
                                />
                            ),
                        },
                        {
                            id: 'signedAt',
                            header: t('settings.cluster.columnSignedAt'),
                            hideBelow: 'sm',
                            cell: (row) => (
                                <Time value={row.signedAt} mode="absolute" />
                            ),
                        },
                    ]}
                />
            </Panel>

            <Panel
                title={t('settings.cluster.reviseTitle')}
                description={t('settings.cluster.reviseDescription')}
                padded
            >
                <div className="space-y-4">
                    {reviseFailure !== null ? (
                        <FailureAlert
                            failure={reviseFailure}
                            title={reviseFailureTitle}
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={refreshing}
                                    onClick={refresh}
                                >
                                    {t('settings.cluster.refresh')}
                                </Button>
                            }
                        />
                    ) : null}
                    {savedRevision !== null ? (
                        <InlineAlert
                            tone="info"
                            title={t('settings.cluster.reviseSavedTitle', {
                                revision: savedRevision.revision,
                            })}
                        >
                            {t('settings.cluster.reviseSavedBody')}
                        </InlineAlert>
                    ) : null}
                    <p className="text-muted-foreground text-sm">
                        {spec !== undefined
                            ? t('settings.cluster.reviseCasHint', {
                                  revision: spec.revision,
                              })
                            : t('settings.cluster.reviseInitialHint')}
                    </p>
                    <Field
                        label={t('settings.cluster.fieldName')}
                        required
                        error={nameError}
                    >
                        <TextInput
                            value={form.name}
                            disabled={!canOperate || revise.isPending}
                            autoComplete="off"
                            onChange={(event) => {
                                updateForm({ name: event.target.value })
                            }}
                        />
                    </Field>
                    <Field
                        label={t('settings.cluster.fieldFounders')}
                        hint={t('settings.cluster.fieldFoundersHint')}
                        required
                        error={foundersError}
                    >
                        <Textarea
                            mono
                            rows={3}
                            value={form.founderAddrsText}
                            disabled={!canOperate || revise.isPending}
                            spellCheck={false}
                            onChange={(event) => {
                                updateForm({
                                    founderAddrsText: event.target.value,
                                })
                            }}
                        />
                    </Field>
                    <Field label={t('settings.cluster.fieldDatabaseMode')}>
                        <Select
                            value={form.databaseMode}
                            disabled={!canOperate || revise.isPending}
                            onValueChange={(value) => {
                                if (
                                    value === 'managed' ||
                                    value === 'external' ||
                                    value === 'unknown'
                                ) {
                                    updateForm({ databaseMode: value })
                                }
                            }}
                            options={[
                                {
                                    value: 'managed',
                                    label: databaseModeWord('managed'),
                                },
                                {
                                    value: 'external',
                                    label: databaseModeWord('external'),
                                },
                                {
                                    value: 'unknown',
                                    label: databaseModeWord('unknown'),
                                },
                            ]}
                        />
                    </Field>
                    <Checkbox
                        label={t('settings.cluster.fieldDashboardEnabled')}
                        description={t(
                            'settings.cluster.fieldDashboardEnabledHint'
                        )}
                        checked={form.dashboardEnabled}
                        disabled={!canOperate || revise.isPending}
                        onCheckedChange={(checked) => {
                            updateForm({ dashboardEnabled: checked })
                        }}
                    />
                    <Checkbox
                        label={t('settings.cluster.fieldAllowManagerJoins')}
                        description={t(
                            'settings.cluster.fieldAllowManagerJoinsHint'
                        )}
                        checked={form.allowManagerJoins}
                        disabled={!canOperate || revise.isPending}
                        onCheckedChange={(checked) => {
                            updateForm({ allowManagerJoins: checked })
                        }}
                    />
                    <div>
                        <Button
                            variant="primary"
                            loading={revise.isPending}
                            disabled={!canOperate || revise.isPending}
                            onClick={submitRevise}
                        >
                            {t('settings.cluster.reviseAction')}
                        </Button>
                    </div>
                </div>
            </Panel>

            <Panel
                title={t('settings.cluster.joinCodesTitle')}
                description={t('settings.cluster.joinCodesDescription')}
                padded
            >
                <div className="space-y-6">
                    <Section
                        as="h3"
                        title={t('settings.cluster.issueTitle')}
                        description={t('settings.cluster.issueDescription')}
                    >
                        <div className="space-y-4">
                            {issueFailure !== null ? (
                                <FailureAlert
                                    failure={issueFailure}
                                    title={issueFailureTitle}
                                />
                            ) : null}
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label={t('settings.cluster.issueRoleCap')}
                                >
                                    <Select
                                        value={roleCap}
                                        disabled={
                                            !canOperate || issue.isPending
                                        }
                                        onValueChange={(value) => {
                                            if (
                                                value === 'worker' ||
                                                value === 'manager'
                                            ) {
                                                setRoleCap(value)
                                            }
                                        }}
                                        options={[
                                            {
                                                value: 'worker',
                                                label: roleCapWords.worker,
                                            },
                                            {
                                                value: 'manager',
                                                label: roleCapWords.manager,
                                            },
                                        ]}
                                    />
                                </Field>
                                <Field
                                    label={t('settings.cluster.issueTtl')}
                                    hint={t('settings.cluster.issueTtlHint', {
                                        defaultMinutes:
                                            CLUSTER_JOIN_DEFAULT_TTL_MINUTES,
                                        maxMinutes:
                                            CLUSTER_JOIN_MAX_TTL_MINUTES,
                                    })}
                                    error={
                                        ttl.ok
                                            ? undefined
                                            : t(
                                                  'settings.cluster.issueTtlInvalid',
                                                  {
                                                      maxMinutes:
                                                          CLUSTER_JOIN_MAX_TTL_MINUTES,
                                                  }
                                              )
                                    }
                                >
                                    <TextInput
                                        value={ttlText}
                                        inputMode="numeric"
                                        autoComplete="off"
                                        disabled={
                                            !canOperate || issue.isPending
                                        }
                                        onChange={(event) => {
                                            setTtlText(event.target.value)
                                        }}
                                    />
                                </Field>
                            </div>
                            <div>
                                <Button
                                    variant="secondary"
                                    loading={issue.isPending}
                                    disabled={
                                        !canIssueJoinCode(
                                            canOperate,
                                            roleCap
                                        ) ||
                                        !ttl.ok ||
                                        issue.isPending
                                    }
                                    onClick={submitIssue}
                                >
                                    {t('settings.cluster.issueAction')}
                                </Button>
                            </div>
                            {issued !== null ? (
                                <div className="space-y-3">
                                    <InlineAlert
                                        tone="warn"
                                        title={t(
                                            'settings.cluster.issuedOnceTitle'
                                        )}
                                    >
                                        {t('settings.cluster.issuedOnceBody')}
                                    </InlineAlert>
                                    <Field
                                        label={t(
                                            'settings.cluster.issuedCodeLabel'
                                        )}
                                    >
                                        <div className="space-y-2">
                                            <Textarea
                                                mono
                                                readOnly
                                                rows={3}
                                                value={issued.code}
                                                spellCheck={false}
                                                autoComplete="off"
                                            />
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                iconStart={
                                                    copyState === 'copied' ? (
                                                        <Check aria-hidden />
                                                    ) : (
                                                        <Copy aria-hidden />
                                                    )
                                                }
                                                onClick={() => {
                                                    void copyIssued()
                                                }}
                                            >
                                                {copyState === 'copied'
                                                    ? t(
                                                          'settings.cluster.copied'
                                                      )
                                                    : t(
                                                          'settings.cluster.copyCode'
                                                      )}
                                            </Button>
                                            {copyState === 'failed' ? (
                                                <p className="text-fault text-sm">
                                                    {t(
                                                        'settings.cluster.copyFailed'
                                                    )}
                                                </p>
                                            ) : null}
                                        </div>
                                    </Field>
                                    <KeyValueList
                                        items={[
                                            {
                                                label: t(
                                                    'settings.cluster.issuedJti'
                                                ),
                                                value: (
                                                    <MonoId
                                                        value={issued.jti}
                                                        label={t(
                                                            'settings.cluster.issuedJti'
                                                        )}
                                                    />
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedSpecRevision'
                                                ),
                                                value: String(
                                                    issued.specRevision
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedRoleCap'
                                                ),
                                                value: roleCapLabel(
                                                    issued.roleCap,
                                                    roleCapWords
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedExpiresAt'
                                                ),
                                                value: formatJoinCodeExpiry(
                                                    issued.expiresAt
                                                ),
                                            },
                                        ]}
                                    />
                                </div>
                            ) : null}
                        </div>
                    </Section>

                    <Section
                        as="h3"
                        title={t('settings.cluster.previewTitle')}
                        description={t('settings.cluster.previewDescription')}
                    >
                        <div className="space-y-4">
                            {previewFailure !== null ? (
                                <FailureAlert
                                    failure={previewFailure}
                                    title={t(
                                        'settings.cluster.previewRefusedTitle'
                                    )}
                                />
                            ) : null}
                            <Field
                                label={t('settings.cluster.previewCodeLabel')}
                                hint={t('settings.cluster.previewCodeHint')}
                            >
                                <Textarea
                                    mono
                                    rows={3}
                                    value={previewCode}
                                    placeholder={t(
                                        'settings.cluster.previewCodePlaceholder'
                                    )}
                                    spellCheck={false}
                                    autoComplete="off"
                                    onChange={(event) => {
                                        setPreviewCode(event.target.value)
                                    }}
                                />
                            </Field>
                            <div>
                                <Button
                                    variant="secondary"
                                    loading={preview.isPending}
                                    disabled={
                                        !canPreviewJoinCode(previewCode) ||
                                        preview.isPending
                                    }
                                    onClick={submitPreview}
                                >
                                    {t('settings.cluster.previewAction')}
                                </Button>
                            </div>
                            {previewDetails !== null ? (
                                <div className="space-y-3">
                                    <StatusMark
                                        tone="live"
                                        word={t(
                                            'settings.cluster.previewValid'
                                        )}
                                    />
                                    <KeyValueList
                                        items={[
                                            {
                                                label: t(
                                                    'settings.cluster.previewClusterName'
                                                ),
                                                value: previewDetails.clusterName,
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewClusterId'
                                                ),
                                                value: (
                                                    <MonoId
                                                        value={
                                                            previewDetails.clusterId
                                                        }
                                                        label={t(
                                                            'settings.cluster.previewClusterId'
                                                        )}
                                                    />
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewSpecRevision'
                                                ),
                                                value: String(
                                                    previewDetails.specRevision
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewFounders'
                                                ),
                                                value: (
                                                    <AddressList
                                                        addresses={
                                                            previewDetails.founderAddrs
                                                        }
                                                    />
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewRoleCap'
                                                ),
                                                value: roleCapLabel(
                                                    previewDetails.roleCap,
                                                    roleCapWords
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewExpiresAt'
                                                ),
                                                value: formatJoinCodeExpiry(
                                                    previewDetails.expiresAt
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewDatabaseMode'
                                                ),
                                                value: databaseModeWord(
                                                    previewDetails.databaseMode
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.previewDashboardEnabled'
                                                ),
                                                value: (
                                                    <StatusMark
                                                        tone={
                                                            previewDetails.dashboardEnabled
                                                                ? 'live'
                                                                : 'idle'
                                                        }
                                                        word={t(
                                                            previewDetails.dashboardEnabled
                                                                ? 'settings.cluster.enabled'
                                                                : 'settings.cluster.disabled'
                                                        )}
                                                    />
                                                ),
                                            },
                                        ]}
                                    />
                                </div>
                            ) : previewData !== undefined ? (
                                previewData.valid ? (
                                    <div className="space-y-2">
                                        <StatusMark
                                            tone="idle"
                                            word={t(
                                                'settings.cluster.previewUnavailable'
                                            )}
                                        />
                                        <p className="text-muted-foreground text-sm">
                                            {t(
                                                'settings.cluster.previewMissingDetails'
                                            )}
                                        </p>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        <StatusMark
                                            tone="fault"
                                            word={t(
                                                'settings.cluster.previewInvalid'
                                            )}
                                        />
                                        {previewData.reasonCode !== null ? (
                                            <p className="text-muted-foreground text-sm">
                                                {t(
                                                    'settings.cluster.previewReason',
                                                    {
                                                        reason: previewData.reasonCode,
                                                    }
                                                )}
                                            </p>
                                        ) : null}
                                    </div>
                                )
                            ) : null}
                            <p className="text-muted-foreground text-sm">
                                {t('settings.cluster.previewNote')}
                            </p>
                        </div>
                    </Section>

                    <Section
                        as="h3"
                        title={t('settings.cluster.revokeTitle')}
                        description={t('settings.cluster.revokeDescription')}
                    >
                        <div className="space-y-4">
                            <Field
                                label={t('settings.cluster.revokeJtiLabel')}
                                hint={t('settings.cluster.revokeJtiHint')}
                                error={jtiError}
                            >
                                <TextInput
                                    mono
                                    value={jti}
                                    disabled={!canOperate || revoke.isPending}
                                    autoComplete="off"
                                    spellCheck={false}
                                    onChange={(event) => {
                                        setJti(event.target.value)
                                    }}
                                />
                            </Field>
                            <div>
                                <Button
                                    variant="danger"
                                    loading={revoke.isPending}
                                    disabled={
                                        !canRevokeJoinCode(canOperate, jti) ||
                                        revoke.isPending
                                    }
                                    onClick={openRevokeConfirm}
                                >
                                    {t('settings.cluster.revokeAction')}
                                </Button>
                            </div>
                            {revoked !== null ? (
                                <div className="space-y-2">
                                    <p className="text-sm font-medium">
                                        {t('settings.cluster.revokedTitle')}
                                    </p>
                                    <StatusMark
                                        tone={capabilityStatusTone(
                                            revoked.status
                                        )}
                                        word={capabilityStatusWord(
                                            revoked.status
                                        )}
                                    />
                                    <KeyValueList
                                        items={[
                                            {
                                                label: t(
                                                    'settings.cluster.revokedJti'
                                                ),
                                                value: (
                                                    <MonoId
                                                        value={revoked.jti}
                                                        label={t(
                                                            'settings.cluster.revokedJti'
                                                        )}
                                                    />
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.clusterId'
                                                ),
                                                value: (
                                                    <MonoId
                                                        value={
                                                            revoked.clusterId
                                                        }
                                                        label={t(
                                                            'settings.cluster.clusterId'
                                                        )}
                                                    />
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedSpecRevision'
                                                ),
                                                value: String(
                                                    revoked.specRevision
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedRoleCap'
                                                ),
                                                value: roleCapLabel(
                                                    revoked.roleCap,
                                                    roleCapWords
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.issuedExpiresAt'
                                                ),
                                                value: formatJoinCodeExpiry(
                                                    revoked.expiresAt
                                                ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.revokedUsedAt'
                                                ),
                                                value:
                                                    revoked.usedAt === null ? (
                                                        t(
                                                            'settings.cluster.notUsed'
                                                        )
                                                    ) : (
                                                        <Time
                                                            value={
                                                                revoked.usedAt
                                                            }
                                                            mode="absolute"
                                                        />
                                                    ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.revokedUsedBy'
                                                ),
                                                value:
                                                    revoked.usedByNodeId ===
                                                        null ||
                                                    revoked.usedByNodeId ===
                                                        '' ? (
                                                        t(
                                                            'settings.cluster.notUsed'
                                                        )
                                                    ) : (
                                                        <MonoId
                                                            value={
                                                                revoked.usedByNodeId
                                                            }
                                                            label={t(
                                                                'settings.cluster.revokedUsedBy'
                                                            )}
                                                        />
                                                    ),
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.revokedIssuedBy'
                                                ),
                                                value: revoked.issuedBy,
                                            },
                                            {
                                                label: t(
                                                    'settings.cluster.revokedCreatedAt'
                                                ),
                                                value: (
                                                    <Time
                                                        value={
                                                            revoked.createdAt
                                                        }
                                                        mode="absolute"
                                                    />
                                                ),
                                            },
                                        ]}
                                    />
                                </div>
                            ) : null}
                        </div>
                    </Section>
                </div>
            </Panel>

            <ConfirmDialog
                open={confirmOpen}
                onOpenChange={(open) => {
                    setConfirmOpen(open)
                    if (!open) revoke.reset()
                }}
                title={t('settings.cluster.revokeConfirmTitle', {
                    jti: jti.trim(),
                })}
                consequence={t('settings.cluster.revokeConfirmConsequence')}
                confirmLabel={t('settings.cluster.revokeConfirmAction')}
                destructive
                pending={revoke.isPending}
                onConfirm={async () => {
                    const target = jti.trim()
                    if (target === '') return
                    const result = await revoke.mutateAsync({ jti: target })
                    setRevoked(result)
                    setJti('')
                    setRevokeAttempted(false)
                }}
            >
                {revokeFailure !== null ? (
                    <FailureAlert
                        failure={revokeFailure}
                        title={t('settings.cluster.revokeRefusedTitle')}
                    />
                ) : null}
            </ConfirmDialog>
        </PageFrame>
    )
}
