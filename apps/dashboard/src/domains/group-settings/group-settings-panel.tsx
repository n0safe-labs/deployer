'use client'

import { useMemo, useState } from 'react'

import {
    Badge,
    Button,
    Field,
    InlineAlert,
    Panel,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { JsonLane } from '@/domains/service-settings/components/json-lane'
import { NumberField } from '@/domains/service-settings/components/number-field'
import type { Control, SettingSpec } from '@/domains/tree/schema/types'
import { useSettingsSchema } from '@/domains/tree/schema/use-settings-schema'

import {
    useGroupSettingExplanation,
    useGroupSettingViolations,
    useGroupSettings,
    usePatchGroupSettings,
} from './hooks'
import { groupSettingsCopy } from './copy'
import {
    allowsAtLevel,
    allowTextFor,
    explainStepLine,
    panelViolations,
} from './model'

function showValue(value: unknown): string {
    if (value === null || value === undefined) return '—'
    if (typeof value === 'string') return value
    return JSON.stringify(value)
}

function controlValue(control: Control, raw: string): unknown {
    if (control.type === 'number' || control.type === 'duration') {
        const parsed = Number(raw)
        return Number.isFinite(parsed) ? parsed : raw
    }
    if (control.type === 'map' || control.type === 'multiselect') {
        try {
            return JSON.parse(raw) as unknown
        } catch {
            return raw
        }
    }
    return raw
}

function SpecControl({
    spec,
    value,
    onChange,
}: {
    spec: SettingSpec
    value: unknown
    onChange: (next: unknown) => void
}) {
    const control = spec.control
    if (control.type === 'toggle') {
        return (
            <Switch
                checked={value === true}
                onCheckedChange={(next) => {
                    onChange(next)
                }}
                label={spec.label}
            />
        )
    }
    if (control.type === 'select' && control.source.kind === 'static') {
        return (
            <Select
                value={typeof value === 'string' ? value : undefined}
                onValueChange={(next) => {
                    onChange(next)
                }}
                options={control.source.options.map((option) => ({
                    value: option.value,
                    label: option.label,
                }))}
            />
        )
    }
    if (control.type === 'number') {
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
    }
    if (control.type === 'duration') {
        return (
            <NumberField
                value={value}
                onChange={onChange}
                min={control.min}
                max={control.max}
                unit={control.units.join('/')}
                ariaLabel={spec.label}
            />
        )
    }
    if (control.type === 'text') {
        return (
            <TextInput
                value={showValue(value) === '—' ? '' : showValue(value)}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
                placeholder={control.placeholder ?? spec.hint}
            />
        )
    }
    // map / multiselect without a plain editor: JSON, parsed on save.
    return (
        <TextInput
            value={value === undefined ? '' : showValue(value)}
            onChange={(event) => {
                onChange(controlValue(control, event.target.value))
            }}
            mono
            placeholder='{"key":"value"}'
        />
    )
}

/**
 * Group settings from the server (`20e`): the lineage ladder, the effective value with its
 * source, and an editor that writes `{ set, unset, enforced }` with the read's etag.
 */
export function GroupSettingsPanel({
    groupId,
    readOnly,
}: {
    groupId: string
    readOnly: boolean
}) {
    const [environment, setEnvironment] = useState<string>('all')
    const envKind = environment === 'all' ? null : environment
    const query = useGroupSettings(groupId, envKind)
    const { schema } = useSettingsSchema()
    const patch = usePatchGroupSettings(groupId, envKind)
    const [draft, setDraft] = useState<Record<string, unknown>>({})
    const [enforced, setEnforced] = useState(false)
    const [jsonLane, setJsonLane] = useState(false)
    const [jsonSeed, setJsonSeed] = useState<Record<string, unknown>>({})
    const [explainKey, setExplainKey] = useState<string | null>(null)
    const explanation = useGroupSettingExplanation(groupId, explainKey, envKind)
    const violationsQuery = useGroupSettingViolations(groupId, envKind)

    const view = query.data
    const effective = useMemo(
        () => new Map((view?.values ?? []).map((entry) => [entry.key, entry])),
        [view]
    )
    const specs = useMemo(
        () =>
            schema.specs.filter(
                (spec) =>
                    spec.appliesTo === undefined ||
                    spec.appliesTo.includes('group')
            ),
        [schema]
    )

    if (query.isPending) return <Panel>Reading the group settings…</Panel>
    if (query.isError || view === undefined) {
        return (
            <InlineAlert
                tone="danger"
                title="The group settings could not be read"
            >
                {query.error instanceof Error
                    ? query.error.message
                    : 'Reload the page.'}
            </InlineAlert>
        )
    }

    const save = (unset: string[] = []) => {
        // In the JSON lane `null` means unset, the same convention the service tab uses.
        const nulls = Object.entries(draft)
            .filter(([, value]) => value === null)
            .map(([key]) => key)
        const set = Object.fromEntries(
            Object.entries(draft).filter(([, value]) => value !== null)
        )
        void patch
            .mutateAsync({
                set,
                unset: [...new Set([...unset, ...nulls])],
                enforced,
                expectedEtag: view.etag,
                envKind,
            })
            .then(() => {
                setDraft({})
                setEnforced(false)
            })
            .catch(() => {
                // The toast names the refusal; the draft stays.
            })
    }

    const dirty = Object.keys(draft).length > 0
    const explanationData = explanation.data
    const violationItems = panelViolations(view, violationsQuery.data?.items)
    const explanationViolations = explanation.data?.violations ?? []
    const explanationAllow = explanation.data?.allow ?? null
    const explainedSource =
        explanationData === undefined || explanationData.sourceGroupId === null
            ? 'not set'
            : (view.levels.find(
                  (level) => level.groupId === explanationData.sourceGroupId
              )?.name ?? explanationData.sourceGroupId)

    return (
        <div className="max-w-3xl space-y-6">
            <Panel
                title="Where each value comes from"
                description="The nearest group wins; a locked value cannot be changed below the group that set it."
                padded
            >
                {view.values.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No group sets a value yet.
                    </p>
                ) : (
                    <ul className="divide-border divide-y">
                        {view.values.map((entry) => (
                            <li
                                key={entry.key}
                                className="flex flex-wrap items-center gap-2 py-2"
                            >
                                <Popover
                                    open={explainKey === entry.key}
                                    onOpenChange={(open) => {
                                        setExplainKey(open ? entry.key : null)
                                    }}
                                >
                                    <PopoverTrigger asChild>
                                        <button
                                            type="button"
                                            className="min-w-48 text-left font-mono text-xs hover:underline"
                                        >
                                            {entry.key}
                                        </button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                        align="start"
                                        aria-label={`Where ${entry.key} comes from`}
                                        className="w-[min(26rem,calc(100vw-1rem))] space-y-3"
                                    >
                                        <p className="text-sm font-medium">
                                            Where {entry.key} comes from
                                        </p>
                                        {explanation.isPending ? (
                                            <p className="text-muted-foreground text-sm">
                                                Reading the ladder…
                                            </p>
                                        ) : explanation.isError ? (
                                            <p
                                                role="alert"
                                                className="text-fault text-sm"
                                            >
                                                The explanation could not be
                                                read. Try again.
                                            </p>
                                        ) : (
                                            <>
                                                <p className="text-muted-foreground text-xs">
                                                    Source: {explainedSource}
                                                </p>
                                                <ol className="space-y-1.5 text-sm">
                                                    {(
                                                        explanation.data
                                                            ?.steps ?? []
                                                    ).map((step, index) => (
                                                        <li
                                                            key={`${step.groupId}-${String(step.action)}-${String(index)}`}
                                                        >
                                                            <span className="text-xs">
                                                                {explainStepLine(
                                                                    step
                                                                )}
                                                            </span>
                                                        </li>
                                                    ))}
                                                </ol>
                                                {explanationAllow ===
                                                null ? null : (
                                                    <p className="text-muted-foreground text-xs">
                                                        {groupSettingsCopy.explainEffectiveAllow(
                                                            allowTextFor(
                                                                explanationAllow
                                                            )
                                                        )}
                                                    </p>
                                                )}
                                                {explanationViolations.length ===
                                                0 ? null : (
                                                    <div className="space-y-1">
                                                        <p className="text-fault text-xs">
                                                            {groupSettingsCopy.explainKeyViolations(
                                                                explanationViolations.length
                                                            )}
                                                        </p>
                                                        <ul className="space-y-1">
                                                            {explanationViolations.map(
                                                                (
                                                                    violation,
                                                                    index
                                                                ) => (
                                                                    <li
                                                                        key={`${violation.code}-${String(index)}`}
                                                                        className="text-fault text-xs"
                                                                    >
                                                                        {
                                                                            violation.message
                                                                        }
                                                                    </li>
                                                                )
                                                            )}
                                                        </ul>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </PopoverContent>
                                </Popover>
                                <span className="truncate text-sm">
                                    {showValue(entry.value)}
                                </span>
                                <Badge>{entry.sourceGroupName}</Badge>
                                {entry.enforced ? (
                                    <Badge>locked below</Badge>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel
                title={groupSettingsCopy.violationsTitle}
                description={groupSettingsCopy.violationsDescription}
                padded
            >
                {violationsQuery.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        {groupSettingsCopy.violationsLoading}
                    </p>
                ) : violationsQuery.isError ? (
                    <InlineAlert
                        tone="danger"
                        title={groupSettingsCopy.violationsError}
                    >
                        {violationsQuery.error instanceof Error
                            ? violationsQuery.error.message
                            : groupSettingsCopy.violationsError}
                    </InlineAlert>
                ) : violationItems.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {groupSettingsCopy.violationsEmpty}
                    </p>
                ) : (
                    <div className="space-y-3">
                        <ul className="divide-border divide-y">
                            {violationItems.map((violation, index) => (
                                <li
                                    key={`${violation.code}-${violation.groupId}-${violation.key}-${String(index)}`}
                                    className="space-y-1 py-2 text-sm"
                                >
                                    <p className="font-mono text-xs">
                                        {groupSettingsCopy.violationLine(
                                            violation.code,
                                            violation.key
                                        )}
                                    </p>
                                    <p>{violation.message}</p>
                                    {violation.policyGroupName ===
                                    null ? null : (
                                        <p className="text-muted-foreground text-xs">
                                            {groupSettingsCopy.violationPolicy(
                                                violation.policyGroupName
                                            )}
                                        </p>
                                    )}
                                </li>
                            ))}
                        </ul>
                        <p className="text-fault text-xs">
                            {groupSettingsCopy.violationsNoDeploy}
                        </p>
                    </div>
                )}
            </Panel>

            <Panel
                title="Levels"
                description="The group and every ancestor, root first."
                padded
            >
                <ul className="space-y-2 text-sm">
                    {view.levels.map((level) => (
                        <li
                            key={level.groupId}
                            className="flex flex-wrap items-center gap-2"
                        >
                            <Badge>
                                {level.depth === 0 ? 'project' : 'group'}
                            </Badge>
                            <span className="font-medium">{level.name}</span>
                            <span className="text-muted-foreground">
                                {level.rows.length} value
                                {level.rows.length === 1 ? '' : 's'}
                            </span>
                            {allowsAtLevel(view, level.groupId).map((allow) => (
                                <Badge key={allow.id}>
                                    {groupSettingsCopy.allowBadge(
                                        allow.key,
                                        allowTextFor(allow.allow)
                                    )}
                                </Badge>
                            ))}
                        </li>
                    ))}
                </ul>
            </Panel>

            <Panel
                title="Set a value here"
                description="Only the fields you edit are sent; a group above that locks a key wins."
                padded
            >
                <div className="space-y-4">
                    <Field
                        label="Environment"
                        hint="A value set for one environment applies there; values with no environment apply everywhere."
                    >
                        <Select
                            value={environment}
                            onValueChange={(next) => {
                                setEnvironment(next)
                                setDraft({})
                                setEnforced(false)
                            }}
                            options={[
                                { value: 'all', label: 'Every environment' },
                                { value: 'production', label: 'Production' },
                                { value: 'staging', label: 'Staging' },
                                { value: 'development', label: 'Development' },
                            ]}
                        />
                    </Field>
                    <div className="flex justify-end">
                        <Button
                            variant="quiet"
                            onClick={() => {
                                if (jsonLane) {
                                    setJsonLane(false)
                                    return
                                }
                                const seed: Record<string, unknown> = {}
                                for (const entry of view.values) {
                                    seed[entry.key] = entry.value
                                }
                                for (const [key, value] of Object.entries(
                                    draft
                                )) {
                                    if (value !== null) seed[key] = value
                                }
                                setJsonSeed(seed)
                                setJsonLane(true)
                            }}
                        >
                            {jsonLane ? 'Back to form' : 'Edit as JSON'}
                        </Button>
                    </div>

                    <Field
                        label="Enforce below this group"
                        hint="A locked value cannot be changed by a sub-group or a service."
                        group
                    >
                        <Switch
                            checked={enforced}
                            onCheckedChange={setEnforced}
                            label="Enforce below"
                        />
                    </Field>

                    {jsonLane ? (
                        <JsonLane
                            key={JSON.stringify(jsonSeed)}
                            seed={jsonSeed}
                            onChange={(values) => {
                                if (values === null) return
                                setDraft(values)
                            }}
                        />
                    ) : null}

                    {jsonLane
                        ? null
                        : specs.map((spec) => {
                              const current = effective.get(spec.key)
                              const value = Object.hasOwn(draft, spec.key)
                                  ? draft[spec.key]
                                  : current?.value
                              const lockedByAncestor =
                                  current?.enforced === true &&
                                  current.sourceGroupId !== groupId
                              return (
                                  <Field
                                      key={spec.key}
                                      label={spec.label}
                                      hint={
                                          lockedByAncestor
                                              ? `Locked by ${current.sourceGroupName}`
                                              : spec.hint
                                      }
                                      error={
                                          lockedByAncestor
                                              ? 'This value is enforced above; it can be read here but not changed.'
                                              : undefined
                                      }
                                      group={spec.control.type === 'toggle'}
                                  >
                                      <div className="flex flex-wrap items-center gap-2">
                                          <div className="min-w-56 flex-1">
                                              <SpecControl
                                                  spec={spec}
                                                  value={value}
                                                  onChange={(next) => {
                                                      setDraft((entries) => ({
                                                          ...entries,
                                                          [spec.key]: next,
                                                      }))
                                                  }}
                                              />
                                          </div>
                                          {current === undefined ? null : (
                                              <Button
                                                  size="sm"
                                                  variant="secondary"
                                                  disabled={
                                                      readOnly || patch.pending
                                                  }
                                                  onClick={() => {
                                                      save([spec.key])
                                                  }}
                                              >
                                                  Reset here
                                              </Button>
                                          )}
                                      </div>
                                  </Field>
                              )
                          })}

                    <div className="flex justify-end gap-2">
                        <Button
                            variant="secondary"
                            disabled={!dirty}
                            onClick={() => {
                                setDraft({})
                                setEnforced(false)
                            }}
                        >
                            Reset
                        </Button>
                        <Button
                            variant="primary"
                            disabled={readOnly || !dirty}
                            loading={patch.pending}
                            onClick={() => {
                                save()
                            }}
                        >
                            Save settings
                        </Button>
                    </div>
                </div>
            </Panel>
        </div>
    )
}
