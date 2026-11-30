'use client'

import { Checkbox, Field, Switch, TextInput } from '@deployer/ui/dashboard'

import { ChoiceField, Hint, NumberInput, type Choice, type PolicyUpdater } from './fields'

import type { Expiry, GroupPolicy, JobsPolicy, Limits, PreviewPolicy, Protection, SecretsPolicy, TrafficPolicy } from '../types'

/** Traffic, lifecycle, limits, grouping, background jobs, secrets and notifications. */

const PROTECTIONS: readonly Choice<Protection>[] = [
    { value: 'none', label: 'Public: anyone with the link' },
    { value: 'password', label: 'A shared password' },
    { value: 'sign-in', label: 'Sign in to the platform' },
    { value: 'ip-allow', label: 'Only allowed IP addresses' },
    { value: 'private-network', label: 'Private network only' },
]

export function TrafficEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const traffic = policy.traffic
    const set = (patch: Partial<TrafficPolicy>) => onPolicy((current) => ({ ...current, traffic: { ...current.traffic, ...patch } }))
    return (
        <div className="space-y-4">
            <Field label="Address" hint="Placeholders: {pr}, {branch}, {service}, {project}, {commit} and {domain}.">
                <TextInput mono value={traffic.urlPattern} onChange={(event) => set({ urlPattern: event.target.value })} />
            </Field>
            <ChoiceField label="Who can open it" value={traffic.protection} options={PROTECTIONS} onChange={(protection) => set({ protection })} />
            <Switch checked={traffic.noIndex} onCheckedChange={(noIndex) => set({ noIndex })} label="Ask search engines not to index it" />
            <Switch
                checked={traffic.headerRouting.enabled}
                onCheckedChange={(enabled) => set({ headerRouting: { ...traffic.headerRouting, enabled } })}
                label="Reach it from the normal address with a header"
                description="Testers keep the real domain, cookies and CORS; nothing public changes."
            />
            {traffic.headerRouting.enabled ? (
                <Field label="Header name">
                    <TextInput mono value={traffic.headerRouting.header} onChange={(event) => set({ headerRouting: { ...traffic.headerRouting, header: event.target.value } })} />
                </Field>
            ) : null}
        </div>
    )
}

const EXPIRIES: readonly Choice<Expiry['mode']>[] = [
    { value: 'until-closed', label: 'Until the pull request closes' },
    { value: 'until-merged', label: 'Until it is merged' },
    { value: 'absolute', label: 'A set time after it was created' },
    { value: 'idle', label: 'A set time after the last activity' },
]

function expiryOf(mode: Expiry['mode'], previous: Expiry): Expiry {
    if (mode === 'absolute' || mode === 'idle') return { mode, hours: previous.mode === 'absolute' || previous.mode === 'idle' ? previous.hours : 72 }
    return { mode }
}

const ON_LIMIT: readonly Choice<Limits['onLimit']>[] = [
    { value: 'reject', label: 'Refuse the new preview' },
    { value: 'evict-oldest', label: 'Remove the oldest preview' },
    { value: 'queue', label: 'Make the new one wait' },
]

export function LifecycleEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const lifecycle = policy.lifecycle
    const limits = policy.limits
    const setLimits = (patch: Partial<Limits>) => onPolicy((current) => ({ ...current, limits: { ...current.limits, ...patch } }))
    const destroyOn = (kind: 'closed' | 'merged', on: boolean) =>
        onPolicy((current) => ({
            ...current,
            lifecycle: { ...current.lifecycle, destroyOn: (['closed', 'merged'] as const).filter((entry) => (entry === kind ? on : current.lifecycle.destroyOn.includes(entry))) },
        }))
    return (
        <div className="space-y-6">
            <div className="space-y-4">
                <ChoiceField
                    label="How long it lives"
                    value={lifecycle.expiry.mode}
                    options={EXPIRIES}
                    onChange={(mode) => onPolicy((current) => ({ ...current, lifecycle: { ...current.lifecycle, expiry: expiryOf(mode, current.lifecycle.expiry) } }))}
                />
                {lifecycle.expiry.mode === 'absolute' || lifecycle.expiry.mode === 'idle' ? (
                    <Field label="Hours">
                        <NumberInput
                            min={1}
                            value={lifecycle.expiry.hours}
                            onChange={(hours) => {
                                const next = hours ?? 1
                                onPolicy((current) => {
                                    const expiry = current.lifecycle.expiry
                                    return {
                                        ...current,
                                        lifecycle: { ...current.lifecycle, expiry: expiry.mode === 'absolute' || expiry.mode === 'idle' ? { mode: expiry.mode, hours: next } : expiry },
                                    }
                                })
                            }}
                        />
                    </Field>
                ) : null}
                <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Remove it when the pull request is</legend>
                    <Checkbox label="Closed" checked={lifecycle.destroyOn.includes('closed')} onCheckedChange={(on) => destroyOn('closed', on)} />
                    <Checkbox label="Merged" checked={lifecycle.destroyOn.includes('merged')} onCheckedChange={(on) => destroyOn('merged', on)} />
                </fieldset>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Grace period, in minutes" hint="How long it lingers after it ends.">
                        <NumberInput value={lifecycle.graceMinutes} onChange={(graceMinutes) => onPolicy((current) => ({ ...current, lifecycle: { ...current.lifecycle, graceMinutes: graceMinutes ?? 0 } }))} />
                    </Field>
                    <Field label="Oldest it can get, in hours" hint="Leave empty for no maximum.">
                        <NumberInput min={1} value={lifecycle.maxAgeHours} onChange={(maxAgeHours) => onPolicy((current) => ({ ...current, lifecycle: { ...current.lifecycle, maxAgeHours } }))} />
                    </Field>
                </div>
                <Switch
                    checked={lifecycle.extendable}
                    onCheckedChange={(extendable) => onPolicy((current) => ({ ...current, lifecycle: { ...current.lifecycle, extendable } }))}
                    label="People can extend it"
                />
            </div>
            <div className="space-y-4">
                <p className="text-sm font-medium">Limits</p>
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="At the same time" hint="Empty: no limit.">
                        <NumberInput min={1} value={limits.maxConcurrent} onChange={(maxConcurrent) => setLimits({ maxConcurrent })} />
                    </Field>
                    <Field label="Per author" hint="Empty: no limit.">
                        <NumberInput min={1} value={limits.perAuthor} onChange={(perAuthor) => setLimits({ perAuthor })} />
                    </Field>
                    <Field label="Created per day" hint="Empty: no limit.">
                        <NumberInput min={1} value={limits.dailyBudget} onChange={(dailyBudget) => setLimits({ dailyBudget })} />
                    </Field>
                </div>
                <ChoiceField label="When a limit is reached" value={limits.onLimit} options={ON_LIMIT} onChange={(onLimit) => setLimits({ onLimit })} />
            </div>
        </div>
    )
}

const GROUPS: readonly Choice<GroupPolicy['by']>[] = [
    { value: 'pr', label: 'The pull request' },
    { value: 'branch', label: 'The branch name' },
    { value: 'label', label: 'A label such as group:checkout' },
    { value: 'linked', label: 'Linked pull requests (Depends-on)' },
]

const SCHEDULERS: readonly Choice<JobsPolicy['schedulers']>[] = [
    { value: 'off', label: 'Do not run them' },
    { value: 'once', label: 'Run them once' },
    { value: 'on', label: 'Run them as usual' },
]
const CONSUMERS: readonly Choice<JobsPolicy['consumers']>[] = [
    { value: 'off', label: 'Do not run them' },
    { value: 'namespaced', label: 'Run them on queues of their own' },
    { value: 'on', label: 'Run them on the real queues' },
]
const WEBHOOKS: readonly Choice<JobsPolicy['webhooks']>[] = [
    { value: 'off', label: 'Do not send them' },
    { value: 'rewrite', label: 'Send them to the preview address' },
    { value: 'on', label: 'Send them as usual' },
]
const SECRET_SOURCES: readonly Choice<SecretsPolicy['source']>[] = [
    { value: 'preview-scoped', label: 'Secrets made for previews' },
    { value: 'inherit-baseline', label: 'The baseline’s secrets' },
    { value: 'none', label: 'No secrets' },
]
const FORK_SECRETS: readonly Choice<SecretsPolicy['forks']>[] = [
    { value: 'no-secrets', label: 'Preview without secrets' },
    { value: 'approval', label: 'Only after a person approves' },
    { value: 'deny', label: 'No preview' },
]

export function GroupingEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    return (
        <div className="space-y-4">
            <Hint>Previews of one change form a group. A service that asks for “the preview from the same change” only looks inside its group.</Hint>
            <ChoiceField label="A group is" value={policy.group.by} options={GROUPS} onChange={(by) => onPolicy((current) => ({ ...current, group: { ...current.group, by } }))} />
            {policy.group.by === 'label' ? (
                <Field label="Label prefix" hint="Labels that start with this tie pull requests together.">
                    <TextInput mono value={policy.group.labelPrefix} onChange={(event) => onPolicy((current) => ({ ...current, group: { ...current.group, labelPrefix: event.target.value } }))} />
                </Field>
            ) : null}
        </div>
    )
}

export function SafetyEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const setJobs = (patch: Partial<JobsPolicy>) => onPolicy((current) => ({ ...current, jobs: { ...current.jobs, ...patch } }))
    const setSecrets = (patch: Partial<SecretsPolicy>) => onPolicy((current) => ({ ...current, secrets: { ...current.secrets, ...patch } }))
    return (
        <div className="space-y-6">
            <div className="space-y-4">
                <p className="text-sm font-medium">Background work</p>
                <Hint>A preview should not eat production’s queue or send real email.</Hint>
                <div className="grid gap-4 sm:grid-cols-3">
                    <ChoiceField label="Scheduled jobs" value={policy.jobs.schedulers} options={SCHEDULERS} onChange={(schedulers) => setJobs({ schedulers })} />
                    <ChoiceField label="Queue consumers" value={policy.jobs.consumers} options={CONSUMERS} onChange={(consumers) => setJobs({ consumers })} />
                    <ChoiceField label="Webhooks" value={policy.jobs.webhooks} options={WEBHOOKS} onChange={(webhooks) => setJobs({ webhooks })} />
                </div>
            </div>
            <div className="space-y-4">
                <p className="text-sm font-medium">Secrets</p>
                <div className="grid gap-4 sm:grid-cols-2">
                    <ChoiceField label="A preview gets" value={policy.secrets.source} options={SECRET_SOURCES} onChange={(source) => setSecrets({ source })} />
                    <ChoiceField label="A pull request from a fork gets" value={policy.secrets.forks} options={FORK_SECRETS} onChange={(forks) => setSecrets({ forks })} />
                </div>
            </div>
        </div>
    )
}

export function NotifyEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const set = (patch: Partial<PreviewPolicy['notify']>) => onPolicy((current) => ({ ...current, notify: { ...current.notify, ...patch } }))
    return (
        <div className="space-y-4">
            <Switch checked={policy.notify.comment} onCheckedChange={(comment) => set({ comment })} label="Comment on the pull request with the address" />
            <Switch checked={policy.notify.statusCheck} onCheckedChange={(statusCheck) => set({ statusCheck })} label="Report a status check" />
            <Switch checked={policy.notify.includeWiring} onCheckedChange={(includeWiring) => set({ includeWiring })} label="Say in the comment what the preview is wired to" />
        </div>
    )
}
