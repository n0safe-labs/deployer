import { all, any, when } from './condition'
import { ALWAYS } from './types'

import type { PreviewPolicy, PreviewProvides, Resolution } from './types'

/**
 * Starting points. Nobody should write a policy from nothing: each preset is a complete, safe
 * policy for a kind of team, and the editor shows exactly which fields differ from it.
 */

export const PREVIEW_ON_PR = [
    { id: 't-open', name: 'A pull request is opened or updated', on: ['pr_opened', 'pr_updated', 'pr_ready'], when: ALWAYS, action: 'create' },
    { id: 't-close', name: 'A pull request ends', on: ['pr_closed', 'pr_merged'], when: ALWAYS, action: 'destroy' },
] as const

const SAFE_ASK: Resolution = { kind: 'baseline', access: 'read-only', namespace: null }

export function basePolicy(baselineEnvironmentId: string | null): PreviewPolicy {
    return {
        enabled: false,
        triggers: PREVIEW_ON_PR.map((rule) => ({ ...rule, on: [...rule.on] })),
        exclude: any(when('draft', 'is', true), when('label', 'is', 'no-preview')),
        approval: { required: false, unless: null },
        instance: { mode: 'dedicated', slots: [], skipWhenUnchanged: false, watchPaths: [], replicas: 1, sleepAfterMinutes: 30 },
        baseline: [],
        defaultBaselineId: baselineEnvironmentId,
        dependencies: [{ dependencyId: '*', rules: [], otherwise: SAFE_ASK }],
        traffic: { urlPattern: 'pr-{pr}.{service}.{domain}', protection: 'none', noIndex: true, headerRouting: { enabled: false, header: 'x-preview' } },
        lifecycle: { expiry: { mode: 'until-closed' }, destroyOn: ['closed', 'merged'], graceMinutes: 10, extendable: true, maxAgeHours: 24 * 14 },
        limits: { maxConcurrent: 10, perAuthor: null, onLimit: 'reject', dailyBudget: null },
        group: { by: 'pr', labelPrefix: 'group:' },
        jobs: { schedulers: 'off', consumers: 'namespaced', webhooks: 'rewrite' },
        secrets: { source: 'preview-scoped', forks: 'no-secrets' },
        notify: { comment: true, statusCheck: true, includeWiring: true },
    }
}

export interface Preset {
    id: string
    name: string
    summary: string
    apply: (baselineEnvironmentId: string | null) => PreviewPolicy
}

export const PRESETS: readonly Preset[] = [
    {
        id: 'every-pr',
        name: 'Every pull request',
        summary: 'A preview for each pull request that is not a draft; torn down when it ends. Dependencies come from the baseline, read only.',
        apply: (baseline) => ({ ...basePolicy(baseline), enabled: true }),
    },
    {
        id: 'on-label',
        name: 'Only when asked',
        summary: 'A preview only for pull requests labelled “preview”, or with “/preview” in a comment. Saves cost on busy repositories.',
        apply: (baseline) => ({
            ...basePolicy(baseline),
            enabled: true,
            triggers: [
                { id: 't-label', name: 'The preview label is added', on: ['pr_labeled', 'pr_updated'], when: when('label', 'is', 'preview'), action: 'create' },
                { id: 't-comment', name: 'Someone comments /preview', on: ['comment'], when: when('comment', 'contains', '/preview'), action: 'create' },
                { id: 't-close', name: 'A pull request ends', on: ['pr_closed', 'pr_merged'], when: ALWAYS, action: 'destroy' },
            ],
        }),
    },
    {
        id: 'changed-only',
        name: 'Only what the change touches',
        summary: 'A preview of this service only when the change touches its files. Everything else uses the baseline: the cheapest way to preview a monorepo.',
        apply: (baseline) => ({ ...basePolicy(baseline), enabled: true, instance: { ...basePolicy(baseline).instance, skipWhenUnchanged: true, watchPaths: ['**'] } }),
    },
    {
        id: 'strict',
        name: 'Strict (regulated data)',
        summary: 'Approval before the first deploy, sign-in to view, no secrets for forks, every stateful dependency gets an anonymised copy. Nothing can reach production.',
        apply: (baseline) => ({
            ...basePolicy(baseline),
            enabled: true,
            approval: { required: true, unless: when('team', 'in', ['platform']) },
            traffic: { urlPattern: 'pr-{pr}.{service}.{domain}', protection: 'sign-in', noIndex: true, headerRouting: { enabled: false, header: 'x-preview' } },
            secrets: { source: 'preview-scoped', forks: 'deny' },
            lifecycle: { expiry: { mode: 'absolute', hours: 72 }, destroyOn: ['closed', 'merged'], graceMinutes: 0, extendable: false, maxAgeHours: 24 * 7 },
            limits: { maxConcurrent: 5, perAuthor: 2, onLimit: 'reject', dailyBudget: null },
            dependencies: [{ dependencyId: '*', rules: [], otherwise: { kind: 'own', data: { mode: 'clone', copyOnWrite: true, anonymize: true, maxSizeGb: 20 } } }],
        }),
    },
    {
        id: 'slots',
        name: 'A few shared slots',
        summary: 'A fixed pool of slots (qa-1, qa-2, qa-3) that changes claim and release, for services too heavy to run one per pull request.',
        apply: (baseline) => ({
            ...basePolicy(baseline),
            enabled: true,
            instance: { mode: 'slot', slots: ['qa-1', 'qa-2', 'qa-3'], skipWhenUnchanged: false, watchPaths: [], replicas: 2, sleepAfterMinutes: null },
            limits: { maxConcurrent: 3, perAuthor: 1, onLimit: 'queue', dailyBudget: null },
        }),
    },
    {
        id: 'release-train',
        name: 'Per target branch',
        summary: 'Changes into main are cut from staging; changes into release branches are cut from the release environment.',
        apply: (baseline) => ({
            ...basePolicy(baseline),
            enabled: true,
            baseline: [{ name: 'Release branches', when: when('baseBranch', 'glob', 'release/*'), environmentId: baseline ?? '' }],
            exclude: all(when('draft', 'is', true)),
        }),
    },
]

/** Defaults for what a service lets other previews do with it, by what the service is. */
export function defaultProvides(kind: 'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job', stateful: boolean): PreviewProvides {
    if (kind === 'database' || stateful) {
        return {
            peer: false,
            own: true,
            shared: [
                { environmentKind: 'staging', access: ['read-only', 'namespaced'] },
                { environmentKind: 'development', access: ['read-only', 'read-write', 'namespaced'] },
            ],
            namespaceBy: 'schema',
        }
    }
    if (kind === 'worker' || kind === 'job') {
        return { peer: true, own: true, shared: [{ environmentKind: 'staging', access: ['read-only'] }], namespaceBy: 'prefix' }
    }
    return {
        peer: true,
        own: true,
        shared: [
            { environmentKind: 'staging', access: ['read-only', 'read-write'] },
            { environmentKind: 'development', access: ['read-only', 'read-write'] },
            { environmentKind: 'production', access: [] },
        ],
        namespaceBy: null,
    }
}

