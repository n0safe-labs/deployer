'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import type { ServiceSettingsImpactView } from '@deployer/bff-contracts'
import { isSettable } from '@deployer/capabilities'
import type { SettingSpec } from '@deployer/capabilities'
import {
    Badge,
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    Panel,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { textValue } from '@/lib/format/text-humanize/text'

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
    needsSaveConfirmation,
    previewBlocksSave,
    sameSettingsPatch,
    type FormRow,
    type SettingsDraft,
    type SettingsIssue,
    type SettingsPatch,
} from '../model'

import { JsonLane } from './json-lane'
import { NumberField } from './number-field'
import { SettingOriginsPopover } from './setting-origins-popover'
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
    const [pendingConfirm, setPendingConfirm] = useState<{
        readonly patch: SettingsPatch
        readonly report: ServiceSettingsImpactView
    } | null>(null)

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
    // The patch the form currently shows. A save captures the patch it previewed; an edit made
    // while that request is in flight moves this ref, so the older patch is refused instead of
    // writing a diff the operator has already changed. The sync runs after commit, so a handler
    // always reads the patch of the latest rendered draft (refs are not touched during render).
    const latestPatch = useRef(patch)
    useEffect(() => {
        latestPatch.current = patch
    }, [patch])
    const save = usePatchServiceSettings(serviceId, environmentKind, view?.etag)
    const preview = usePreviewSettings(serviceId, environmentKind)
    // The preview report only describes the write it was asked about. A draft edit since then
    // leaves `preview.data` in place, so compare its variables with the current patch; a report
    // that does not match is shown as stale and never gates a save.
    const currentImpact =
        preview.data !== undefined &&
        sameSettingsPatch(preview.variables, patch)
            ? preview.data
            : undefined
    const shownImpact = currentImpact ?? preview.data
    const staleImpact =
        preview.data !== undefined && currentImpact === undefined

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

    /** Write exactly what the operator confirmed. Throws on refusal so an open dialog stays open. */
    const commitSave = async (next: SettingsPatch) => {
        await save.mutateAsync(next)
        setPendingConfirm(null)
        // An edit made while the save was in flight stays; only a draft that still matches the
        // patch that was written is cleared.
        if (!sameSettingsPatch(next, latestPatch.current)) return
        setDraft({})
        preview.reset()
    }

    /**
     * Preview first, then decide: a blocked report never writes; a report with confirmations asks
     * in a dialog; anything else saves. An existing report is reused only when it matches the
     * current patch (see `currentImpact`), so a stale preview can never approve a newer edit.
     */
    const saveWithImpact = async () => {
        if (isCleanPatch(patch) || save.isPending || preview.isPending) return
        const capturedPatch = patch
        let report: ServiceSettingsImpactView | undefined = currentImpact
        if (report === undefined) {
            try {
                report = await preview.mutateAsync(capturedPatch)
            } catch {
                // `preview.isError` renders the failure inline; nothing is written.
                return
            }
            // The form stayed editable during the preview. Saving the captured patch now would
            // overwrite the newer edit, so leave the draft (and its stale preview) untouched.
            if (!sameSettingsPatch(capturedPatch, latestPatch.current)) return
        }
        if (previewBlocksSave(report)) return
        if (needsSaveConfirmation(report)) {
            setPendingConfirm({ patch: capturedPatch, report })
            return
        }
        try {
            await commitSave(capturedPatch)
        } catch {
            // The toast names the refusal; the draft stays.
        }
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
                            preview.reset()
                            setPendingConfirm(null)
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
                        disabled={
                            isCleanPatch(patch) ||
                            preview.isPending ||
                            save.isPending
                        }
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
                            preview.reset()
                        }}
                    >
                        Reset
                    </Button>
                    <Button
                        variant="primary"
                        loading={save.pending || preview.isPending}
                        disabled={
                            isCleanPatch(patch) ||
                            save.pending ||
                            preview.isPending
                        }
                        onClick={() => {
                            void saveWithImpact()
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

            {preview.isError ? (
                <InlineAlert
                    tone="danger"
                    title="The impact could not be previewed"
                >
                    {preview.error instanceof Error
                        ? preview.error.message
                        : 'Nothing was saved. Try again.'}
                </InlineAlert>
            ) : null}

            {shownImpact === undefined ? null : (
                <Panel title="What this change does" padded>
                    <div className="space-y-3">
                        {staleImpact ? (
                            <InlineAlert
                                tone="warn"
                                title="This preview is out of date"
                            >
                                The impact below is for an earlier edit. Preview
                                again.
                            </InlineAlert>
                        ) : null}
                        <ul className="space-y-2">
                            {shownImpact.items.map((item, index) => (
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
                        {shownImpact.confirmations.length > 0 ? (
                            <InlineAlert
                                tone="warn"
                                title="This save needs confirmation"
                            >
                                <ul className="list-disc space-y-1 pl-4">
                                    {shownImpact.confirmations.map(
                                        (line, index) => (
                                            <li
                                                key={`${line}-${String(index)}`}
                                            >
                                                {line}
                                            </li>
                                        )
                                    )}
                                </ul>
                            </InlineAlert>
                        ) : null}
                        {shownImpact.notices.length > 0 ? (
                            <InlineAlert tone="info" title="Notes">
                                <ul className="list-disc space-y-1 pl-4">
                                    {shownImpact.notices.map((line, index) => (
                                        <li key={`${line}-${String(index)}`}>
                                            {line}
                                        </li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}
                        {shownImpact.truncated ? (
                            <InlineAlert
                                tone="warn"
                                title="This preview is incomplete"
                            >
                                Some effects may be missing. Preview again after
                                saving to see the rest.
                            </InlineAlert>
                        ) : null}
                        {shownImpact.blocked.length > 0 ? (
                            <InlineAlert
                                tone="danger"
                                title="This cannot be saved"
                            >
                                {shownImpact.blocked
                                    .map((item) => item.message)
                                    .join(' ')}
                            </InlineAlert>
                        ) : null}
                    </div>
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
                                                  <SettingOriginsPopover
                                                      serviceId={serviceId}
                                                      settingKey={row.key}
                                                      environmentKind={
                                                          environmentKind
                                                      }
                                                      secret={row.secret}
                                                      label={
                                                          row.sourceLabel ??
                                                          row.source
                                                      }
                                                  />
                                              ) : null}
                                          </div>
                                      </Field>
                                  )
                              })}
                          </div>
                      </Panel>
                  ))}

            <ConfirmDialog
                open={pendingConfirm !== null}
                onOpenChange={(open) => {
                    if (!open) setPendingConfirm(null)
                }}
                title="Save these settings?"
                consequence="The impact preview lists effects that need your confirmation."
                confirmLabel="Save settings"
                destructive={
                    pendingConfirm?.report.items.some(
                        (item) => item.destructive === true
                    ) ?? false
                }
                pending={save.pending}
                onConfirm={async () => {
                    if (pendingConfirm === null) return
                    // The form stayed editable while the dialog was open. Confirm only the
                    // patch the dialog was opened for; an edit since then discards the dialog.
                    if (
                        !sameSettingsPatch(
                            pendingConfirm.patch,
                            latestPatch.current
                        )
                    ) {
                        setPendingConfirm(null)
                        return
                    }
                    await commitSave(pendingConfirm.patch)
                }}
            >
                <ul className="list-disc space-y-1 pl-4">
                    {pendingConfirm?.report.confirmations.map((line, index) => (
                        <li key={`${line}-${String(index)}`}>{line}</li>
                    ))}
                    {pendingConfirm?.report.items
                        .filter((item) => item.confirmation === true)
                        .map((item, index) => (
                            <li key={`${item.path}-${String(index)}`}>
                                {item.artifact}: {item.explanation}
                            </li>
                        ))}
                </ul>
            </ConfirmDialog>
        </div>
    )
}
