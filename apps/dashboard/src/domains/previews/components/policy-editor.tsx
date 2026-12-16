'use client'

import { useState } from 'react'

import { Field, InlineAlert, Switch, TextInput } from '@deployer/ui/dashboard'

import {
    baselineChoices,
    previewProblems,
    previewSafeMode,
    resolvePreviewDefaults,
} from '../../tree/settings-previews/previews'
import { resolveSetting } from '../../tree/settings-previews/settings'

import { previewCopy } from '../copy'
import { defaultSecretInheritance } from '../core/settings'
import { secretInheritanceLabel } from '../core/labels'
import { ChoiceSelect, type Choice } from './fields'
import { SourceLine } from './source-line'

import type {
    PreviewAccess,
    PreviewProtection,
    PreviewSecrets,
    PreviewTtl,
} from '../../tree/settings-previews/previews'
import type { TreeState } from '../../tree/core/types'
import type { PreviewWriter } from '../hooks/use-preview-writer'

const TTL_OPTIONS: readonly Choice<PreviewTtl>[] = [
    { value: '6h', label: '6 hours' },
    { value: '24h', label: '24 hours' },
    { value: '3d', label: '3 days' },
    { value: '7d', label: '7 days' },
    { value: 'merged', label: 'Until the change is merged' },
]

const PROTECTION_OPTIONS: readonly Choice<PreviewProtection>[] = [
    { value: 'none', label: 'Anyone with the link' },
    { value: 'sign-in', label: 'People who sign in' },
    { value: 'token', label: 'People with a link token' },
]

const ACCESS_OPTIONS: readonly Choice<PreviewAccess>[] = [
    { value: 'read-only', label: 'Read only' },
    { value: 'namespaced', label: 'Its own namespace' },
    { value: 'read-write', label: 'Read and write' },
]

const SECRETS_OPTIONS: readonly Choice<PreviewSecrets>[] = [
    { value: 'preview-scoped', label: 'Preview-only secrets' },
    { value: 'inherit-baseline', label: 'The borrowed environment’s secrets' },
    { value: 'none', label: 'No secrets' },
]

function TextSetting({
    label,
    hint,
    value,
    onCommit,
    disabled,
    error,
    placeholder,
    mono = false,
}: {
    label: string
    hint: string
    value: string
    onCommit: (next: string) => void
    disabled: boolean
    error: string | undefined
    placeholder?: string
    mono?: boolean
}) {
    const [draft, setDraft] = useState(value)
    const [seen, setSeen] = useState(value)
    if (value !== seen) {
        setSeen(value)
        setDraft(value)
    }
    return (
        <Field label={label} hint={hint} error={error}>
            <TextInput
                value={draft}
                disabled={disabled}
                mono={mono}
                placeholder={placeholder}
                onChange={(event) => {
                    setDraft(event.target.value)
                }}
                onBlur={() => {
                    if (draft !== value) onCommit(draft)
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                }}
            />
        </Field>
    )
}

function NumberSetting({
    label,
    hint,
    value,
    onCommit,
    disabled,
    error,
    min,
    max,
}: {
    label: string
    hint: string
    value: number
    onCommit: (next: number) => void
    disabled: boolean
    error: string | undefined
    min: number
    max: number
}) {
    const [draft, setDraft] = useState(String(value))
    const [seen, setSeen] = useState(String(value))
    if (String(value) !== seen) {
        setSeen(String(value))
        setDraft(String(value))
    }
    return (
        <Field label={label} hint={hint} error={error}>
            <TextInput
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                value={draft}
                disabled={disabled}
                onChange={(event) => {
                    setDraft(event.target.value)
                }}
                onBlur={() => {
                    if (draft === String(value)) return
                    const parsed = Number(draft)
                    if (!Number.isFinite(parsed)) {
                        setDraft(String(value))
                        return
                    }
                    const next = Math.min(
                        max,
                        Math.max(min, Math.round(parsed))
                    )
                    if (next === value) setDraft(String(value))
                    else onCommit(next)
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                }}
            />
        </Field>
    )
}

/**
 * The service's preview policy, read from the tree's `previews.*` settings.
 *
 * Every control shows the stored value and where it comes from: "Set here" when this group
 * wrote it, "Inherited from <group>" when it comes from above. A write goes through
 * `setSetting`/`validateWrite`; a locked ancestor or an out-of-catalogue value is surfaced in the
 * field instead of disappearing.
 *
 * The values are advisory: the preview engine does not enforce them yet, so the editor always
 * carries a warning that they are not a security boundary.
 */
export function PreviewPolicyEditor({
    state,
    nodeId,
    nodeName,
    writer,
}: {
    state: TreeState
    nodeId: string
    nodeName: string
    writer: PreviewWriter
}) {
    const defaults = resolvePreviewDefaults(state, nodeId)
    const problems = previewProblems(state, nodeId)
    const safe = previewSafeMode(state, nodeId)
    const choices = baselineChoices(state, nodeId)
    const baselineValue = choices.some(
        (choice) => choice.value === defaults.baselineKind.value
    )
        ? defaults.baselineKind.value
        : 'auto'
    const errorFor = (key: string) =>
        writer.error?.key === key ? writer.error.message : undefined
    const locked = (key: string) =>
        resolveSetting(state, nodeId, key)?.locked === true
    const secretsInheritance = defaultSecretInheritance(defaults.secrets.value)

    const set = (
        key: string,
        name: string,
        value: string | number | boolean
    ) => {
        void writer.write(key, value, `Set ${name} for ${nodeName}`)
    }

    return (
        <div className="space-y-5">
            <InlineAlert tone="info" title={previewCopy.policy.enforcedTitle}>
                {previewCopy.policy.enforcedBody}
            </InlineAlert>
            {problems.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title={
                        problems.length === 1
                            ? 'One thing to check'
                            : `${String(problems.length)} things to check`
                    }
                >
                    <ul className="list-disc pl-4">
                        {problems.map((problem) => (
                            <li key={problem.message}>{problem.message}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
            {safe !== null ? (
                <InlineAlert
                    tone="info"
                    title="Production is the only baseline, so previews run in safe mode"
                >
                    {`Read-only data (${safe.access}), preview-scoped secrets, no jobs, no consumers and no webhooks. The settings below still show what is stored, but safe mode wins while this baseline is in use.`}
                </InlineAlert>
            ) : null}

            <Switch
                checked={defaults.enabled.value}
                disabled={locked('previews.enabled')}
                onCheckedChange={(enabled) => {
                    set('previews.enabled', 'preview mode', enabled)
                }}
                label="Preview mode is on"
                description="When it is off, nothing creates, updates or destroys a preview of the services below."
            />
            <SourceLine
                state={state}
                nodeId={nodeId}
                key="previews.enabled"
                fallback="Platform default: off"
                writer={writer}
                label="preview mode"
            />
            {writer.error?.key === 'previews.enabled' ? (
                <p className="text-fault text-sm">{writer.error.message}</p>
            ) : null}

            <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                    <Field
                        label="Borrows from"
                        hint="The environment a preview is cut from, and the rest of the system it talks to by default."
                        error={errorFor('previews.baseline')}
                    >
                        <ChoiceSelect
                            value={baselineValue}
                            disabled={locked('previews.baseline')}
                            options={choices.map((choice) => ({
                                value: choice.value,
                                label: choice.label,
                                description: choice.description,
                            }))}
                            onChange={(value) => {
                                set('previews.baseline', 'baseline', value)
                            }}
                        />
                    </Field>
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.baseline"
                        fallback="Platform default: automatic"
                        writer={writer}
                        label="baseline"
                    />
                </div>

                <div className="space-y-1.5">
                    <Field
                        label="Lives for"
                        hint="How long a preview stays after its last update."
                        error={errorFor('previews.ttl')}
                    >
                        <ChoiceSelect
                            value={defaults.ttl.value}
                            disabled={locked('previews.ttl')}
                            options={TTL_OPTIONS}
                            onChange={(value) => {
                                set('previews.ttl', 'lifetime', value)
                            }}
                        />
                    </Field>
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.ttl"
                        fallback="Platform default: 24 hours"
                        writer={writer}
                        label="lifetime"
                    />
                </div>

                <div className="space-y-1.5">
                    <TextSetting
                        label="Address pattern"
                        hint="Where a preview is reachable. Use {number}, {branch}, {service} and {domain}."
                        value={defaults.urlPattern.value}
                        disabled={locked('previews.urlPattern')}
                        error={errorFor('previews.urlPattern')}
                        mono
                        onCommit={(next) =>
                            void writer.write(
                                'previews.urlPattern',
                                next,
                                'Set the preview address pattern',
                                next.includes('{number}') ||
                                    next.includes('{branch}')
                                    ? null
                                    : 'The address pattern needs {number} or {branch}, or two previews would share one address.'
                            )
                        }
                    />
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.urlPattern"
                        fallback="Platform default: pr-{number}.{service}.{domain}"
                        writer={writer}
                        label="address pattern"
                    />
                </div>

                <div className="space-y-1.5">
                    <NumberSetting
                        label="At most at once"
                        hint="The most previews a service below may run at the same time."
                        value={defaults.maxConcurrent.value}
                        min={1}
                        max={100}
                        disabled={locked('previews.maxConcurrent')}
                        error={errorFor('previews.maxConcurrent')}
                        onCommit={(next) => {
                            set(
                                'previews.maxConcurrent',
                                'the concurrency limit',
                                next
                            )
                        }}
                    />
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.maxConcurrent"
                        fallback="Platform default: 10"
                        writer={writer}
                        label="concurrency limit"
                    />
                </div>

                <div className="space-y-1.5">
                    <Field
                        label="Who can open a preview"
                        hint="Nobody extra, people who sign in, or people with a link token."
                        error={errorFor('previews.protection')}
                    >
                        <ChoiceSelect
                            value={defaults.protection.value}
                            disabled={locked('previews.protection')}
                            options={PROTECTION_OPTIONS}
                            onChange={(value) => {
                                set('previews.protection', 'protection', value)
                            }}
                        />
                    </Field>
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.protection"
                        fallback="Platform default: anyone with the link"
                        writer={writer}
                        label="protection"
                    />
                </div>

                <div className="space-y-1.5">
                    <Switch
                        checked={defaults.approval.value}
                        disabled={locked('previews.approval')}
                        onCheckedChange={(approval) => {
                            set('previews.approval', 'approval', approval)
                        }}
                        label="A person approves first"
                        description="A preview waits for approval before it starts."
                    />
                    {errorFor('previews.approval') !== undefined ? (
                        <p className="text-fault text-sm">
                            {errorFor('previews.approval')}
                        </p>
                    ) : null}
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.approval"
                        fallback="Platform default: no approval"
                        writer={writer}
                        label="approval"
                    />
                </div>

                <div className="space-y-1.5">
                    <Field
                        label="Reach into shared systems"
                        hint="What a preview may do to databases and queues it shares with its borrowed environment."
                        error={errorFor('previews.dependencies')}
                    >
                        <ChoiceSelect
                            value={defaults.access.value}
                            disabled={locked('previews.dependencies')}
                            options={ACCESS_OPTIONS}
                            onChange={(value) => {
                                set(
                                    'previews.dependencies',
                                    'shared access',
                                    value
                                )
                            }}
                        />
                    </Field>
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.dependencies"
                        fallback="Platform default: read only"
                        writer={writer}
                        label="shared access"
                    />
                </div>

                <div className="space-y-1.5">
                    <Field
                        label="Secrets"
                        hint="Preview-only secrets, the borrowed environment’s, or none. Unclassified baseline secrets are withheld; only explicitly classified non-secret or allow-listed keys inherit."
                        error={errorFor('previews.secrets')}
                    >
                        <ChoiceSelect
                            value={defaults.secrets.value}
                            disabled={locked('previews.secrets')}
                            options={SECRETS_OPTIONS}
                            onChange={(value) => {
                                set('previews.secrets', 'secrets', value)
                            }}
                        />
                    </Field>
                    <p className="text-muted-foreground text-xs">
                        {`Inheritance: ${secretInheritanceLabel(secretsInheritance)}. Per-key classification and sealed references are set on each preview secret binding below.`}
                    </p>
                    <SourceLine
                        state={state}
                        nodeId={nodeId}
                        key="previews.secrets"
                        fallback="Platform default: preview-only secrets"
                        writer={writer}
                        label="secrets"
                    />
                </div>
            </div>
        </div>
    )
}
