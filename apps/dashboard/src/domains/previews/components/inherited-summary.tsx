'use client'

import { Button, InlineAlert } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { GroupsPath } from '@/routes'

import { groupById, pathOfGroup } from '../../tree/core/path'
import { nameOfNode } from '../../tree/routing-policy/policy'
import {
    baselineChoices,
    previewProblems,
    previewSafeMode,
    resolvePreviewDefaults,
} from '../../tree/settings-previews/previews'
import { resolveSetting } from '../../tree/settings-previews/settings'
import { parseProvides, parseTriggerRules } from '../core/settings'
import { ACCESS_LABEL } from '../core/types'

import type { TreeState } from '../../tree/core/types'
import type { ReactNode } from 'react'

const PROTECTION_LABEL: Record<string, string> = {
    none: 'Anyone with the link',
    'sign-in': 'People who sign in',
    token: 'People with a link token',
}

const SECRETS_LABEL: Record<string, string> = {
    'preview-scoped': 'Preview-only secrets',
    'inherit-baseline': 'The borrowed environment’s secrets',
    none: 'No secrets',
}

const TTL_LABEL: Record<string, string> = {
    '6h': '6 hours',
    '24h': '24 hours',
    '3d': '3 days',
    '7d': '7 days',
    merged: 'Until the change is merged',
}

function Source({
    state,
    nodeId,
    key,
    fallback,
}: {
    state: TreeState
    nodeId: string
    key: string
    fallback: string
}) {
    const resolved = resolveSetting(state, nodeId, key)
    const text =
        resolved === null
            ? fallback
            : resolved.fromNodeId === nodeId
              ? 'Set here'
              : `Inherited from ${nameOfNode(state, resolved.fromNodeId)}`
    return <span className="text-muted-foreground block text-xs">{text}</span>
}

function Row({
    label,
    value,
    children,
}: {
    label: string
    value: string
    children: ReactNode
}) {
    return (
        <div className="border-border grid gap-1 border-b py-2 last:border-0 sm:grid-cols-[14rem_1fr] sm:items-baseline">
            <dt className="text-sm font-medium">{label}</dt>
            <dd className="space-y-0.5">
                <span className="text-sm">{value}</span>
                {children}
            </dd>
        </div>
    )
}

/**
 * The stored preview policy of one service, read through `resolveSetting` from the tree.
 *
 * The settings are stored on groups, so a service inherits them. This is the read side that
 * makes the inheritance visible; the editable version is on the group's Previews tab, where the
 * rows live. The values are advisory: the preview engine does not enforce them yet, so nothing
 * here is a guarantee about protection, approval or lifetime.
 */
export function PreviewInheritedSummary({
    state,
    serviceId,
}: {
    state: TreeState
    serviceId: string
}) {
    const defaults = resolvePreviewDefaults(state, serviceId)
    const problems = previewProblems(state, serviceId)
    const safe = previewSafeMode(state, serviceId)
    const triggers = parseTriggerRules(
        resolveSetting(state, serviceId, 'previews.triggers')?.value
    )
    const provides = parseProvides(
        resolveSetting(state, serviceId, 'previews.provides')?.value
    )
    const service = state.services.find((entry) => entry.id === serviceId)
    const group =
        service === undefined ? undefined : groupById(state, service.groupId)
    const path = group === undefined ? '' : pathOfGroup(state, group.id)
    const baseline = choicesValue(state, serviceId)

    return (
        <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
                Advisory — not enforced by the preview engine. These are the
                stored values, not guarantees.
            </p>
            {triggers.error !== null || provides.error !== null ? (
                <InlineAlert
                    tone="warn"
                    title="A stored preview document cannot be read"
                >
                    {[triggers.error, provides.error]
                        .filter(
                            (message): message is string => message !== null
                        )
                        .join(' ')}{' '}
                    The defaults are shown; edit the document on the group’s
                    Previews tab to replace it.
                </InlineAlert>
            ) : null}
            <dl>
                <Row
                    label="Preview mode"
                    value={defaults.enabled.value ? 'On' : 'Off'}
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.enabled"
                        fallback="Platform default: off"
                    />
                </Row>
                <Row label="Borrows from" value={baseline}>
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.baseline"
                        fallback="Platform default: automatic"
                    />
                </Row>
                <Row
                    label="Lives for"
                    value={TTL_LABEL[defaults.ttl.value] ?? defaults.ttl.value}
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.ttl"
                        fallback="Platform default: 24 hours"
                    />
                </Row>
                <Row label="Address pattern" value={defaults.urlPattern.value}>
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.urlPattern"
                        fallback="Platform default: pr-{number}.{service}.{domain}"
                    />
                </Row>
                <Row
                    label="At most at once"
                    value={String(defaults.maxConcurrent.value)}
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.maxConcurrent"
                        fallback="Platform default: 10"
                    />
                </Row>
                <Row
                    label="Who can open a preview"
                    value={
                        PROTECTION_LABEL[defaults.protection.value] ??
                        defaults.protection.value
                    }
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.protection"
                        fallback="Platform default: anyone with the link"
                    />
                </Row>
                <Row
                    label="A person approves first"
                    value={defaults.approval.value ? 'Yes' : 'No'}
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.approval"
                        fallback="Platform default: no approval"
                    />
                </Row>
                <Row
                    label="Reach into shared systems"
                    value={ACCESS_LABEL[defaults.access.value]}
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.dependencies"
                        fallback="Platform default: read only"
                    />
                </Row>
                <Row
                    label="Secrets"
                    value={
                        SECRETS_LABEL[defaults.secrets.value] ??
                        defaults.secrets.value
                    }
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.secrets"
                        fallback="Platform default: preview-only secrets"
                    />
                </Row>
                <Row
                    label="Trigger rules"
                    value={
                        triggers.rules === null
                            ? 'Platform default'
                            : `${String(triggers.rules.length)} ${triggers.rules.length === 1 ? 'rule' : 'rules'}`
                    }
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.triggers"
                        fallback="Platform default"
                    />
                </Row>
                <Row
                    label="What previews may use"
                    value={
                        provides.provides === null
                            ? 'Platform default for this service'
                            : 'Stored document'
                    }
                >
                    <Source
                        state={state}
                        nodeId={serviceId}
                        key="previews.provides"
                        fallback="Platform default"
                    />
                </Row>
            </dl>

            {safe !== null ? (
                <p className="text-muted-foreground text-sm">
                    Production is the only baseline, so this service’s previews
                    run in safe mode: {safe.access} data, preview-scoped
                    secrets, no jobs, no consumers and no webhooks.
                </p>
            ) : null}
            {problems.length > 0 ? (
                <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-sm">
                    {problems.map((problem) => (
                        <li key={problem.message}>{problem.message}</li>
                    ))}
                </ul>
            ) : null}

            {group !== undefined ? (
                <Button asChild variant="secondary" size="sm">
                    <AppLink
                        href={GroupsPath(
                            { path: path.split('/') },
                            { tab: 'previews' }
                        )}
                    >{`Edit ${group.name}’s preview policy`}</AppLink>
                </Button>
            ) : null}
        </div>
    )
}

function choicesValue(state: TreeState, serviceId: string): string {
    const value = resolvePreviewDefaults(state, serviceId).baselineKind.value
    const choices = baselineChoices(state, serviceId)
    const found = choices.find((choice) => choice.value === value)
    if (found === undefined) return 'Automatic'
    return value === 'auto' ? 'Automatic' : value
}
