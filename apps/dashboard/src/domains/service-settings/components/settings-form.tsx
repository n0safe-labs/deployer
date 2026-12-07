'use client'

import { useMemo, useState } from 'react'

import { isSettable } from '@deployer/capabilities'
import type { SettingSpec } from '@deployer/capabilities'
import {
    Badge,
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { textValue } from '@/lib/text'

import {
    usePatchServiceSettings,
    usePreviewSettings,
    useServiceSettings,
} from '../hooks'
import {
    buildSettingsPatch,
    formRows,
    isCleanPatch,
    issuesByKey,
    type FormRow,
    type SettingsDraft,
    type SettingsIssue,
} from '../model'

import { JsonLane } from './json-lane'
import { NumberField } from './number-field'
import {
    ListEditor,
    MapEditor,
    MultiSelectEditor,
    RowsEditor,
} from './structured-editors'

/** The environment kinds the read model accepts (`20b-settings-ux.md` §1). */
const ENVIRONMENTS = [
    { value: 'service', label: 'This service (all environments)' },
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'development', label: 'Development' },
] as const

const SECTION_LABEL: Record<string, string> = {
    source: 'Source',
    build: 'Build',
    runtime: 'Runtime',
    networking: 'Networking',
    deploy: 'Deploy',
    preview: 'Previews',
    observability: 'Observability',
}

function valueOf(row: FormRow, draft: SettingsDraft): unknown {
    if (Object.hasOwn(draft, row.key)) return draft[row.key]
    return row.value
}

function isDisabled(row: FormRow): boolean {
    return row.locked || row.disabledReason !== undefined
}

function Control({
    row,
    value,
    onChange,
}: {
    row: FormRow
    value: unknown
    onChange: (next: unknown) => void
}) {
    const spec: SettingSpec = row.spec
    const disabled = isDisabled(row)
    const control = spec.control

    if (disabled) {
        return (
            <div className="bg-muted/40 flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                <span className="font-mono text-sm">
                    {row.set
                        ? value === undefined || value === null
                            ? '—'
                            : textValue(value)
                        : 'Not set'}
                </span>
                <Badge>
                    {row.locked
                        ? `Locked by ${row.lockedBy ?? 'a group above'}`
                        : (row.disabledReason ?? 'Not available here')}
                </Badge>
            </div>
        )
    }

    switch (control.kind) {
        case 'boolean':
            return (
                <Switch
                    checked={value === true}
                    onCheckedChange={(next) => {
                        onChange(next)
                    }}
                    label={spec.label}
                />
            )
        case 'select':
            return (
                <Select
                    value={typeof value === 'string' ? value : undefined}
                    onValueChange={(next) => {
                        onChange(next)
                    }}
                    options={control.options.map((option) => ({
                        value: option.value,
                        label: option.label ?? option.value,
                        ...(option.disabled === true ? { disabled: true } : {}),
                    }))}
                />
            )
        case 'number':
            return (
                <NumberField
                    value={value}
                    onChange={onChange}
                    min={control.min}
                    max={control.max}
                    step={control.step}
                    unit={control.unit}
                    ariaLabel={spec.label}
                />
            )
        case 'quantity':
            return (
                <NumberField
                    value={value}
                    onChange={onChange}
                    unit={control.unit}
                    ariaLabel={spec.label}
                />
            )
        case 'rows':
            return (
                <RowsEditor
                    control={control}
                    value={value}
                    onChange={(next) => {
                        onChange(next)
                    }}
                />
            )
        case 'map':
            return (
                <MapEditor
                    value={value}
                    onChange={(next) => {
                        onChange(next)
                    }}
                />
            )
        case 'list':
            return (
                <ListEditor
                    control={control}
                    value={value}
                    onChange={(next) => {
                        onChange(next)
                    }}
                />
            )
        case 'multiselect':
            return (
                <MultiSelectEditor
                    control={control}
                    value={value}
                    onChange={(next) => {
                        onChange(next)
                    }}
                />
            )
        case 'union':
            return (
                <InlineAlert
                    tone="info"
                    title="Variant editor not in this slice"
                >
                    This value is shown read-only until its variant editor
                    lands.
                </InlineAlert>
            )
        case 'secret':
            return (
                <TextInput
                    value={typeof value === 'string' ? value : ''}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    placeholder="Set a new value"
                    mono
                />
            )
        case 'text':
        default:
            return (
                <TextInput
                    value={textValue(value)}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    {...(control.mono === true ? { mono: true } : {})}
                    {...(control.placeholder === undefined
                        ? {}
                        : { placeholder: control.placeholder })}
                />
            )
    }
}

/**
 * The registry-driven form (`20b-settings-ux.md`).
 *
 * Hidden rows are not rendered; locked/refused rows stay visible with the reason. Only edited
 * paths are sent, and the etag the operator read travels with the write.
 */
export function ServiceSettingsForm({ serviceId }: { serviceId: string }) {
    const [environment, setEnvironment] = useState<string>('service')
    const environmentKind = environment === 'service' ? null : environment
    const query = useServiceSettings(serviceId, environmentKind)
    const [draft, setDraft] = useState<SettingsDraft>({})
    const [jsonLane, setJsonLane] = useState(false)
    const [jsonSeed, setJsonSeed] = useState<Record<string, unknown>>({})

    const view = query.data
    const rows = useMemo(
        () => (view === undefined ? [] : formRows(view)),
        [view]
    )
    const issues = useMemo<ReadonlyMap<string, SettingsIssue[]>>(
        () => (view === undefined ? new Map() : issuesByKey(view)),
        [view]
    )
    const patch = useMemo(
        () =>
            view === undefined
                ? { set: {}, unset: [] }
                : buildSettingsPatch(view, draft),
        [view, draft]
    )
    const save = usePatchServiceSettings(serviceId, environmentKind, view?.etag)
    const preview = usePreviewSettings(serviceId, environmentKind)
    const impact = preview.data

    if (query.isPending) {
        return <Panel>Reading the settings…</Panel>
    }
    if (query.isError || view === undefined) {
        return (
            <InlineAlert tone="danger" title="The settings could not be read">
                {query.error instanceof Error
                    ? query.error.message
                    : 'Reload the page.'}
            </InlineAlert>
        )
    }

    const sections = new Map<string, FormRow[]>()
    for (const row of rows) {
        if (!row.visible) continue
        const list = sections.get(row.spec.section) ?? []
        list.push(row)
        sections.set(row.spec.section, list)
    }

    const setValue = (key: string, next: unknown) => {
        setDraft((current) => ({ ...current, [key]: next }))
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <Field
                    label="Scope"
                    hint="Changes here apply to this service only."
                >
                    <Select
                        value={environment}
                        onValueChange={(next) => {
                            setEnvironment(next)
                            setDraft({})
                        }}
                        options={[...ENVIRONMENTS]}
                    />
                </Field>
                <div className="flex items-center gap-2">
                    <Button
                        variant="quiet"
                        onClick={() => {
                            if (jsonLane) {
                                setJsonLane(false)
                                return
                            }
                            const seed: Record<string, unknown> = {}
                            for (const row of rows) {
                                if (!row.visible || isDisabled(row)) continue
                                const current = valueOf(row, draft)
                                if (current !== undefined && current !== null) {
                                    seed[row.key] = current
                                }
                            }
                            setJsonSeed(seed)
                            setJsonLane(true)
                        }}
                    >
                        {jsonLane ? 'Back to form' : 'Edit as JSON'}
                    </Button>
                    <Button
                        variant="secondary"
                        disabled={isCleanPatch(patch) || preview.isPending}
                        onClick={() => {
                            preview.mutate(patch)
                        }}
                    >
                        Preview impact
                    </Button>
                    <Button
                        variant="secondary"
                        disabled={isCleanPatch(patch)}
                        onClick={() => {
                            setDraft({})
                        }}
                    >
                        Reset
                    </Button>
                    <Button
                        variant="primary"
                        loading={save.pending}
                        disabled={isCleanPatch(patch)}
                        onClick={() => {
                            void save
                                .mutateAsync(patch)
                                .then(() => {
                                    setDraft({})
                                })
                                .catch(() => {
                                    // The toast names the refusal; the draft stays.
                                })
                        }}
                    >
                        Save{' '}
                        {Object.keys(patch.set).length + patch.unset.length > 0
                            ? `(${String(Object.keys(patch.set).length + patch.unset.length)})`
                            : ''}
                    </Button>
                </div>
            </div>

            {jsonLane ? (
                <div className="border-border rounded-lg border p-4">
                    <JsonLane
                        key={JSON.stringify(jsonSeed)}
                        seed={jsonSeed}
                        onChange={(values) => {
                            if (values === null) return
                            setDraft(values)
                        }}
                    />
                </div>
            ) : null}

            {impact === undefined ? null : (
                <Panel title="What this change does" padded>
                    <ul className="space-y-2">
                        {impact.items.map((item, index) => (
                            <li
                                key={`${item.artifact}-${String(index)}`}
                                className="flex flex-wrap items-center gap-2 text-sm"
                            >
                                <Badge>{item.severity}</Badge>
                                <span className="font-mono text-xs">
                                    {item.artifact}
                                </span>
                                <span className="text-muted-foreground">
                                    {item.explanation}
                                </span>
                            </li>
                        ))}
                    </ul>
                    {impact.blocked.length > 0 ? (
                        <InlineAlert tone="danger" title="This cannot be saved">
                            {impact.blocked
                                .map((item) => item.message)
                                .join(' ')}
                        </InlineAlert>
                    ) : null}
                </Panel>
            )}

            {view.issues.length > 0 ? (
                <InlineAlert tone="warn" title="Some inherited values conflict">
                    {view.issues.map((issue) => issue.message).join(' ')}
                </InlineAlert>
            ) : null}

            {jsonLane
                ? null
                : [...sections.entries()].map(([section, sectionRows]) => (
                      <Panel
                          key={section}
                          title={SECTION_LABEL[section] ?? section}
                          padded
                      >
                          <div className="space-y-4">
                              {sectionRows.map((row) => {
                                  const rowIssues = issues.get(row.key) ?? []
                                  return (
                                      <Field
                                          key={row.key}
                                          label={row.spec.label}
                                          hint={row.spec.hint}
                                          error={rowIssues[0]?.message}
                                          group={
                                              row.spec.control.kind ===
                                              'boolean'
                                          }
                                      >
                                          <div className="flex flex-col gap-2">
                                              {isSettable(row.spec) ? null : (
                                                  <span className="text-muted-foreground text-xs">
                                                      Not configurable yet:{' '}
                                                      {row.spec.binding
                                                          .reason ??
                                                          'nothing reads it'}
                                                  </span>
                                              )}
                                              {isSettable(row.spec) ? (
                                                  <Control
                                                      row={row}
                                                      value={valueOf(
                                                          row,
                                                          draft
                                                      )}
                                                      onChange={(next) => {
                                                          setValue(
                                                              row.key,
                                                              next
                                                          )
                                                      }}
                                                  />
                                              ) : null}
                                              {row.set &&
                                              row.source !== null ? (
                                                  <span className="text-muted-foreground text-xs">
                                                      From{' '}
                                                      {row.sourceLabel ??
                                                          row.source}
                                                  </span>
                                              ) : null}
                                          </div>
                                      </Field>
                                  )
                              })}
                          </div>
                      </Panel>
                  ))}
        </div>
    )
}
