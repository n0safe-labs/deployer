'use client'

import { KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    DeclarativeEnvironmentsList,
    DeclarativeSecretBinding,
    DeclarativeDrift,
    DeclarativeHistoryEntry,
} from '@deployer/bff-contracts/modules/declarative'
import {
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    Field,
    InlineAlert,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { DeclarativeMatrixPanel } from '@/domains/declarative/components/declarative-matrix-panel'
import { EnvironmentActions } from '@/domains/declarative/components/environment-actions'
import type { EnvironmentActionTarget } from '@/domains/declarative/components/environment-actions'
import {
    useCreateSecretBinding,
    useDeclarativeDrift,
    useDeclarativeEnvironments,
    useDeclarativeHistory,
    useDeclarativeMatrix,
    useDeclarativeSecrets,
    useRemoveSecretBinding,
} from '@/domains/declarative/hooks'
import {
    defaultSecretBindingForm,
    driftSummary,
    historyEntrySummary,
    secretBindingErrors,
    secretBindingLabel,
    shortHash,
    toSecretCreateInput,
} from '@/domains/declarative/model'

import type { SecretBindingForm } from '@/domains/declarative/model'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Settings → Environments: the declarative surfaces for one project.
 *
 * The project selector is driven by `environments.list` (the cross-project
 * BFF read). Its `notChecked` sources are shown as a warning, never as an
 * empty table: a degraded section is named, while the panels for projects
 * that did answer still render. Selecting a project loads its matrix,
 * secret registry, history and drift; each panel answers its own pending
 * and failed states.
 *
 * Secrets here are pointers only. The binding form takes a name, an
 * environment and an existing variable — there is no value field, because
 * the contract never accepts one.
 */
export function DeclarativeEnvironmentsView() {
    const list = useDeclarativeEnvironments()
    const projects: DeclarativeEnvironmentsList['projects'] =
        list.data?.projects ?? []
    const items: DeclarativeEnvironmentsList['items'] = list.data?.items ?? []
    const notChecked: readonly string[] = list.data?.notChecked ?? []

    const [projectOverride, setProjectOverride] = useState<string | null>(null)
    const selectedProject =
        projects.find((project) => project.id === projectOverride) ??
        projects[0] ??
        (items[0] === undefined
            ? undefined
            : { id: items[0].projectId, name: items[0].projectName })
    const projectId = selectedProject?.id ?? null

    const matrix = useDeclarativeMatrix(projectId)
    const secrets = useDeclarativeSecrets(projectId)
    const history = useDeclarativeHistory(projectId)
    const drift = useDeclarativeDrift(projectId)

    const listItems = items.filter((item) => item.projectId === projectId)
    const targets: EnvironmentActionTarget[] =
        listItems.length > 0
            ? listItems.map((item) => ({
                  id: item.id,
                  name: item.name,
                  slug: item.slug,
                  kind: item.kind,
                  paused: !item.active,
                  requireApproval: item.requireApproval,
                  status: item.status,
              }))
            : (matrix.data?.environments ?? []).map((entry) => ({
                  id: entry.id,
                  name: entry.name,
                  kind: entry.kind,
                  paused: entry.paused,
              }))

    const refreshAll = () => {
        void list.refetch()
        void matrix.refetch()
        void secrets.refetch()
        void history.refetch()
        void drift.refetch()
    }

    return (
        <PageFrame>
            <PageHeader
                title="Environments"
                description="Declared environments, their variable matrix and secret bindings for a project. Secret values are never shown — only names, refs and hashes."
                actions={
                    <Button
                        variant="secondary"
                        loading={list.isFetching}
                        onClick={refreshAll}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {notChecked.length > 0 ? (
                <NotChecked
                    sources={notChecked}
                    onRetry={() => void list.refetch()}
                />
            ) : null}

            {list.isPending && list.data === undefined ? (
                <SkeletonRows rows={5} />
            ) : list.isError && list.data === undefined ? (
                <ReadError
                    what="the environments"
                    onRetry={() => void list.refetch()}
                />
            ) : projects.length === 0 && items.length === 0 ? (
                <EmptyState
                    icon={KeyRound}
                    title="No projects to show"
                    hint="No project answered the environments read, so there is nothing to select yet. Refresh if a project was just created."
                />
            ) : (
                <>
                    <Field label="Project" className="max-w-sm">
                        <Select
                            value={projectId ?? undefined}
                            onValueChange={(value) => {
                                setProjectOverride(value)
                            }}
                            placeholder="Choose a project"
                            options={projects.map((project) => ({
                                value: project.id,
                                label: project.name,
                            }))}
                            aria-label="Project"
                        />
                    </Field>

                    {projectId === null ? null : (
                        <div className="flex flex-col gap-6">
                            <DeclarativeMatrixPanel
                                projectId={projectId}
                                view={matrix.data}
                                pending={
                                    matrix.isPending &&
                                    matrix.data === undefined
                                }
                                failed={
                                    matrix.isError && matrix.data === undefined
                                }
                                onRetry={() => void matrix.refetch()}
                            />

                            <EnvironmentActions
                                projectId={projectId}
                                environments={targets}
                            />

                            <SecretsSection
                                projectId={projectId}
                                environments={targets}
                                bindings={secrets.data?.items ?? []}
                                pending={
                                    secrets.isPending &&
                                    secrets.data === undefined
                                }
                                failed={
                                    secrets.isError &&
                                    secrets.data === undefined
                                }
                                onRetry={() => void secrets.refetch()}
                            />

                            <div className="grid items-start gap-6 xl:grid-cols-2">
                                <HistorySection
                                    entries={history.data?.items ?? []}
                                    total={history.data?.total}
                                    pending={
                                        history.isPending &&
                                        history.data === undefined
                                    }
                                    failed={
                                        history.isError &&
                                        history.data === undefined
                                    }
                                    onRetry={() => void history.refetch()}
                                />
                                <DriftSection
                                    drift={drift.data}
                                    pending={
                                        drift.isPending &&
                                        drift.data === undefined
                                    }
                                    failed={
                                        drift.isError &&
                                        drift.data === undefined
                                    }
                                    onRetry={() => void drift.refetch()}
                                />
                            </div>
                        </div>
                    )}
                </>
            )}
        </PageFrame>
    )
}

// ─── Secret bindings ────────────────────────────────────────────────────────

function SecretsSection({
    projectId,
    environments,
    bindings,
    pending,
    failed,
    onRetry,
}: {
    projectId: string
    environments: readonly EnvironmentActionTarget[]
    bindings: readonly DeclarativeSecretBinding[]
    pending: boolean
    failed: boolean
    onRetry: () => void
}) {
    const create = useCreateSecretBinding()
    const remove = useRemoveSecretBinding()
    const [form, setForm] = useState<SecretBindingForm>(() =>
        defaultSecretBindingForm()
    )
    const [errors, setErrors] = useState<
        Partial<
            Record<
                'name' | 'environmentId' | 'variableId' | 'description',
                string
            >
        >
    >({})
    const [removing, setRemoving] = useState<DeclarativeSecretBinding | null>(
        null
    )

    const submit = async () => {
        const nextErrors = secretBindingErrors(form)
        setErrors(nextErrors)
        if (Object.keys(nextErrors).length > 0) return
        try {
            await create.mutateAsync({
                params: { projectId },
                body: toSecretCreateInput(form),
            })
            // Nothing secret-shaped was entered, and the form still clears.
            setForm(defaultSecretBindingForm())
            setErrors({})
        } catch {
            // The mutation toast already said what failed; keep the form.
        }
    }

    return (
        <Panel
            title="Secret bindings"
            meta={`${String(bindings.length)}`}
            description="A binding is a name that points at an existing variable — secret://name. No value is entered or shown here; values live on the variables surface."
        >
            {pending ? (
                <div className="px-4 py-3">
                    <SkeletonRows rows={3} />
                </div>
            ) : failed ? (
                <div className="p-4">
                    <ReadError what="the secret bindings" onRetry={onRetry} />
                </div>
            ) : (
                <>
                    {bindings.length === 0 ? (
                        <EmptyState
                            title="No secret bindings yet"
                            hint="Bind a name to a variable that already exists in an environment, and deployer.yaml can reference it as secret://name."
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {bindings.map((binding) => (
                                <li
                                    key={binding.id}
                                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-mono text-sm break-all">
                                            {secretBindingLabel(binding)}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            {binding.environmentName ??
                                                'Unknown environment'}
                                            {binding.description !== null &&
                                            binding.description !== ''
                                                ? ` · ${binding.description}`
                                                : ''}
                                        </p>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        iconStart={<Trash2 aria-hidden />}
                                        onClick={() => {
                                            setRemoving(binding)
                                        }}
                                    >
                                        Remove binding
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}

                    <form
                        className="border-border space-y-4 border-t px-4 py-4"
                        onSubmit={(event) => {
                            event.preventDefault()
                            void submit()
                        }}
                    >
                        <p className="font-medium">Bind a secret name</p>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="Secret name"
                                required
                                error={errors.name}
                                hint="Lowercase name used after secret://"
                            >
                                <TextInput
                                    mono
                                    value={form.name}
                                    onChange={(event) => {
                                        setForm((current) => ({
                                            ...current,
                                            name: event.target.value,
                                        }))
                                    }}
                                    placeholder="db-password"
                                />
                            </Field>
                            <Field
                                label="Environment"
                                required
                                error={errors.environmentId}
                            >
                                <Select
                                    value={
                                        form.environmentId === ''
                                            ? undefined
                                            : form.environmentId
                                    }
                                    onValueChange={(value) => {
                                        setForm((current) => ({
                                            ...current,
                                            environmentId: value,
                                        }))
                                    }}
                                    placeholder="Choose an environment"
                                    options={environments.map((entry) => ({
                                        value: entry.id,
                                        label: entry.name,
                                    }))}
                                    aria-label="Binding environment"
                                />
                            </Field>
                            <Field
                                label="Existing variable ID"
                                required
                                error={errors.variableId}
                                hint="The variable that already holds the value. No value is typed here."
                            >
                                <TextInput
                                    mono
                                    value={form.variableId}
                                    onChange={(event) => {
                                        setForm((current) => ({
                                            ...current,
                                            variableId: event.target.value,
                                        }))
                                    }}
                                    placeholder="Variable id"
                                />
                            </Field>
                            <Field
                                label="Description"
                                optional
                                error={errors.description}
                            >
                                <TextInput
                                    value={form.description}
                                    onChange={(event) => {
                                        setForm((current) => ({
                                            ...current,
                                            description: event.target.value,
                                        }))
                                    }}
                                    placeholder="What this secret is for"
                                />
                            </Field>
                        </div>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={create.pending}
                            iconStart={<Plus aria-hidden />}
                        >
                            Bind secret
                        </Button>
                    </form>
                </>
            )}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing?.ref ?? 'this binding'}?`}
                consequence="The binding is removed and secret:// references stop resolving through it. The variable underneath is kept — removing a name never deletes a credential."
                confirmLabel="Remove binding"
                pending={remove.pending}
                onConfirm={async () => {
                    if (removing === null) return undefined
                    await remove.mutateAsync({
                        params: { projectId, name: removing.name },
                    })
                    setRemoving(null)
                    return undefined
                }}
            />
        </Panel>
    )
}

// ─── History ────────────────────────────────────────────────────────────────

function historyTone(status: DeclarativeHistoryEntry['status']): Tone {
    if (status === 'applied') return 'live'
    if (status === 'running') return 'motion'
    if (status === 'refused' || status === 'failed') return 'fault'
    return 'idle'
}

function HistorySection({
    entries,
    total,
    pending,
    failed,
    onRetry,
}: {
    entries: readonly DeclarativeHistoryEntry[]
    total: number | undefined
    pending: boolean
    failed: boolean
    onRetry: () => void
}) {
    return (
        <Panel
            title="History"
            meta={
                total === undefined
                    ? undefined
                    : `${String(entries.length)} of ${String(total)}`
            }
            description="Plan and apply runs, including refused ones. Secret references show a ref and a hash only."
        >
            {pending ? (
                <div className="px-4 py-3">
                    <SkeletonRows rows={3} />
                </div>
            ) : failed ? (
                <div className="p-4">
                    <ReadError
                        what="the declarative history"
                        onRetry={onRetry}
                    />
                </div>
            ) : entries.length === 0 ? (
                <EmptyState
                    title="No plan or apply yet"
                    hint="Runs of the declarative plan and apply land here with who ran them and what changed."
                />
            ) : (
                <ul className="divide-border divide-y">
                    {entries.map((entry) => {
                        const summary = historyEntrySummary(entry)
                        return (
                            <li key={entry.id} className="space-y-2 px-4 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium capitalize">
                                        {summary.operation}
                                    </span>
                                    <StatusMark
                                        tone={historyTone(entry.status)}
                                        word={summary.status}
                                    />
                                    <span className="text-muted-foreground text-sm">
                                        {summary.actor}
                                    </span>
                                    <span className="text-muted-foreground ml-auto text-sm">
                                        <Time value={entry.createdAt} />
                                    </span>
                                </div>
                                <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
                                    <span>plan {summary.shortPlanHash}</span>
                                    <MonoId
                                        value={summary.planHash}
                                        short
                                        copy={false}
                                        label="plan hash"
                                    />
                                    <span>
                                        manifest {summary.shortManifestHash}
                                    </span>
                                </p>
                                {summary.changedResources.length > 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                        {summary.changedResources
                                            .slice(0, 3)
                                            .join(' · ')}
                                        {summary.changedResources.length > 3
                                            ? ` · +${String(summary.changedResources.length - 3)} more`
                                            : ''}
                                    </p>
                                ) : null}
                                {summary.secretRefs.length > 0 ? (
                                    <p className="flex flex-wrap gap-1.5">
                                        {summary.secretRefs.map((reference) => (
                                            <Badge key={reference.name}>
                                                {reference.ref} ·{' '}
                                                {reference.shortHash} ·{' '}
                                                {reference.present
                                                    ? 'present'
                                                    : 'absent'}
                                            </Badge>
                                        ))}
                                    </p>
                                ) : null}
                            </li>
                        )
                    })}
                </ul>
            )}
        </Panel>
    )
}

// ─── Drift (read-only) ──────────────────────────────────────────────────────

function DriftSection({
    drift,
    pending,
    failed,
    onRetry,
}: {
    drift: DeclarativeDrift | undefined
    pending: boolean
    failed: boolean
    onRetry: () => void
}) {
    const summary = drift === undefined ? null : driftSummary(drift)
    return (
        <Panel
            title="Drift"
            description="Whether live state has departed from the last applied document. Read-only — drift is shown here, never applied from this page."
        >
            {pending ? (
                <div className="px-4 py-3">
                    <SkeletonRows rows={3} />
                </div>
            ) : failed ? (
                <div className="p-4">
                    <ReadError what="the drift check" onRetry={onRetry} />
                </div>
            ) : summary === null || drift === undefined ? (
                <EmptyState
                    title="Drift not checked yet"
                    hint="Choose a project to compare live state with the last applied document."
                />
            ) : (
                <div className="space-y-3 px-4 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusMark tone={summary.tone} word={summary.word} />
                        {drift.managed ? (
                            <Badge>File-managed</Badge>
                        ) : (
                            <Badge>Not file-managed</Badge>
                        )}
                        <span className="text-muted-foreground font-mono text-xs">
                            manifest {summary.shortManifestHash} · hash{' '}
                            {shortHash(drift.manifestHash)}
                        </span>
                    </div>
                    <p className="text-muted-foreground text-sm">
                        {summary.appliedAt === null
                            ? 'Nothing has been applied yet.'
                            : `Last applied `}
                        {summary.appliedAt !== null ? (
                            <Time value={summary.appliedAt} />
                        ) : null}
                    </p>
                    {!drift.managed ? (
                        <InlineAlert tone="info" title="Not managed by a file">
                            This project is not declared by a deployer.yaml
                            document, so there is no applied state to drift
                            from.
                        </InlineAlert>
                    ) : null}
                    {summary.changes.length > 0 ? (
                        <ul className="list-disc space-y-1 pl-4 text-sm">
                            {summary.changes.slice(0, 8).map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    ) : drift.managed && !drift.drifted ? (
                        <p className="text-muted-foreground text-sm">
                            Live state matches the applied document.
                        </p>
                    ) : null}
                    {drift.secretDrift.length > 0 ? (
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium">
                                Secret references
                                {summary.changedSecrets > 0
                                    ? ` — ${String(summary.changedSecrets)} changed`
                                    : ''}
                            </p>
                            <ul className="space-y-1">
                                {drift.secretDrift.map((entry) => (
                                    <li
                                        key={entry.name}
                                        className="flex flex-wrap items-center gap-2 text-sm"
                                    >
                                        <span className="font-mono text-xs">
                                            {entry.ref} ·{' '}
                                            {shortHash(entry.hash)}
                                        </span>
                                        {entry.changed ? (
                                            <Badge>Changed</Badge>
                                        ) : (
                                            <Badge>Unchanged</Badge>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : null}
                </div>
            )}
        </Panel>
    )
}
