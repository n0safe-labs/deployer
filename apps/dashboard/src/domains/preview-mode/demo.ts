import { when } from './condition'
import { basePolicy, defaultProvides } from './defaults'
import { applyPlan, planEvent, type ApplyOptions } from './plan'
import { ALWAYS } from './types'

import type { EnvRef, PreviewContext, PreviewPolicy, PreviewState, ServiceRef } from './types'

/**
 * A small company's preview setup, built by running the REAL planner and wiring functions over a
 * realistic set of policies. It is both the specs' fixture and the sample the Preview screens
 * show until a backend holds real policies.
 *
 *   web      a storefront. Previews only when the change touches it; uses the api preview of the
 *            same change if there is one, otherwise staging's api.
 *   api      the API. Cut from staging, or from `release` for release branches. A change labelled
 *            `migration` gets its own anonymised copy of the database; any other change uses a
 *            schema of its own inside staging's. Payments use staging's sandbox, mail goes to a
 *            stub.
 *   worker   background jobs. Consumers are namespaced so a preview never takes a real job.
 *   db       a stateful database that previews can only share through a schema, or copy.
 *   cache    shared cache, namespaced by key prefix.
 *   payments an external-facing service that allows previews to use staging only.
 */

export const DEMO_ENVIRONMENTS: EnvRef[] = [
    { id: 'prod', name: 'production', kind: 'production' },
    { id: 'staging', name: 'staging', kind: 'staging' },
    { id: 'release', name: 'staging-release', kind: 'staging' },
    { id: 'dev', name: 'development', kind: 'development' },
]

function service(
    id: string,
    name: string,
    kind: ServiceRef['kind'],
    dependsOn: string[],
    environmentIds: string[],
    preview: PreviewPolicy | null,
    stateful = false
): ServiceRef {
    return { id, name, kind, dependsOn, environmentIds, stateful, preview, provides: defaultProvides(kind, stateful) }
}

export function demoPolicies(): { web: PreviewPolicy; api: PreviewPolicy; worker: PreviewPolicy } {
    const web: PreviewPolicy = {
        ...basePolicy('staging'),
        enabled: true,
        instance: { mode: 'dedicated', slots: [], skipWhenUnchanged: true, watchPaths: ['apps/web/**', 'packages/ui/**'], replicas: 1, sleepAfterMinutes: 30 },
        traffic: { urlPattern: 'pr-{pr}.{service}.{domain}', protection: 'none', noIndex: true, headerRouting: { enabled: true, header: 'x-preview' } },
        dependencies: [
            {
                dependencyId: 'api',
                rules: [],
                // Use the api preview of the same change; without one, staging's api with full access.
                otherwise: { kind: 'peer', fallback: { kind: 'baseline', access: 'read-write', namespace: null } },
            },
            { dependencyId: '*', rules: [], otherwise: { kind: 'baseline', access: 'read-only', namespace: null } },
        ],
    }
    const api: PreviewPolicy = {
        ...basePolicy('staging'),
        enabled: true,
        instance: { mode: 'dedicated', slots: [], skipWhenUnchanged: true, watchPaths: ['apps/api/**', 'packages/contracts/**', 'db/migrations/**'], replicas: 1, sleepAfterMinutes: 30 },
        baseline: [{ name: 'Release branches use the release environment', when: when('baseBranch', 'glob', 'release/*'), environmentId: 'release' }],
        dependencies: [
            {
                dependencyId: 'db',
                rules: [
                    { name: 'A migration gets its own anonymised copy', when: when('label', 'is', 'migration'), use: { kind: 'own', data: { mode: 'clone', copyOnWrite: true, anonymize: true, maxSizeGb: 10 } } },
                ],
                otherwise: { kind: 'baseline', access: 'namespaced', namespace: 'schema' },
            },
            { dependencyId: 'cache', rules: [], otherwise: { kind: 'baseline', access: 'namespaced', namespace: 'prefix' } },
            { dependencyId: 'payments', rules: [], otherwise: { kind: 'baseline', access: 'read-write', namespace: null } },
            { dependencyId: 'mailer', rules: [], otherwise: { kind: 'stub', stubId: 'mail-catcher' } },
            { dependencyId: '*', rules: [], otherwise: { kind: 'baseline', access: 'read-only', namespace: null } },
        ],
    }
    const worker: PreviewPolicy = {
        ...basePolicy('staging'),
        enabled: true,
        triggers: [
            { id: 't-label', name: 'The preview label is added', on: ['pr_labeled', 'pr_updated'], when: when('label', 'is', 'preview-worker'), action: 'create' },
            { id: 't-close', name: 'A pull request ends', on: ['pr_closed', 'pr_merged'], when: ALWAYS, action: 'destroy' },
        ],
        instance: { mode: 'dedicated', slots: [], skipWhenUnchanged: true, watchPaths: ['apps/worker/**'], replicas: 1, sleepAfterMinutes: null },
        jobs: { schedulers: 'off', consumers: 'namespaced', webhooks: 'off' },
        dependencies: [
            { dependencyId: 'db', rules: [], otherwise: { kind: 'baseline', access: 'namespaced', namespace: 'schema' } },
            { dependencyId: 'cache', rules: [], otherwise: { kind: 'baseline', access: 'namespaced', namespace: 'prefix' } },
        ],
    }
    return { web, api, worker }
}

export function demoServices(): ServiceRef[] {
    const { web, api, worker } = demoPolicies()
    return [
        service('web', 'web', 'app', ['api', 'cache'], ['prod', 'staging', 'release'], web),
        service('api', 'api', 'app', ['db', 'cache', 'payments', 'mailer'], ['prod', 'staging', 'release'], api),
        service('worker', 'worker', 'worker', ['db', 'cache'], ['prod', 'staging'], worker),
        service('db', 'db', 'database', [], ['prod', 'staging', 'release', 'dev'], null, true),
        service('cache', 'cache', 'database', [], ['prod', 'staging', 'release'], null),
        service('payments', 'payments', 'app', [], ['prod', 'staging'], null),
        service('mailer', 'mailer', 'tool', [], ['staging'], null),
    ]
}

export function emptyState(projectId = 'storefront'): PreviewState {
    return { projectId, environments: DEMO_ENVIRONMENTS, services: demoServices(), deployments: [], groups: [], slots: {} }
}

export function contextFor(overrides: Partial<PreviewContext> = {}): PreviewContext {
    return {
        event: 'pr_opened',
        repo: 'acme/storefront',
        branch: 'feature/checkout',
        baseBranch: 'main',
        commit: 'a1b2c3d4e5f6',
        prNumber: 412,
        title: 'Rework checkout',
        author: 'ada',
        teams: ['web'],
        labels: [],
        draft: false,
        fork: false,
        changedPaths: [],
        comment: null,
        linkedRefs: [],
        now: '2026-11-25T12:00:00.000Z',
        ...overrides,
    }
}

export const DEMO_OPTIONS: ApplyOptions = { baseDomain: 'shop.acme.dev', projectName: 'Storefront' }

/** The state after three pull requests: a backend change with a migration, a full-stack change, and a draft that was ignored. */
export function demoState(projectId = 'storefront'): PreviewState {
    let state = emptyState(projectId)
    const run = (ctx: PreviewContext) => {
        state = applyPlan(state, planEvent(state, ctx), ctx, DEMO_OPTIONS)
    }
    run(contextFor({ prNumber: 412, branch: 'feature/orders-v2', title: 'Orders v2', labels: ['migration'], changedPaths: ['apps/api/src/orders.ts', 'db/migrations/0042.sql'], commit: '412aaaa1111' }))
    run(contextFor({ prNumber: 418, branch: 'feature/checkout', title: 'Rework checkout', author: 'grace', changedPaths: ['apps/web/src/checkout.tsx', 'apps/api/src/cart.ts'], commit: '418bbbb2222', now: '2026-11-25T13:00:00.000Z' }))
    run(contextFor({ prNumber: 420, branch: 'wip/spike', title: 'Spike', draft: true, changedPaths: ['apps/web/x.ts'], commit: '420cccc3333' }))
    return state
}

