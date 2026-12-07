'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    availableBuiltinVariables,
    BUILTIN_VARIABLE_CATEGORY_LABEL,
    type BuiltinFacts,
    type BuiltinServiceKind,
} from '@deployer/contracts-entities/entities/configuration/deployer-variables'
import {
    Badge,
    Button,
    ConfirmDialog,
    CopyButton,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    IconButton,
    InlineAlert,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    Switch,
    Textarea,
    Time,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDeleteVariable,
    useImportVariables,
    useSaveVariable,
    useServiceVariables,
} from '@/domains/service-runtime/hooks'
import {
    isValidKey,
    looksSecret,
    parseEnv,
    SCOPE_LABEL,
    type EnvImportItem,
    type ServiceVariable,
    type VariableScope,
} from '@/domains/service-runtime/variables'
import { useService, useServiceEnvironments } from '@/domains/services/hooks'
import { AppLink } from '@/lib/app-link'

const FALLBACK_ENVIRONMENTS = [
    { id: 'production', name: 'Production' },
    { id: 'staging', name: 'Staging' },
]

const SCOPE_OPTIONS = (['runtime', 'build', 'both'] as const).map((value) => ({
    value,
    label: SCOPE_LABEL[value],
}))

const MASK = '••••••••••••'

// ── add / edit ───────────────────────────────────────────────────────────────

function VariableSheet({
    serviceId,
    environmentId,
    environmentName,
    target,
    override,
    existingKeys,
    open,
    onOpenChange,
}: {
    serviceId: string
    environmentId: string
    environmentName: string
    /** `null` adds a variable. */
    target: ServiceVariable | null
    /** True when a shared environment row is being copied into a service override. */
    override?: boolean
    existingKeys: ReadonlySet<string>
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const editing = target !== null && override !== true
    const form = useFormState({
        initial: { key: target?.key ?? '', value: target?.value ?? '' },
        rules: {
            key: [
                (value: string) =>
                    value.trim() === ''
                        ? 'Enter a name, like DATABASE_URL'
                        : isValidKey(value.trim())
                          ? undefined
                          : 'Use letters, numbers and underscores, and do not start with a number',
            ],
        },
    })
    const [secretChoice, setSecretChoice] = useState<boolean | null>(
        target ? target.secret : null
    )
    const [scope, setScope] = useState<VariableScope>(
        target?.scope ?? 'runtime'
    )
    const [builtinPicker, setBuiltinPicker] = useState('')
    const service = useService(serviceId).data as
        | {
              service?: {
                  type?: string
                  providerId?: string
                  port?: number | null
                  groupId?: string | null
                  customDomains?: unknown
              }
          }
        | undefined
    // What the picker may offer: the service's own kind, port, route and source, so a
    // worker is never offered a public URL and an image is never offered a commit.
    const builtinFacts = useMemo<BuiltinFacts>(() => {
        const detail = service?.service
        const providerId = detail?.providerId ?? null
        return {
            kind: (detail?.type as BuiltinServiceKind | undefined) ?? null,
            hasPort: detail?.port !== null && detail?.port !== undefined,
            hasPublicRoute:
                Array.isArray(detail?.customDomains) &&
                detail.customDomains.length > 0,
            sourceType:
                providerId === 'github' || providerId === 'gitlab'
                    ? providerId
                    : providerId === 'container-registry'
                      ? 'image'
                      : providerId,
            hasGroup: detail?.groupId !== null && detail?.groupId !== undefined,
            siblingNames: ['<name>'],
        }
    }, [service])
    const builtinOptions = useMemo(
        () => availableBuiltinVariables(builtinFacts),
        [builtinFacts]
    )

    const key = form.values.key.trim()
    const secret = secretChoice ?? looksSecret(key)
    const duplicate =
        !editing && override !== true && key !== '' && existingKeys.has(key)

    const save = useSaveVariable(serviceId, environmentId)

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            setSecretChoice(target ? target.secret : null)
            setScope(target?.scope ?? 'runtime')
        }
        onOpenChange(next)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={
                override === true
                    ? `Override ${target?.key ?? ''} for this service`
                    : target
                      ? `Edit ${target.key}`
                      : 'Add a variable'
            }
            description={
                override === true
                    ? `Creates a service-scoped row in ${environmentName}; the shared environment row stays unchanged for every sibling.`
                    : `Applies to ${environmentName}. The service reads it the next time it starts.`
            }
            submitLabel={
                override === true
                    ? 'Create override'
                    : editing
                      ? 'Save variable'
                      : 'Add variable'
            }
            pending={save.pending}
            submitDisabled={
                duplicate ||
                (target !== null &&
                    !form.dirty &&
                    secret === target.secret &&
                    scope === target.scope)
            }
            onSubmit={form.submit((values) => {
                save.mutate(
                    {
                        ...(target && override !== true
                            ? { id: target.id }
                            : {}),
                        key: values.key.trim(),
                        value: values.value,
                        secret,
                        scope,
                    },
                    {
                        onSuccess: () => {
                            close(false)
                        },
                    }
                )
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <div className="space-y-4">
                <Field
                    label="Name"
                    hint={
                        editing
                            ? 'To rename a variable, add a new one and delete this one.'
                            : undefined
                    }
                    error={
                        form.error('key') ??
                        (duplicate
                            ? `${key} already exists in ${environmentName}. Edit it instead of adding it again.`
                            : undefined)
                    }
                    required
                >
                    <TextInput
                        {...form.bind('key')}
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        disabled={editing}
                    />
                </Field>
                <Field
                    label="Value"
                    optional
                    hint="A value may mix text and builtin variables; they are resolved when the service is deployed."
                >
                    <Textarea
                        {...form.bind('value')}
                        mono
                        rows={3}
                        spellCheck={false}
                        autoComplete="off"
                    />
                    <Select
                        value={builtinPicker}
                        onValueChange={(key) => {
                            const token = '${' + key + '}'
                            const current = form.values.value
                            form.set(
                                'value',
                                current === '' || /\s$/.test(current)
                                    ? current + token
                                    : current + ' ' + token
                            )
                            setBuiltinPicker('')
                        }}
                        options={builtinOptions.map((entry) => ({
                            value: entry.key,
                            label: '${' + entry.key + '}',
                            description: entry.description,
                        }))}
                        placeholder="Insert a builtin variable…"
                    />
                    <p className="text-muted-foreground mt-1 text-xs">
                        {Object.entries(BUILTIN_VARIABLE_CATEGORY_LABEL)
                            .map(([category, label]) => ({
                                label,
                                count: builtinOptions.filter(
                                    (entry) => entry.category === category
                                ).length,
                            }))
                            .filter((entry) => entry.count > 0)
                            .map(
                                (entry) =>
                                    `${entry.label} (${String(entry.count)})`
                            )
                            .join(' · ')}
                    </p>
                </Field>
                <Field
                    label="Available during"
                    hint="Build values are only read while the image is built."
                >
                    <Select
                        value={scope}
                        onValueChange={(next) => {
                            setScope(next as VariableScope)
                        }}
                        options={SCOPE_OPTIONS}
                    />
                </Field>
                <Switch
                    checked={secret}
                    onCheckedChange={setSecretChoice}
                    label="Keep it secret"
                    description={
                        secretChoice === null && secret
                            ? 'Turned on because the name looks sensitive. The value is hidden in the list.'
                            : 'The value is hidden in the list until someone reveals it.'
                    }
                />
            </div>
        </FormSheet>
    )
}

// ── paste .env ───────────────────────────────────────────────────────────────

function PasteEnvSheet({
    serviceId,
    environmentId,
    environmentName,
    existingKeys,
    open,
    onOpenChange,
}: {
    serviceId: string
    environmentId: string
    environmentName: string
    existingKeys: ReadonlySet<string>
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [text, setText] = useState('')
    const parsed = useMemo(() => parseEnv(text), [text])
    const items = useMemo<EnvImportItem[]>(
        () =>
            parsed.items.map((item) => ({
                ...item,
                exists: existingKeys.has(item.key),
            })),
        [parsed.items, existingKeys]
    )
    const updating = items.filter((item) => item.exists).length
    const adding = items.length - updating
    const secrets = items.filter((item) => item.secret).length
    const run = useImportVariables(serviceId, environmentId)

    const close = (next: boolean) => {
        if (!next) setText('')
        onOpenChange(next)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title="Paste a .env file"
            description={`One KEY=VALUE per line. Lines starting with # are ignored. Imported into ${environmentName}.`}
            submitLabel={
                items.length > 0
                    ? `Import ${String(items.length)} variables`
                    : 'Import variables'
            }
            pending={run.pending}
            submitDisabled={items.length === 0}
            size="lg"
            onSubmit={(event) => {
                event.preventDefault()
                run.mutate(items, {
                    onSuccess: () => {
                        close(false)
                    },
                })
            }}
            error={run.error ? errorMessage(run.error) : undefined}
        >
            <div className="space-y-4">
                <Field label="Contents">
                    <Textarea
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value)
                        }}
                        mono
                        rows={10}
                        spellCheck={false}
                        autoComplete="off"
                        placeholder={
                            'API_URL=https://api.example.com\nSESSION_SECRET=change-me'
                        }
                    />
                </Field>

                {text.trim() === '' ? (
                    <p className="text-muted-foreground text-sm">
                        Paste your file above to see what will change before
                        anything is imported.
                    </p>
                ) : (
                    <div className="space-y-3" aria-live="polite">
                        <p className="text-sm">
                            <span className="font-medium tabular-nums">
                                {items.length}
                            </span>{' '}
                            {items.length === 1 ? 'variable' : 'variables'}{' '}
                            found:{' '}
                            <span className="tabular-nums">{adding}</span> new,{' '}
                            <span className="tabular-nums">{updating}</span>{' '}
                            replacing a value,{' '}
                            <span className="tabular-nums">{secrets}</span> kept
                            secret.
                        </p>
                        {parsed.duplicates.length > 0 ? (
                            <InlineAlert tone="warn" title="Repeated keys">
                                {parsed.duplicates.join(', ')} appear more than
                                once. The last value wins.
                            </InlineAlert>
                        ) : null}
                        {updating > 0 ? (
                            <InlineAlert
                                tone="warn"
                                title="Existing values will be replaced"
                            >
                                {items
                                    .filter((item) => item.exists)
                                    .map((item) => item.key)
                                    .join(', ')}{' '}
                                already {updating === 1 ? 'exists' : 'exist'} in{' '}
                                {environmentName}.
                            </InlineAlert>
                        ) : null}
                        {parsed.invalid.length > 0 ? (
                            <InlineAlert
                                tone="danger"
                                title={`${String(parsed.invalid.length)} ${parsed.invalid.length === 1 ? 'line' : 'lines'} skipped`}
                            >
                                <ul className="space-y-1">
                                    {parsed.invalid.slice(0, 5).map((entry) => (
                                        <li key={entry.line}>
                                            Line {entry.line}: {entry.reason}.
                                        </li>
                                    ))}
                                </ul>
                                Fix them above, or import without them.
                            </InlineAlert>
                        ) : null}
                    </div>
                )}
            </div>
        </FormSheet>
    )
}

// ── the page body ────────────────────────────────────────────────────────────

export function VariablesView({ serviceId }: { serviceId: string }) {
    const project = useServiceEnvironments(serviceId)
    const environments = useMemo(() => {
        const real = project.data?.environments ?? []
        return real.length > 0
            ? real.map((env) => ({ id: env.id, name: env.name }))
            : FALLBACK_ENVIRONMENTS
    }, [project.data?.environments])

    const [chosen, setChosen] = useState<string | null>(null)
    const environment =
        environments.find((env) => env.id === chosen) ?? environments[0]
    const environmentId = environment?.id ?? 'production'
    const environmentName = environment?.name ?? 'Production'

    const query = useServiceVariables(serviceId, environmentId)
    const remove = useDeleteVariable(serviceId)

    const [filter, setFilter] = useState('')
    const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
    const [sheet, setSheet] = useState<{
        target: ServiceVariable | null
        override?: boolean
    } | null>(null)
    const [pasting, setPasting] = useState(false)
    const [deleting, setDeleting] = useState<ServiceVariable | null>(null)

    const rows = useMemo(() => query.data ?? [], [query.data])
    const existingKeys = useMemo(
        () => new Set(rows.map((row) => row.key)),
        [rows]
    )
    const shown = useMemo(() => {
        const needle = filter.trim().toLowerCase()
        return needle === ''
            ? rows
            : rows.filter((row) => row.key.toLowerCase().includes(needle))
    }, [rows, filter])

    const toggle = (id: string) => {
        setRevealed((current) => {
            const next = new Set(current)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const columns: DataTableColumn<ServiceVariable>[] = [
        {
            id: 'key',
            header: 'Name',
            primary: true,
            cell: (row) => (
                <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm">{row.key}</span>
                    {row.secret ? <Badge>Secret</Badge> : null}
                    {row.source === 'environment' ? (
                        <Badge>Environment</Badge>
                    ) : null}
                </span>
            ),
        },
        {
            id: 'value',
            header: 'Value',
            cell: (row) => {
                const visible = !row.secret || revealed.has(row.id)
                return (
                    <span className="flex items-center gap-1">
                        <span
                            className="max-w-[16rem] truncate font-mono text-sm sm:max-w-xs"
                            title={visible ? row.value : undefined}
                        >
                            {visible
                                ? row.value === ''
                                    ? 'Empty'
                                    : row.value
                                : MASK}
                        </span>
                        {row.secret ? (
                            <IconButton
                                size="sm"
                                variant="quiet"
                                aria-label={`${visible ? 'Hide' : 'Reveal'} value of ${row.key}`}
                                onClick={() => {
                                    toggle(row.id)
                                }}
                            >
                                {visible ? (
                                    <EyeOff aria-hidden />
                                ) : (
                                    <Eye aria-hidden />
                                )}
                            </IconButton>
                        ) : null}
                        <CopyButton
                            value={row.value}
                            label={`value of ${row.key}`}
                        />
                    </span>
                )
            },
        },
        {
            id: 'scope',
            header: 'Available during',
            hideBelow: 'md',
            cell: (row) => SCOPE_LABEL[row.scope],
        },
        {
            id: 'updated',
            header: 'Updated',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => <Time value={row.updatedAt} />,
        },
    ]

    return (
        <>
            <InlineAlert
                tone="info"
                title="Changes apply on the next release"
                action={
                    <Button asChild size="sm" variant="secondary">
                        <AppLink href={`/services/${serviceId}/runtime`}>
                            Runtime → Restart
                        </AppLink>
                    </Button>
                }
            >
                The service reads these values when it starts. Restart it from
                Runtime to apply saved changes now, or wait for the next
                release.
            </InlineAlert>

            <Panel
                title="Variables"
                meta={
                    query.data
                        ? `${String(shown.length)} of ${String(rows.length)}`
                        : undefined
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            onClick={() => {
                                setPasting(true)
                            }}
                        >
                            Paste .env
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet({ target: null })
                            }}
                        >
                            Add variable
                        </Button>
                    </div>
                }
            >
                <DataTable
                    caption={`Variables in ${environmentName}`}
                    rows={shown}
                    getRowId={(row) => row.id}
                    columns={columns}
                    maxHeight="none"
                    loading={query.isPending}
                    error={
                        query.isError && !query.data ? (
                            <ReadError
                                what="the variables"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            {environments.length <= 4 ? (
                                <SegmentedControl
                                    aria-label="Environment"
                                    size="sm"
                                    value={environmentId}
                                    onValueChange={setChosen}
                                    options={environments.map((env) => ({
                                        value: env.id,
                                        label: env.name,
                                    }))}
                                />
                            ) : (
                                <Select
                                    aria-label="Environment"
                                    className="w-48"
                                    value={environmentId}
                                    onValueChange={setChosen}
                                    options={environments.map((env) => ({
                                        value: env.id,
                                        label: env.name,
                                    }))}
                                />
                            )}
                            <SearchInput
                                className="w-full sm:max-w-xs"
                                aria-label="Search variables"
                                placeholder="Search by name"
                                value={filter}
                                onValueChange={setFilter}
                            />
                        </div>
                    }
                    empty={
                        filter.trim() !== '' ? (
                            <EmptyState
                                title="No variable matches"
                                hint="Check the spelling, or clear the search to see all of them."
                                action={
                                    <Button
                                        onClick={() => {
                                            setFilter('')
                                        }}
                                    >
                                        Clear search
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title={`No variable in ${environmentName} yet`}
                                hint="Add one, or paste a .env file to bring several in at once."
                                action={
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setSheet({ target: null })
                                        }}
                                    >
                                        Add variable
                                    </Button>
                                }
                            />
                        )
                    }
                    rowActions={(row) =>
                        row.source === 'environment'
                            ? [
                                  {
                                      label: 'Override for this service',
                                      onSelect: () => {
                                          setSheet({
                                              target: row,
                                              override: true,
                                          })
                                      },
                                  },
                              ]
                            : [
                                  {
                                      label: 'Edit variable',
                                      onSelect: () => {
                                          setSheet({ target: row })
                                      },
                                  },
                                  {
                                      label: 'Delete variable',
                                      tone: 'danger',
                                      separatorBefore: true,
                                      onSelect: () => {
                                          setDeleting(row)
                                      },
                                  },
                              ]
                    }
                    rowActionsLabel={(row) => `Actions for ${row.key}`}
                />
            </Panel>

            {sheet ? (
                <VariableSheet
                    key={sheet.target?.id ?? `new-${environmentId}`}
                    serviceId={serviceId}
                    environmentId={environmentId}
                    environmentName={environmentName}
                    target={sheet.target}
                    {...(sheet.override === true ? { override: true } : {})}
                    existingKeys={existingKeys}
                    open
                    onOpenChange={(open) => {
                        if (!open) setSheet(null)
                    }}
                />
            ) : null}
            <PasteEnvSheet
                serviceId={serviceId}
                environmentId={environmentId}
                environmentName={environmentName}
                existingKeys={existingKeys}
                open={pasting}
                onOpenChange={setPasting}
            />
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete ${deleting?.key ?? 'variable'}?`}
                consequence={`It is removed from ${environmentName}. The running service keeps its value until it restarts.`}
                confirmLabel="Delete variable"
                destructive
                pending={remove.pending}
                onConfirm={() =>
                    deleting
                        ? remove.mutateAsync({
                              id: deleting.id,
                              key: deleting.key,
                              environmentId,
                          })
                        : undefined
                }
            />
        </>
    )
}
