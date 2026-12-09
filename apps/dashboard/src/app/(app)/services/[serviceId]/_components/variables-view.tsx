'use client'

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
    cn,
    ConfirmDialog,
    CopyButton,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    Panel,
    PLACEHOLDER,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    SkeletonCard,
    Switch,
    Textarea,
    Time,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useDrift } from '@/domains/service-config/hooks'
import { runtimeEnvironmentKeys } from '@/domains/service-config/model'
import {
    useApplyEnvironmentChanges,
    useDeleteVariable,
    useImportVariables,
    useRotateVariable,
    useSaveVariable,
    useServiceVariables,
} from '@/domains/service-runtime/hooks'
import {
    describeReference,
    draftProblems,
    isValidKey,
    looksSecret,
    parseEnv,
    resolutionLabel,
    SCOPE_LABEL,
    variableValueKind,
    type EnvImportItem,
    type ServiceVariable,
    type VariableDraft,
    type VariableScope,
} from '@/domains/service-runtime/variables'
import { useService, useServiceEnvironments } from '@/domains/services/hooks'

const SCOPE_OPTIONS = (['runtime', 'build', 'both'] as const).map((value) => ({
    value,
    label: SCOPE_LABEL[value],
}))

const MASK = '••••••••••••'

// ── row badges ───────────────────────────────────────────────────────────────

/**
 * The last resolution's outcome as a word, so the state survives colour blindness
 * and greyscale. `Badge` has no tone variants (the neutral label is the whole
 * component), so the two non-neutral tones are class overrides rather than a
 * second design system.
 */
function ResolutionBadge({ row }: { row: ServiceVariable }) {
    const label = resolutionLabel(row.resolutionStatus)
    if (row.resolutionStatus === 'failed') {
        return (
            <Badge
                className="border-fault/40 text-fault"
                title={row.resolutionError ?? undefined}
            >
                {label}
            </Badge>
        )
    }
    if (row.resolutionStatus === 'pending') {
        return <Badge className="bg-muted">{label}</Badge>
    }
    return <Badge>{label}</Badge>
}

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
        initial: {
            key: target?.key ?? '',
            value: target?.value ?? '',
            // Seeded even when the row is fixed, so toggling Dynamic on keeps what
            // was typed earlier in this sheet instead of starting from nothing.
            template: target?.template ?? '',
        },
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
    const [dynamic, setDynamic] = useState<boolean>(target?.dynamic ?? false)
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

    // One object is both what the sheet validates and what the mutation sends, so the
    // Save button can never approve a row the write contract refuses. Only the active
    // half of the row is carried: toggling Dynamic off drops the template instead of
    // leaving one a fixed row cannot have.
    const draft: VariableDraft = {
        key,
        value: form.values.value,
        secret,
        scope,
        dynamic,
        template: dynamic ? form.values.template : null,
    }
    const problems = draftProblems(draft)
    const problem = problems[0]

    const save = useSaveVariable(serviceId, environmentId)

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            setSecretChoice(target ? target.secret : null)
            setScope(target?.scope ?? 'runtime')
            setDynamic(target?.dynamic ?? false)
        }
        onOpenChange(next)
    }

    // The same control under Value and Template: whatever the operator is editing
    // receives the token, so switching modes does not hide the picker or retarget it.
    const activeField = dynamic ? 'template' : 'value'
    const builtinControls = (
        <>
            <Select
                value={builtinPicker}
                onValueChange={(key) => {
                    const token = '${' + key + '}'
                    const current = form.values[activeField]
                    form.set(
                        activeField,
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
                    .map((entry) => `${entry.label} (${String(entry.count)})`)
                    .join(' · ')}
            </p>
        </>
    )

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
                problem !== undefined ||
                duplicate ||
                (target !== null &&
                    !form.dirty &&
                    secret === target.secret &&
                    scope === target.scope &&
                    dynamic === target.dynamic)
            }
            onSubmit={form.submit(() => {
                // The button is already disabled for this case; the guard also covers
                // an implicit submit (Enter in a field) that skips the button.
                if (problem !== undefined) return
                save.mutate(
                    {
                        ...(target && override !== true
                            ? { id: target.id }
                            : {}),
                        ...draft,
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
                <Switch
                    checked={dynamic}
                    onCheckedChange={setDynamic}
                    label="Dynamic value"
                    description="Build the value from other variables when the service is deployed, instead of storing it here."
                />
                {dynamic ? (
                    <Field
                        label="Template"
                        hint="Mix text with ${…} references, like ${DATABASE_URL} or ${project.DB_HOST}. They resolve when the service is deployed, and a resolved secret stays hidden."
                    >
                        <Textarea
                            {...form.bind('template')}
                            mono
                            rows={3}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder="${DATABASE_URL}"
                        />
                        {builtinControls}
                    </Field>
                ) : (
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
                        {builtinControls}
                    </Field>
                )}
                {problem !== undefined && form.dirty ? (
                    <InlineAlert tone="warn" title="Check the variable">
                        {problem}
                    </InlineAlert>
                ) : null}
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
                            ? 'Turned on because the name looks sensitive. The value is write-only: hidden in the list and never returned by the API after saving.'
                            : 'The value is write-only: hidden in the list and never returned by the API after saving.'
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

// ── rotate a secret ──────────────────────────────────────────────────────────

/**
 * Store a new generation of an app secret.
 *
 * Rotation is explicit: the previous value stays valid until the next
 * successful deploy, so a pipeline using the old credential does not break the
 * moment this is saved. Rotating again before that deploy replaces the pending
 * previous generation only when the operator asks for it.
 */
function RotateSecretSheet({
    serviceId,
    environmentId,
    target,
    open,
    onOpenChange,
}: {
    serviceId: string
    environmentId: string
    target: ServiceVariable
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [value, setValue] = useState('')
    const [retirePrevious, setRetirePrevious] = useState(false)
    const rotate = useRotateVariable(serviceId, environmentId)

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`Rotate ${target.key}`}
            description="Stores a new generation. The current value keeps working until the service redeploys successfully; nothing rolls out automatically."
            submitLabel="Rotate secret"
            pending={rotate.pending}
            submitDisabled={value === ''}
            error={rotate.error ? errorMessage(rotate.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                if (value === '') return
                rotate.mutate(
                    {
                        variableId: target.id,
                        value,
                        ...(retirePrevious ? { retirePrevious: true } : {}),
                    },
                    {
                        onSuccess: () => {
                            setValue('')
                            onOpenChange(false)
                        },
                    }
                )
            }}
        >
            <div className="space-y-4">
                <KeyValueList
                    items={[
                        {
                            label: 'Active generation',
                            value: `v${String(target.secretVersion)}`,
                        },
                        {
                            label: 'Previous generation',
                            value: target.hasPreviousValue
                                ? `v${String(target.previousVersion ?? '?')} (still valid)`
                                : 'None',
                        },
                    ]}
                />
                <Field
                    label="New value"
                    required
                    hint="Paste the new credential. It is encrypted at rest and never shown again after saving."
                >
                    <TextInput
                        type="password"
                        autoComplete="new-password"
                        value={value}
                        onChange={(event) => {
                            setValue(event.target.value)
                        }}
                    />
                </Field>
                {target.hasPreviousValue ? (
                    <Field
                        label="Replace the pending previous generation"
                        group
                        hint="Only choose this when the overlap never reached a deployment; the older value is then unreachable."
                    >
                        <Switch
                            checked={retirePrevious}
                            onCheckedChange={setRetirePrevious}
                        />
                    </Field>
                ) : null}
            </div>
        </FormSheet>
    )
}

// ── the page body ────────────────────────────────────────────────────────────

export function VariablesView({ serviceId }: { serviceId: string }) {
    const project = useServiceEnvironments(serviceId)
    const environments = project.data?.environments ?? []

    const [chosen, setChosen] = useState<string | null>(null)
    const environment =
        environments.find((env) => env.id === chosen) ?? environments[0]
    const environmentId = environment?.id ?? ''
    const environmentName = environment?.name ?? ''

    const query = useServiceVariables(serviceId, environmentId)
    const remove = useDeleteVariable(serviceId)
    const drift = useDrift(
        serviceId,
        environmentId === '' ? undefined : environmentId
    )
    const runtime = drift.data?.runtime
    const affectedKeys = runtimeEnvironmentKeys(runtime?.items ?? [])
    const apply = useApplyEnvironmentChanges(serviceId)

    const [filter, setFilter] = useState('')
    const [sheet, setSheet] = useState<{
        target: ServiceVariable | null
        override?: boolean
    } | null>(null)
    const [pasting, setPasting] = useState(false)
    const [deleting, setDeleting] = useState<ServiceVariable | null>(null)
    const [rotating, setRotating] = useState<ServiceVariable | null>(null)
    const [applying, setApplying] = useState(false)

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

    // The route needs a real environment id. Firing a read with a placeholder
    // name fails the contract's uuid check, so wait for the list instead.
    if (project.isPending) {
        return <SkeletonCard lines={6} />
    }
    if (project.isError) {
        return (
            <ReadError
                what="the service's environments"
                onRetry={() => {
                    void project.refetch()
                }}
            />
        )
    }
    if (environments.length === 0) {
        return (
            <Panel title="Variables" padded>
                <EmptyState
                    title="This service has no environment yet"
                    hint="Variables are stored per environment. Add an environment to this service, then add or import its variables here."
                />
            </Panel>
        )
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
                    {row.secret ? (
                        <Badge className="bg-muted">
                            {`v${String(row.secretVersion)}`}
                        </Badge>
                    ) : null}
                    {row.rotationPending ? (
                        <Badge
                            className="bg-muted"
                            title="The previous generation keeps working until the next successful deploy"
                        >
                            {`Previous v${String(row.previousVersion ?? '?')} valid`}
                        </Badge>
                    ) : null}
                    {row.valueRedacted ? (
                        <Badge className="border-fault/40 text-fault">
                            Looks like a credential
                        </Badge>
                    ) : null}
                    {row.source === 'environment' ? (
                        <Badge>Environment</Badge>
                    ) : null}
                    {row.dynamic ? (
                        <>
                            <Badge>Dynamic</Badge>
                            <ResolutionBadge row={row} />
                        </>
                    ) : null}
                </span>
            ),
        },
        {
            id: 'value',
            header: 'Value',
            cell: (row) => {
                const kind = variableValueKind(row)
                // A legacy non-secret value that matched a provider credential
                // shape is withheld by the read model; offering a reveal or copy
                // here would just render the mask and pretend it was the value.
                if (kind === 'withheld') {
                    const label =
                        row.scanFindings[0]?.label ?? 'a provider credential'
                    return (
                        <span
                            className="text-fault block max-w-[16rem] truncate text-sm sm:max-w-xs"
                            title={`The stored value looks like ${label} and is withheld. Rotate it, then mark the row secret.`}
                        >
                            Withheld — looks like {label}
                        </span>
                    )
                }
                if (kind === 'dynamic') {
                    // Nothing here can be revealed: the resolved value is server-side
                    // material, so the row shows the outcome instead of pretending to
                    // hold a literal. A failure is the actionable case, so it wins the
                    // column and carries the server's reason.
                    const failed = row.resolutionStatus === 'failed'
                    const resolved = row.resolutionStatus === 'resolved'
                    const text = failed
                        ? (row.resolutionError ?? 'Unresolved')
                        : resolved
                          ? (row.maskedResolved ?? 'Resolved')
                          : 'Pending'
                    return (
                        <span
                            className={cn(
                                'block max-w-[16rem] truncate text-sm sm:max-w-xs',
                                resolved && 'font-mono',
                                failed && 'text-fault'
                            )}
                            title={text}
                        >
                            {text}
                        </span>
                    )
                }
                if (kind === 'secret') {
                    // There is no reveal contract: the API returns a secret's
                    // value as empty, so a reveal or copy would fake the answer.
                    const note =
                        'Write-only secret — the value is never returned by the API after saving.'
                    return (
                        <span
                            className="block max-w-[16rem] truncate font-mono text-sm sm:max-w-xs"
                            title={note}
                        >
                            <span aria-hidden>{MASK}</span>
                            <span className="sr-only">{note}</span>
                        </span>
                    )
                }
                return (
                    <span className="flex items-center gap-1">
                        <span
                            className="max-w-[16rem] truncate font-mono text-sm sm:max-w-xs"
                            title={kind === 'literal' ? row.value : undefined}
                        >
                            {kind === 'empty' ? 'Empty' : row.value}
                        </span>
                        {kind === 'literal' ? (
                            <CopyButton
                                value={row.value}
                                label={`value of ${row.key}`}
                            />
                        ) : null}
                    </span>
                )
            },
        },
        {
            id: 'references',
            header: 'References',
            hideBelow: 'lg',
            cell: (row) => {
                // Only a dynamic row reads other variables; a fixed row leaves the
                // column blank rather than claiming zero dependencies.
                if (!row.dynamic) return null
                if (row.references.length === 0) return PLACEHOLDER
                return (
                    <span
                        className="text-sm"
                        title={row.references.map(describeReference).join('\n')}
                    >
                        {row.references.length}{' '}
                        {row.references.length === 1 ? 'ref' : 'refs'}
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
            {drift.data?.denied.includes('runtime') ? (
                <InlineAlert
                    tone="danger"
                    title="You may not read the running release"
                >
                    This caller was refused the running release. Ask an
                    administrator for access.
                </InlineAlert>
            ) : runtime?.needed === null ? (
                <InlineAlert
                    tone="info"
                    title="The running release could not be compared"
                >
                    {runtime.reason ?? 'Runtime drift is unknown — not empty.'}
                </InlineAlert>
            ) : affectedKeys.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title={`${String(affectedKeys.length)} saved ${affectedKeys.length === 1 ? 'variable differs' : 'variables differ'} from the running release`}
                    action={
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                                setApplying(true)
                            }}
                        >
                            Apply changes
                        </Button>
                    }
                >
                    Applying redeploys the release in force in {environmentName}{' '}
                    with the saved values. No build runs, and nothing is rolled
                    out automatically.
                </InlineAlert>
            ) : drift.data ? (
                <InlineAlert
                    tone="info"
                    title="The running release has the saved variables"
                >
                    Changes are saved immediately, but they are only applied
                    when you apply them. Nothing is rolled out automatically.
                </InlineAlert>
            ) : null}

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
                                  ...(row.secret && !row.dynamic
                                      ? [
                                            {
                                                label: 'Rotate secret',
                                                onSelect: () => {
                                                    setRotating(row)
                                                },
                                            },
                                        ]
                                      : []),
                                  {
                                      label: 'Delete variable',
                                      tone: 'danger' as const,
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
            {rotating !== null ? (
                <RotateSecretSheet
                    serviceId={serviceId}
                    environmentId={environmentId}
                    target={rotating}
                    open
                    onOpenChange={(open) => {
                        if (!open) setRotating(null)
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
            <ConfirmDialog
                open={applying}
                onOpenChange={setApplying}
                title={`Apply ${String(affectedKeys.length)} environment ${affectedKeys.length === 1 ? 'change' : 'changes'}?`}
                consequence={`The release in force in ${environmentName} is redeployed with the saved values. No build runs, and the running service restarts.`}
                confirmLabel="Apply changes"
                destructive={false}
                pending={apply.pending}
                onConfirm={async () => {
                    await apply.mutateAsync(environmentId)
                    setApplying(false)
                }}
            />
        </>
    )
}
