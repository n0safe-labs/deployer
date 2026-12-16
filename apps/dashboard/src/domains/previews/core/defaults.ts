import { any, when } from './condition'
import { ALWAYS } from './types'

import type { PreviewPolicy, PreviewProvides } from './types'

/**
 * Starting points. A policy that has never been written still has safe defaults, so the editor
 * can show what will happen and the simulator can explain it: previews only start from a pull
 * request, drafts are excluded, dependencies are read-only, and secrets are preview-scoped.
 */

export const PREVIEW_ON_PR = [
    {
        id: 't-open',
        name: 'A pull request is opened or updated',
        on: ['pr_opened', 'pr_updated', 'pr_ready'],
        when: ALWAYS,
        action: 'create',
    },
    {
        id: 't-close',
        name: 'A pull request ends',
        on: ['pr_closed', 'pr_merged'],
        when: ALWAYS,
        action: 'destroy',
    },
] as const

export function defaultTriggers(): PreviewPolicy['triggers'] {
    return PREVIEW_ON_PR.map((rule) => ({ ...rule, on: [...rule.on] }))
}

export function basePolicy(
    baselineEnvironmentId: string | null
): PreviewPolicy {
    return {
        enabled: false,
        triggers: defaultTriggers(),
        exclude: any(
            when('draft', 'is', true),
            when('label', 'is', 'no-preview')
        ),
        approval: { required: false, unless: null },
        instance: {
            mode: 'dedicated',
            slots: [],
            skipWhenUnchanged: false,
            watchPaths: [],
            replicas: 1,
            sleepAfterMinutes: 30,
        },
        baseline: [],
        defaultBaselineId: baselineEnvironmentId,
        dependencies: [
            {
                dependencyId: '*',
                rules: [],
                otherwise: {
                    kind: 'baseline',
                    access: 'read-only',
                    namespace: null,
                },
            },
        ],
        traffic: {
            urlPattern: 'pr-{pr}.{service}.{domain}',
            protection: 'none',
            noIndex: true,
            headerRouting: { enabled: false, header: 'x-preview' },
        },
        lifecycle: {
            expiry: { mode: 'until-closed' },
            destroyOn: ['closed', 'merged'],
            graceMinutes: 10,
            extendable: true,
            maxAgeHours: 24 * 14,
        },
        limits: {
            maxConcurrent: 10,
            perAuthor: null,
            onLimit: 'reject',
            dailyBudget: null,
        },
        group: { by: 'pr', labelPrefix: 'group:' },
        jobs: {
            schedulers: 'off',
            consumers: 'namespaced',
            webhooks: 'rewrite',
        },
        secrets: {
            source: 'preview-scoped',
            forks: 'no-secrets',
            inheritance: { mode: 'none', allowKeys: [] },
            classification: {},
        },
        notify: { comment: true, statusCheck: true, includeWiring: true },
    }
}

/** A group's starting document: safe for every kind of service below it. */
export function defaultGroupProvides(): PreviewProvides {
    return {
        peer: false,
        own: true,
        shared: [
            { environmentKind: 'staging', access: ['read-only'] },
            { environmentKind: 'development', access: ['read-only'] },
            { environmentKind: 'production', access: [] },
        ],
        namespaceBy: null,
    }
}

/** Defaults for what a service lets other previews do with it, by what the service is. */
export function defaultProvides(
    kind: 'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job',
    stateful: boolean
): PreviewProvides {
    if (kind === 'database' || stateful) {
        return {
            peer: false,
            own: true,
            shared: [
                {
                    environmentKind: 'staging',
                    access: ['read-only', 'namespaced'],
                },
                {
                    environmentKind: 'development',
                    access: ['read-only', 'read-write', 'namespaced'],
                },
            ],
            namespaceBy: 'schema',
        }
    }
    if (kind === 'worker' || kind === 'job') {
        return {
            peer: true,
            own: true,
            shared: [{ environmentKind: 'staging', access: ['read-only'] }],
            namespaceBy: 'prefix',
        }
    }
    return {
        peer: true,
        own: true,
        shared: [
            { environmentKind: 'staging', access: ['read-only', 'read-write'] },
            {
                environmentKind: 'development',
                access: ['read-only', 'read-write'],
            },
            { environmentKind: 'production', access: [] },
        ],
        namespaceBy: null,
    }
}
