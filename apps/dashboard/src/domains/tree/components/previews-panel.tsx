'use client'

import { ArrowUpLeft, Check, FlaskConical, Lock, LockOpen, Power } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { AppLink } from '@/lib/app-link'
import { DEFAULT_URL_PATTERN, renderUrlPattern, TTL_OPTIONS, ttlLabel, validateUrlPattern } from '@/domains/previews/model'
import { usePreviews } from '@/domains/previews/hooks'
import { PreviewsTable } from '@/domains/previews/components/previews-table'

import { Button, cn, IconButton, InlineAlert, Panel, ReadError, Select, Switch, TextInput } from '@deployer/ui/dashboard'

import { keyDef } from '../catalog'
import { visibleEnvironments } from '../environments'
import { baselineChoices, canStartPreview, previewInstanceId, previewProblems, previewSafeMode, resolveBaseline, resolvePreviewDefaults, type PreviewKey, type PreviewProblem, type PreviewResolution, type PreviewTtl } from '../previews'
import { groupById, pathOfNode, serviceById, servicesBelow } from '../path'
import { resolveSetting, validateWrite } from '../settings'
import { removeSetting, setSetting } from '../state'
import type { SettingValue, TreeState } from '../types'

import { TierMark } from './environments/kind'
import { ProvenanceChip } from './provenance-chip'

type Apply = (change: (current: TreeState) => TreeState, label?: string) => void

const KEY_OF: Record<PreviewKey, string> = {
    enabled: 'previews.enabled',
    baselineKind: 'previews.baseline',
    ttl: 'previews.ttl',
    urlPattern: 'previews.urlPattern',
    maxConcurrent: 'previews.maxConcurrent',
    protection: 'previews.protection',
    approval: 'previews.approval',
    access: 'previews.dependencies',
    secrets: 'previews.secrets',
}

const PROTECTION_OPTIONS = [
    { value: 'none', label: 'No extra check' },
    { value: 'sign-in', label: 'People who sign in' },
    { value: 'token', label: 'People with a link token' },
]
const ACCESS_OPTIONS = [
    { value: 'read-only', label: 'Read only', description: 'It can look at shared databases and queues, never change them.' },
    { value: 'namespaced', label: 'Its own slice', description: 'It writes, but into a separate namespace of its own.' },
    { value: 'read-write', label: 'Read and write', description: 'It changes the borrowed environment\'s data.' },
]
const SECRETS_OPTIONS = [
    { value: 'preview-scoped', label: 'Preview-only secrets' },
    { value: 'inherit-baseline', label: 'The borrowed environment\'s secrets' },
    { value: 'none', label: 'No secrets' },
]

function ttlPhrase(ttl: PreviewTtl): string {
    return ttl === 'merged' ? 'when its change is merged or closed' : `${ttlLabel(ttl)} after its last update`
}

// ── writing a setting ────────────────────────────────────────────────────────

/** The same write-on-change pattern as the settings editor: validate, write, flash "Saved". */
function useWriter(state: TreeState, apply: Apply, nodeId: string, key: string) {
    const own = state.settings.find((entry) => entry.nodeId === nodeId && entry.key === key && entry.envKind === null)
    const [error, setError] = useState<string | null>(null)
    const [saved, setSaved] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    function write(value: SettingValue, enforced = own?.enforced ?? false): boolean {
        const problem = validateWrite(state, nodeId, key, value, null)
        if (problem !== null) {
            setError(problem)
            return false
        }
        setError(null)
        apply((current) => setSetting(current, nodeId, key, value, { enforced, envKind: null }), `Changed ${keyDef(key)?.label ?? 'a preview setting'}`)
        setSaved(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
            setSaved(false)
        }, 1600)
        return true
    }

    function reset() {
        setError(null)
        apply((current) => removeSetting(current, nodeId, key, null), `Reset ${keyDef(key)?.label ?? 'a preview setting'}`)
    }

    return { own, error, setError, saved, write, reset }
}

function Source({ state, nodeId, field, settingKey }: { state: TreeState; nodeId: string; field: { source: PreviewResolution[PreviewKey]['source'] }; settingKey: string }) {
    if (field.source === null) {
        return (
            <span className="border-border text-muted-foreground inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs">
                <ArrowUpLeft aria-hidden className="size-3.5" />
                Platform default
            </span>
        )
    }
    return <ProvenanceChip state={state} nodeId={nodeId} resolved={resolveSetting(state, nodeId, settingKey)} />
}

function Footer({ writer, readOnly }: { writer: ReturnType<typeof useWriter>; readOnly: boolean }) {
    return (
        <div className="flex min-h-6 items-center gap-3">
            <span aria-live="polite" className={cn('text-live inline-flex items-center gap-1 text-xs font-medium transition-opacity duration-300 motion-reduce:transition-none', writer.saved ? 'opacity-100' : 'opacity-0')}>
                {writer.saved ? (
                    <>
                        <Check aria-hidden className="size-3.5" />
                        Saved
                    </>
                ) : null}
            </span>
            {writer.own !== undefined && !readOnly ? (
                <button type="button" className="text-muted-foreground hover:text-foreground rounded-sm text-xs underline underline-offset-2" onClick={writer.reset}>
                    Reset to inherited
                </button>
            ) : null}
        </div>
    )
}

function EnforceButton({ writer, value, isGroup, disabled }: { writer: ReturnType<typeof useWriter>; value: SettingValue; isGroup: boolean; disabled: boolean }) {
    if (!isGroup) return null
    const on = writer.own?.enforced === true
    return (
        <IconButton
            aria-label="Enforce for everything below"
            aria-pressed={on}
            disabled={disabled}
            className={cn(on && 'bg-muted text-foreground')}
            onClick={() => {
                writer.write(writer.own?.value ?? value, !on)
            }}
        >
            {on ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
        </IconButton>
    )
}

interface RowProps {
    state: TreeState
    apply: Apply
    nodeId: string
    field: keyof PreviewResolution
    resolution: PreviewResolution
    isGroup: boolean
    readOnly: boolean
    kind: 'boolean' | 'choice' | 'number' | 'string'
    options?: readonly { value: string; label: string; description?: string }[]
    mono?: boolean
    /** Called as the text changes, so a neighbour can show a live example. */
    onDraft?: (text: string) => void
    /** Refuse a text value with a reason. */
    check?: (text: string) => string | null
    extra?: ReactNode
}

function SettingRow({ state, apply, nodeId, field, resolution, isGroup, readOnly, kind, options, mono, onDraft, check, extra }: RowProps) {
    const key = KEY_OF[field]
    const def = keyDef(key)
    const current = resolution[field]
    const writer = useWriter(state, apply, nodeId, key)
    const locked = current.source?.locked === true
    const disabled = readOnly || locked
    const baseText = String(current.value)
    const [draft, setDraft] = useState(baseText)
    useEffect(() => {
        setDraft(baseText)
        writer.setError(null)
        onDraft?.(baseText)
        // Only a changed value from above resets the draft; the writer and callback are new each render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [baseText])

    const id = `preview-${nodeId}-${key}`
    const hintId = `${id}-hint`
    const lockerName = current.source?.enforcedBy ? (groupById(state, current.source.enforcedBy)?.name ?? 'A group above') : null

    function commitText() {
        if (disabled || draft === baseText) return
        if (kind === 'number') {
            const value = Number(draft)
            if (draft.trim() === '' || !Number.isInteger(value) || value < 1) {
                writer.setError('Enter a whole number of 1 or more.')
                return
            }
            writer.write(value)
            return
        }
        const text = draft.trim()
        const problem = check?.(text) ?? (text === '' ? 'Enter a value, or reset to inherited.' : null)
        if (problem !== null) {
            writer.setError(problem)
            return
        }
        writer.write(text)
    }

    let control: ReactNode
    if (kind === 'boolean') {
        control = <Switch id={id} aria-label={def?.label} aria-describedby={hintId} checked={current.value === true} disabled={disabled} onCheckedChange={(checked) => { writer.write(checked) }} />
    } else if (kind === 'choice') {
        control = (
            <Select id={id} aria-label={def?.label} aria-describedby={hintId} value={String(current.value)} options={options ?? []} disabled={disabled} className="w-full max-w-xs" onValueChange={(value) => { writer.write(value) }} />
        )
    } else {
        control = (
            <TextInput
                id={id}
                aria-label={def?.label}
                aria-describedby={hintId}
                type={kind === 'number' ? 'number' : 'text'}
                mono={mono}
                value={draft}
                disabled={disabled}
                className="w-full max-w-md"
                onChange={(event) => {
                    setDraft(event.target.value)
                    onDraft?.(event.target.value)
                }}
                onBlur={commitText}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault()
                        commitText()
                    }
                }}
            />
        )
    }

    return (
        <div className={cn('border-border grid gap-x-8 gap-y-3 border-b px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]', locked && 'bg-muted/50')}>
            <div className="min-w-0 space-y-1.5">
                <label htmlFor={id} className="block text-sm font-medium">
                    {def?.label ?? key}
                </label>
                <p id={hintId} className="text-muted-foreground text-sm">
                    {def?.hint}
                </p>
                <Source state={state} nodeId={nodeId} field={current} settingKey={key} />
            </div>
            <div className="min-w-0 space-y-2">
                <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">{control}</div>
                    <EnforceButton writer={writer} value={current.value} isGroup={isGroup} disabled={disabled} />
                </div>
                {extra}
                {locked && lockerName !== null ? (
                    <p className="flex items-start gap-1.5 text-sm">
                        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                        {lockerName} enforces this value, so it cannot change here.
                    </p>
                ) : null}
                {writer.error !== null ? (
                    <p role="alert" className="text-fault text-sm">
                        {writer.error}
                    </p>
                ) : null}
                <Footer writer={writer} readOnly={readOnly} />
            </div>
        </div>
    )
}

// ── the panel ────────────────────────────────────────────────────────────────

/**
 * Previews for a group (the defaults every service below starts from) or for one service. A
 * preview is a temporary instance of one service for one change, cut from a baseline environment
 * it borrows, and removed on its own. It is neither an environment nor a group.
 */
export function PreviewsPanel({
    state,
    apply,
    nodeId,
    isGroup = true,
    readOnly = false,
    onNavigate,
}: {
    state: TreeState
    apply: Apply
    nodeId: string
    isGroup?: boolean
    readOnly?: boolean
    onNavigate?: (tab: string) => void
}) {
    const resolution = resolvePreviewDefaults(state, nodeId)
    const resolvedBaseline = resolveBaseline(state, nodeId)
    const baseline = resolvedBaseline.environment
    const safeMode = previewSafeMode(state, nodeId)
    const baselineOptions = baselineChoices(state, nodeId)
    const problems = previewProblems(state, nodeId)
    const enabled = resolution.enabled.value
    const enabledWriter = useWriter(state, apply, nodeId, KEY_OF.enabled)
    const enabledLocked = resolution.enabled.source?.locked === true
    const [pattern, setPattern] = useState(resolution.urlPattern.value)

    const service = serviceById(state, nodeId)
    const path = pathOfNode(state, nodeId)
    const serviceName = service?.slug ?? 'shop'
    const domainSetting = resolveSetting(state, nodeId, 'domains.domain')
    const domain = typeof domainSetting?.value === 'string' && domainSetting.value !== '' ? domainSetting.value : 'example.com'
    const usesFallbackDomain = domain === 'example.com' && (domainSetting === null || domainSetting.value === '')
    const example = renderUrlPattern(pattern, { number: 142, service: serviceName, branch: 'fix-login', domain })
    const patternProblem = validateUrlPattern(pattern)

    // The ids written in a diagram: a real service shows its own path, a group an invented `shop`.
    const longLived = service === undefined ? `${path}/shop@production` : `${path}@production`
    const temporary = service === undefined ? `${path}/shop@pr-142` : previewInstanceId(state, nodeId, 142)

    // The real previews the releases API lists, narrowed to this node: a service by its project, a
    // group by the projects of the services below it. Rows that exist only in this browser are
    // sample data, not instances of this node, so they stay out of the count.
    const previewList = usePreviews({ projectId: service?.projectId ?? undefined })
    const projectIdsBelow = new Set(servicesBelow(state, nodeId).map((entry) => entry.projectId).filter((id): id is string => id !== null))
    const previewRows = previewList.rows.filter((row) => {
        if (row.mocked) return false
        return service === undefined ? projectIdsBelow.has(row.projectId) : service.projectId !== null
    })
    const running = previewRows.filter((row) => row.status !== 'expired').length
    const capacity = canStartPreview(state, nodeId, running)

    function quickWrite(key: string, value: SettingValue) {
        const problem = validateWrite(state, nodeId, key, value, null)
        if (problem !== null) return
        apply((current) => setSetting(current, nodeId, key, value, { enforced: false, envKind: null }), `Changed ${keyDef(key)?.label ?? 'a preview setting'}`)
    }

    /** The last environment that is not production: the safest one to borrow by hand. */
    const nonProduction = visibleEnvironments(state, nodeId)
        .filter((entry) => entry.tier === 'other')
        .at(-1)

    function fixFor(problem: PreviewProblem): ReactNode {
        if (readOnly) return null
        const addEnvironment =
            onNavigate === undefined ? null : (
                <Button size="sm" onClick={() => { onNavigate('environments') }}>
                    Add environment
                </Button>
            )
        if (problem.kind === 'no-environments' || problem.kind === 'production-baseline') return addEnvironment
        if (problem.kind === 'no-baseline') {
            return (
                <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" onClick={() => { quickWrite(KEY_OF.baselineKind, 'auto') }}>
                        Choose automatic
                    </Button>
                    {addEnvironment}
                </div>
            )
        }
        if (problem.kind === 'production-write') {
            return (
                <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" onClick={() => { quickWrite(KEY_OF.access, 'read-only') }}>
                        Make it read-only
                    </Button>
                    {nonProduction === undefined ? null : (
                        <Button size="sm" onClick={() => { quickWrite(KEY_OF.baselineKind, nonProduction.name) }}>
                            {`Borrow from ${nonProduction.name}`}
                        </Button>
                    )}
                </div>
            )
        }
        return (
            <Button size="sm" onClick={() => { quickWrite(KEY_OF.urlPattern, DEFAULT_URL_PATTERN) }}>
                Use the standard pattern
            </Button>
        )
    }

    const common = { state, apply, nodeId, resolution, isGroup, readOnly }
    const scopeWord = service === undefined ? 'services below' : 'this service'

    return (
        <div className="space-y-6">
            <Panel title="Previews" padded>
                <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex min-w-0 items-start gap-3">
                            <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg', enabled ? 'bg-live-soft text-live' : 'bg-muted text-muted-foreground')} aria-hidden>
                                {enabled ? <FlaskConical className="size-5" /> : <Power className="size-5" />}
                            </span>
                            <div className="min-w-0 space-y-1">
                                <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                                    {enabled ? 'Previews are on' : 'Previews are off'}
                                    <Source state={state} nodeId={nodeId} field={resolution.enabled} settingKey={KEY_OF.enabled} />
                                </p>
                                <p className="max-w-prose text-sm">
                                    A preview is a temporary copy of one service for one change. It borrows <strong className="font-medium">{baseline?.name ?? 'nothing yet'}</strong>
                                    {baseline === null ? null : (
                                        <>
                                            {' '}
                                            (<TierMark tier={baseline.tier} className="text-sm" />{safeMode === null ? null : ', in safe mode'})
                                        </>
                                    )}{' '}
                                    and is removed {ttlPhrase(resolution.ttl.value)}.
                                </p>
                                {!enabled ? <p className="text-muted-foreground text-sm">Turn them on to let {scopeWord} get a preview for each change.</p> : null}
                            </div>
                        </div>
                        <div className="flex items-start gap-2">
                            <Switch
                                aria-label="Previews allowed"
                                checked={enabled}
                                disabled={readOnly || enabledLocked}
                                onCheckedChange={(checked) => {
                                    enabledWriter.write(checked)
                                }}
                            />
                            <EnforceButton writer={enabledWriter} value={enabled} isGroup={isGroup} disabled={readOnly || enabledLocked} />
                        </div>
                    </div>
                    {enabledWriter.error !== null ? (
                        <p role="alert" className="text-fault text-sm">
                            {enabledWriter.error}
                        </p>
                    ) : null}
                    <Footer writer={enabledWriter} readOnly={readOnly} />
                </div>
            </Panel>

            {problems.map((problem) => (
                <InlineAlert
                    key={problem.kind}
                    tone={problem.kind === 'production-write' ? 'danger' : problem.kind === 'production-baseline' ? 'info' : 'warn'}
                    title={problem.kind === 'production-write' ? 'Previews could change production' : problem.kind === 'production-baseline' ? 'Previews read production data' : 'Previews need attention'}
                    action={fixFor(problem)}
                >
                    {problem.message}
                </InlineAlert>
            ))}

            <Panel title="Where it comes from" description="A preview is cut from one environment and talks to the rest of that environment's system.">
                <SettingRow
                    {...common}
                    field="baselineKind"
                    kind="choice"
                    options={baselineOptions}
                    extra={
                        <div className="space-y-2">
                            <p className="text-sm" aria-live="polite">
                                {baseline === null ? (
                                    <span className="text-muted-foreground">No environment is visible here yet.</span>
                                ) : (
                                    <>
                                        <span className="text-muted-foreground">Resolves to </span>
                                        <span className="font-medium">{baseline.name}</span>
                                        <span className="text-muted-foreground">, declared by {groupById(state, baseline.declaredBy)?.name ?? pathOfNode(state, baseline.declaredBy)}.</span>
                                    </>
                                )}
                            </p>
                            {safeMode === null ? null : (
                                <div className="border-border bg-muted space-y-1 rounded-lg border px-3 py-2 text-sm">
                                    <p className="flex items-center gap-1.5 font-medium">
                                        <Lock aria-hidden className="size-3.5 shrink-0" />
                                        Safe mode, because production is all there is
                                    </p>
                                    <ul className="text-muted-foreground list-disc space-y-0.5 pl-5">
                                        <li>{safeMode.access === 'namespaced' ? 'Data goes into a slice only the preview sees.' : 'Data is read-only: a preview can look, never change.'}</li>
                                        <li>It gets its own secrets, never production&apos;s.</li>
                                        <li>Jobs, queue consumers and outgoing webhooks are off.</li>
                                        <li>{safeMode.protection === 'token' ? 'Opening it needs a link token.' : 'Only people who sign in can open it.'}</li>
                                    </ul>
                                </div>
                            )}
                        </div>
                    }
                />
            </Panel>

            <Panel title="Lifetime" description="Previews clean themselves up. Nobody has to remember to delete one.">
                <SettingRow {...common} field="ttl" kind="choice" options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))} />
                <SettingRow {...common} field="maxConcurrent" kind="number" />
            </Panel>

            <Panel title="Address" description="Where a preview can be opened.">
                <SettingRow
                    {...common}
                    field="urlPattern"
                    kind="string"
                    mono
                    onDraft={setPattern}
                    check={(text) => validateUrlPattern(text)}
                    extra={
                        <div className="border-border bg-muted space-y-1 rounded-lg border px-3 py-2 text-sm" aria-live="polite">
                            <p className="text-muted-foreground text-xs">Example, for change 142</p>
                            <p className="font-mono break-all">{example}</p>
                            {usesFallbackDomain ? <p className="text-muted-foreground text-xs">No domain is set above, so example.com stands in.</p> : null}
                            {patternProblem !== null ? <p className="text-xs">{patternProblem}</p> : null}
                        </div>
                    }
                />
            </Panel>

            <Panel title="Access" description="Who can open a preview and what it can reach.">
                <SettingRow {...common} field="protection" kind="choice" options={PROTECTION_OPTIONS} />
                <SettingRow {...common} field="approval" kind="boolean" />
                <SettingRow
                    {...common}
                    field="access"
                    kind="choice"
                    options={ACCESS_OPTIONS}
                    extra={
                        <p className="text-muted-foreground flex items-start gap-1.5 text-sm">
                            <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                            {safeMode === null ? 'Production is never writable by default. Choosing read and write on a production baseline is flagged above.' : 'Read and write is held back while production is the baseline.'}
                        </p>
                    }
                />
                <SettingRow {...common} field="secrets" kind="choice" options={SECRETS_OPTIONS} />
            </Panel>

            <Panel title="How a preview is named" padded>
                <div className="space-y-4">
                    <dl className="grid gap-3 sm:grid-cols-2">
                        <div className="border-border space-y-1 rounded-lg border p-3">
                            <dt className="text-muted-foreground text-xs">An environment instance, long-lived</dt>
                            <dd className="font-mono text-sm break-all">{longLived}</dd>
                        </div>
                        <div className="border-primary space-y-1 rounded-lg border border-dashed p-3">
                            <dt className="text-muted-foreground text-xs">A preview, temporary</dt>
                            <dd className="font-mono text-sm break-all">{temporary}</dd>
                        </div>
                    </dl>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        The path says where the service sits. After the @ comes either an environment it runs in or the change a preview was made for. A preview is not an environment and not a group: nothing is promoted to it, and it disappears on its own.
                    </p>
                </div>
            </Panel>

            <Panel title="Running previews" description="The instances the platform is running for this node right now." padded>
                <div className="space-y-3">
                    <p className="text-sm" aria-live="polite">
                        <span className="font-medium">{`${String(running)} of ${String(resolution.maxConcurrent.value)}`}</span>
                        <span className="text-muted-foreground">{service === undefined ? ' previews running across the services below.' : ' previews running for this service.'}</span>
                    </p>
                    {enabled && !capacity.ok ? <InlineAlert tone="warn" title="No room for another preview">{capacity.reason}</InlineAlert> : null}
                    <PreviewsTable
                        rows={previewRows}
                        now={previewList.now}
                        caption={service === undefined ? 'Previews of the services below' : 'Previews of this service'}
                        showService
                        showProject={service === undefined}
                        loading={previewList.isPending}
                        error={previewList.failed ? <ReadError what="the previews" onRetry={() => void previewList.refetch()} /> : undefined}
                        empty={
                            <p className="text-muted-foreground text-sm">
                                {service !== undefined && service.projectId === null
                                    ? 'This service is not backed by the platform yet, so it has no preview instances.'
                                    : 'No preview is running here yet.'}
                            </p>
                        }
                    />
                </div>
            </Panel>

            <div className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
                <p className="text-muted-foreground max-w-prose text-sm">Rules for one service, such as its triggers and how it is wired to its dependencies, are edited on that service&apos;s Previews tab.</p>
                <Button asChild>
                    <AppLink href="/releases/previews">See running previews</AppLink>
                </Button>
            </div>
        </div>
    )
}
