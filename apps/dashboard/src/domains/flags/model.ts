import type {
    FeatureFlagEvaluationReason,
    FeatureFlagEventAction,
    FeatureFlagKind,
    FeatureFlagScopeKind,
    FeatureFlagValue,
} from '@deployer/bff-contracts/modules/flags'
import type { Tone } from '@deployer/ui/dashboard'

import type { TreeState } from '@/domains/tree/core/types'

/**
 * Pure model helpers for Settings → Feature flags.
 *
 * The value editor is kind-specific and the summaries are what the list and the
 * audit panel read. Keeping them here means the sheet and the table cannot
 * disagree about how a value is spelled, and the spec can exercise the parsing
 * without a DOM.
 */

export const FEATURE_FLAG_KINDS: readonly {
    value: FeatureFlagKind
    label: string
    hint: string
}[] = [
    {
        value: 'boolean',
        label: 'Boolean',
        hint: 'On or off. Use this for a kill switch.',
    },
    {
        value: 'string',
        label: 'String',
        hint: 'Arbitrary text, returned verbatim.',
    },
    {
        value: 'number',
        label: 'Number',
        hint: 'A finite JSON number.',
    },
    {
        value: 'json',
        label: 'JSON',
        hint: 'A JSON object or array. Primitives use their own kind.',
    },
]

export const FEATURE_FLAG_SCOPES: readonly {
    value: FeatureFlagScopeKind
    label: string
    hint: string
}[] = [
    {
        value: 'platform',
        label: 'Platform',
        hint: 'Applies to every project, environment and service.',
    },
    {
        value: 'project',
        label: 'Project',
        hint: 'Applies inside one project; a service or environment flag overrides it.',
    },
    {
        value: 'environment',
        label: 'Environment',
        hint: 'Applies in one environment; a service flag overrides it.',
    },
    {
        value: 'service',
        label: 'Service',
        hint: 'The most specific scope; it wins over every broader flag.',
    },
]

export interface ScopeChoice {
    readonly value: string
    readonly label: string
}

export interface ServiceScopeChoice extends ScopeChoice {
    readonly projectId: string | null
}

export interface ScopeChoices {
    readonly projects: readonly ScopeChoice[]
    readonly environments: readonly ScopeChoice[]
    readonly services: readonly ServiceScopeChoice[]
}

export const EMPTY_SCOPE_CHOICES: ScopeChoices = {
    projects: [],
    environments: [],
    services: [],
}

/**
 * Project/environment/service ids from the tree the rest of Settings already
 * reads. No new backend call: a browser-only service (no project) is excluded
 * because the flag's foreign key needs a stored row.
 */
export function buildScopeChoices(state: TreeState): ScopeChoices {
    const projects = new Map<string, string>()
    for (const group of state.groups) {
        if (group.projectId !== null) projects.set(group.projectId, group.name)
    }
    const environments = new Map<string, string>()
    for (const environment of state.environments) {
        environments.set(environment.id, environment.name)
    }
    const services = new Map<string, ServiceScopeChoice>()
    for (const service of state.services) {
        if (service.projectId === null) continue
        services.set(service.id, {
            value: service.id,
            label: service.name,
            projectId: service.projectId,
        })
    }
    const sort = (left: ScopeChoice, right: ScopeChoice) =>
        left.label.localeCompare(right.label)
    return {
        projects: [...projects]
            .map(([value, label]) => ({ value, label }))
            .sort(sort),
        environments: [...environments]
            .map(([value, label]) => ({ value, label }))
            .sort(sort),
        services: [...services.values()].sort(sort),
    }
}

/** The text a value starts as when someone picks this kind. */
export function defaultEditorText(kind: FeatureFlagKind): string {
    switch (kind) {
        case 'boolean':
            return 'true'
        case 'string':
            return ''
        case 'number':
            return '0'
        case 'json':
            return '{}'
    }
}

/** The editor text for an existing value, pretty enough to edit. */
export function editorText(
    kind: FeatureFlagKind,
    value: FeatureFlagValue
): string {
    if (kind === 'json') return JSON.stringify(value, null, 2)
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    ) {
        return String(value)
    }
    return JSON.stringify(value, null, 2)
}

export type ParsedEditorValue =
    | { readonly ok: true; readonly value: FeatureFlagValue }
    | { readonly ok: false; readonly error: string }

/** Parse the editor text for one kind. Never coerces across kinds. */
export function parseEditorValue(
    kind: FeatureFlagKind,
    text: string
): ParsedEditorValue {
    switch (kind) {
        case 'boolean': {
            const normalized = text.trim().toLowerCase()
            if (normalized === 'true') return { ok: true, value: true }
            if (normalized === 'false') return { ok: true, value: false }
            return { ok: false, error: 'Use true or false.' }
        }
        case 'string':
            return { ok: true, value: text }
        case 'number': {
            const trimmed = text.trim()
            if (trimmed === '') {
                return { ok: false, error: 'Enter a number.' }
            }
            const number = Number(trimmed)
            if (!Number.isFinite(number)) {
                return { ok: false, error: 'Enter a finite number.' }
            }
            return { ok: true, value: number }
        }
        case 'json': {
            try {
                const parsed: unknown = JSON.parse(text)
                if (parsed === null || typeof parsed !== 'object') {
                    return {
                        ok: false,
                        error: 'JSON flags must be an object or an array.',
                    }
                }
                return { ok: true, value: parsed as FeatureFlagValue }
            } catch (error) {
                return {
                    ok: false,
                    error:
                        error instanceof Error
                            ? error.message
                            : 'That is not valid JSON.',
                }
            }
        }
    }
}

/** One line for the list and audit panel; long JSON is cut with an ellipsis. */
export function valueSummary(
    kind: FeatureFlagKind,
    value: FeatureFlagValue,
    maxLength = 90
): string {
    const raw =
        kind === 'string' || kind === 'json' || typeof value === 'object'
            ? JSON.stringify(value)
            : String(value)
    if (raw.length <= maxLength) return raw
    return `${raw.slice(0, Math.max(1, maxLength - 1))}…`
}

function shortRef(ref: string | null): string {
    if (ref === null) return '—'
    return ref.length > 10 ? ref.slice(0, 8) : ref
}

export interface FlagScopeRefs {
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
}

/** "Project Storefront" / "Service api" / "Platform"; the id is the honest fallback. */
export function scopeLabel(
    scopeKind: FeatureFlagScopeKind,
    refs: FlagScopeRefs,
    choices: ScopeChoices = EMPTY_SCOPE_CHOICES
): string {
    switch (scopeKind) {
        case 'platform':
            return 'Platform'
        case 'project': {
            const label = choices.projects.find(
                (choice) => choice.value === refs.projectId
            )?.label
            return `Project ${label ?? shortRef(refs.projectId)}`
        }
        case 'environment': {
            const label = choices.environments.find(
                (choice) => choice.value === refs.environmentId
            )?.label
            return `Environment ${label ?? shortRef(refs.environmentId)}`
        }
        case 'service': {
            const label = choices.services.find(
                (choice) => choice.value === refs.serviceId
            )?.label
            return `Service ${label ?? shortRef(refs.serviceId)}`
        }
    }
}

/** `100%` or `25% of subjects`; 0 says nobody rather than an empty string. */
export function rolloutSummary(percentage: number): string {
    if (percentage === 100) return '100%'
    if (percentage === 0) return '0% (nobody)'
    return `${String(percentage)}% of subjects`
}

export function evaluationReasonLabel(
    reason: FeatureFlagEvaluationReason
): string {
    switch (reason) {
        case 'matched':
            return 'Matched'
        case 'rollout_excluded':
            return 'Excluded by rollout'
        case 'unknown':
            return 'Unknown key or scope'
        case 'disabled':
            return 'Disabled by a kill switch'
        case 'kind_mismatch':
            return 'Stored kind differs from the fallback'
    }
}

export function evaluationTone(reason: FeatureFlagEvaluationReason): Tone {
    switch (reason) {
        case 'matched':
            return 'live'
        case 'disabled':
        case 'kind_mismatch':
            return 'fault'
        case 'rollout_excluded':
        case 'unknown':
            return 'idle'
    }
}

export function eventActionLabel(action: FeatureFlagEventAction): string {
    switch (action) {
        case 'created':
            return 'Created'
        case 'updated':
            return 'Updated'
        case 'deleted':
            return 'Deleted'
        case 'enabled':
            return 'Enabled'
        case 'disabled':
            return 'Disabled'
        case 'value_changed':
            return 'Value changed'
        case 'rollout_changed':
            return 'Rollout changed'
        case 'scope_changed':
            return 'Scope changed'
    }
}
