import { describe, expect, it } from 'vitest'

import type { ReleasePreview } from '@deployer/bff-contracts'

import {
    all,
    any,
    describeCondition,
    evaluate,
    not,
    validateCondition,
    when,
} from './condition'
import { defaultTriggers } from './defaults'
import { previewStateFromTree } from './from-tree'
import { applyPlan, planEvent } from './plan'
import { allowedAccess } from './resolve'
import {
    defaultSecretInheritance,
    parseProvides,
    parseSecretClassification,
    parseSecretInheritance,
    parseTriggerRules,
    serializeProvides,
    serializeSecretClassification,
    serializeSecretInheritance,
    serializeTriggerRules,
} from './settings'

import type {
    PreviewContext,
    PreviewEvent,
    PreviewState,
    TriggerRule,
} from './types'
import type {
    EnvDeclaration,
    GroupNode,
    ServiceBinding,
    ServiceNode,
    ServicePort,
    SettingEntry,
    SettingValue,
    TreeState,
} from '../../tree/core/types'

const NOW = '2026-12-01T10:00:00.000Z'
const ROOT = 'grp:root'
const SHOP = 'grp:shop'
const WEB = 'svc:web'
const API = 'svc:api'
const DB = 'svc:db'

function setting(
    id: string,
    nodeId: string,
    key: string,
    value: SettingValue
): SettingEntry {
    return { id, nodeId, key, value, enforced: false, envKind: null }
}

function group(
    id: string,
    parentId: string | null,
    slug: string,
    name: string
): GroupNode {
    return {
        id,
        parentId,
        slug,
        name,
        description: '',
        projectId: null,
        reserved: false,
    }
}

function service(
    id: string,
    groupId: string,
    slug: string,
    name: string,
    type: string
): ServiceNode {
    return { id, groupId, slug, name, projectId: 'proj-1', type }
}

function environment(
    id: string,
    name: string,
    kind: EnvDeclaration['kind'],
    order: number
): EnvDeclaration {
    return { id, nodeId: ROOT, name, kind, order, enforced: false }
}

function port(
    id: string,
    serviceId: string,
    name: string,
    number: number
): ServicePort {
    return {
        id,
        serviceId,
        name,
        number,
        protocol: 'http',
        exposure: { kind: 'group' },
        confirmed: true,
    }
}

function binding(
    id: string,
    consumerId: string,
    providerPortId: string
): ServiceBinding {
    return {
        id,
        consumerId,
        providerPortId,
        alias: 'dep',
        envVar: null,
        consumerEnvId: null,
        providerEnvId: null,
    }
}

function tree(overrides: Partial<TreeState> = {}): TreeState {
    return {
        groups: [
            group(ROOT, null, 'acme', 'Acme'),
            group(SHOP, ROOT, 'shop', 'Shop'),
        ],
        services: [
            service(WEB, SHOP, 'web', 'web', 'application'),
            service(API, SHOP, 'api', 'api', 'application'),
            service(DB, SHOP, 'db', 'db', 'database'),
        ],
        settings: [
            setting('s-enabled', SHOP, 'previews.enabled', true),
            setting('s-baseline', SHOP, 'previews.baseline', 'staging'),
            setting('s-ttl', SHOP, 'previews.ttl', '24h'),
            setting(
                's-url',
                SHOP,
                'previews.urlPattern',
                'pr-{number}.{service}.{domain}'
            ),
            setting('s-max', SHOP, 'previews.maxConcurrent', 10),
            setting('s-protection', SHOP, 'previews.protection', 'sign-in'),
            setting('s-approval', SHOP, 'previews.approval', false),
            setting(
                's-dependencies',
                SHOP,
                'previews.dependencies',
                'read-only'
            ),
            setting('s-secrets', SHOP, 'previews.secrets', 'preview-scoped'),
            setting('s-db-off', DB, 'previews.enabled', false),
        ],
        environments: [
            environment('env-staging', 'staging', 'staging', 0),
            environment('env-production', 'production', 'production', 1),
        ],
        serviceEnvironments: {},
        blueprints: [],
        ports: [
            port('port-api', API, 'http', 3000),
            port('port-db', DB, 'postgres', 5432),
        ],
        bindings: [
            binding('b-web-api', WEB, 'port-api'),
            binding('b-api-db', API, 'port-db'),
        ],
        policies: [],
        ...overrides,
    }
}

function ctx(overrides: Partial<PreviewContext> = {}): PreviewContext {
    return {
        event: 'pr_opened',
        repo: 'acme/shop',
        branch: 'feature/checkout',
        baseBranch: 'main',
        commit: 'abcdef1234567890',
        prNumber: 42,
        title: 'Rework checkout',
        author: 'grace',
        teams: [],
        labels: [],
        draft: false,
        fork: false,
        changedPaths: [],
        comment: null,
        linkedRefs: [],
        now: NOW,
        ...overrides,
    }
}

function stateFor(
    overrides: Partial<TreeState> = {},
    existing: readonly ReleasePreview[] = []
): PreviewState {
    return previewStateFromTree(tree(overrides), { existing, now: NOW })
}

function settingWith(
    state: TreeState,
    nodeId: string,
    key: string,
    value: SettingValue
): TreeState {
    return {
        ...state,
        settings: [
            ...state.settings.filter(
                (entry) => !(entry.nodeId === nodeId && entry.key === key)
            ),
            setting(`override-${key}`, nodeId, key, value),
        ],
    }
}

function existingPreview(
    overrides: Partial<ReleasePreview> = {}
): ReleasePreview {
    return {
        id: 'rp-web-42',
        host: 'pr-42.web.shop.acme.dev',
        projectId: 'proj-1',
        projectName: 'Acme',
        serviceName: 'web',
        releaseId: 'rel-1',
        releaseStatus: 'ready',
        provisioning: 'ready',
        provisioningError: null,
        isActive: true,
        webhookTriggered: false,
        expiresAt: null,
        pullRequestUrl: 'https://github.com/acme/shop/pull/42',
        branch: 'feature/checkout',
        createdAt: '2026-11-30T09:00:00.000Z',
        ...overrides,
    }
}

describe('conditions', () => {
    const context = ctx({
        labels: ['preview', 'migration'],
        changedPaths: ['apps/api/cart.ts'],
        draft: true,
        title: 'Rework checkout',
        comment: '/preview api',
    })
    const event = (value: PreviewEvent) => ({ ...context, event: value })

    it('matches scalars, lists and booleans', () => {
        expect(evaluate(when('branch', 'glob', 'feature/*'), context)).toBe(
            true
        )
        expect(evaluate(when('branch', 'is', 'main'), context)).toBe(false)
        expect(evaluate(when('label', 'is', 'preview'), context)).toBe(true)
        expect(evaluate(when('label', 'is_not', 'missing'), context)).toBe(true)
        expect(evaluate(when('label', 'is_not', 'preview'), context)).toBe(
            false
        )
        expect(evaluate(when('path', 'glob', 'apps/api/**'), context)).toBe(
            true
        )
        expect(evaluate(when('draft', 'is', true), context)).toBe(true)
        expect(evaluate(when('draft', 'is_not', true), context)).toBe(false)
        expect(
            evaluate(
                when('event', 'in', ['pr_opened', 'pr_updated']),
                event('pr_opened')
            )
        ).toBe(true)
        expect(evaluate(when('comment', 'contains', '/preview'), context)).toBe(
            true
        )
    })

    it('treats a bad pattern as no match instead of throwing', () => {
        expect(evaluate(when('branch', 'regex', '('), context)).toBe(false)
        expect(evaluate(when('branch', 'regex', '^feature/'), context)).toBe(
            true
        )
    })

    it('combines groups and reads back as a sentence', () => {
        const condition = all(
            when('branch', 'glob', 'feature/*'),
            any(
                when('label', 'is', 'preview'),
                when('label', 'is', 'migration')
            )
        )
        expect(evaluate(condition, context)).toBe(true)
        expect(evaluate(not(when('draft', 'is', true)), context)).toBe(false)
        expect(describeCondition(when('label', 'is', 'preview'))).toBe(
            'a label is “preview”'
        )
        expect(describeCondition(when('branch', 'glob', 'release/*'))).toBe(
            'the branch matches “release/*”'
        )
        expect(describeCondition(condition)).toBe(
            'the branch matches “feature/*” and (a label is “preview” or a label is “migration”)'
        )
        expect(
            describeCondition(
                any(
                    when('draft', 'is', true),
                    when('label', 'is', 'no-preview')
                )
            )
        ).toBe('the pull request is a draft or a label is “no-preview”')
    })

    it('says what is wrong with a condition', () => {
        expect(validateCondition(when('label', 'is', ''))).toHaveLength(1)
        expect(validateCondition(when('branch', 'regex', '('))[0]).toContain(
            'not a valid pattern'
        )
        expect(validateCondition(when('draft', 'is', true))).toEqual([])
    })

    it('matches the extended trigger fields (title, author, team, labels, paths, comments)', () => {
        const extended = ctx({
            title: 'Rework checkout',
            author: 'grace',
            teams: ['payments', 'platform'],
            labels: ['preview', 'migration'],
            changedPaths: ['apps/api/cart.ts'],
            comment: '/preview api',
        })
        expect(evaluate(when('title', 'contains', 'checkout'), extended)).toBe(
            true
        )
        expect(evaluate(when('author', 'is', 'grace'), extended)).toBe(true)
        expect(evaluate(when('team', 'in', ['payments']), extended)).toBe(true)
        expect(evaluate(when('labels', 'is', 'preview'), extended)).toBe(true)
        expect(evaluate(when('paths', 'glob', 'apps/api/**'), extended)).toBe(
            true
        )
        expect(
            evaluate(when('comments', 'contains', '/preview'), extended)
        ).toBe(true)
        expect(evaluate(when('labels', 'is_not', 'preview'), extended)).toBe(
            false
        )
        expect(evaluate(when('paths', 'exists'), extended)).toBe(true)
        expect(evaluate(when('labels', 'exists'), ctx())).toBe(false)
    })
})

describe('preview trigger and secret policy documents', () => {
    it('parses trigger rules with the new fields and refuses malformed rules', () => {
        const rules: TriggerRule[] = [
            {
                id: 't1',
                name: 'Payments labels',
                on: ['pr_labeled'],
                action: 'create',
                when: {
                    type: 'all',
                    of: [
                        when('labels', 'is', 'preview'),
                        when('paths', 'glob', 'apps/**'),
                        when('title', 'contains', 'checkout'),
                        when('author', 'is_not', 'dependabot'),
                        when('team', 'in', ['payments']),
                        when('comments', 'contains', '/preview'),
                    ],
                },
            },
        ]
        expect(parseTriggerRules(serializeTriggerRules(rules))).toEqual({
            rules,
            error: null,
        })
        expect(
            parseTriggerRules(
                JSON.stringify([
                    {
                        id: 'bad',
                        name: 'bad',
                        on: ['pr_opened'],
                        action: 'create',
                        when: when('labels', 'regex', '('),
                    },
                ])
            ).error
        ).toContain('cannot read')
        expect(
            parseTriggerRules(
                JSON.stringify([
                    {
                        id: 'bad',
                        name: 'bad',
                        on: ['pr_opened'],
                        action: 'create',
                        when: {
                            type: 'match',
                            field: 'labels',
                            op: 'is',
                            value: true,
                        },
                    },
                ])
            ).error
        ).toContain('cannot read')
    })

    it('parses explicit secret inheritance and classification documents', () => {
        expect(defaultSecretInheritance('inherit-baseline')).toEqual({
            mode: 'all',
            allowKeys: [],
        })
        expect(defaultSecretInheritance('preview-scoped')).toEqual({
            mode: 'none',
            allowKeys: [],
        })
        const inheritance = {
            mode: 'allow-list' as const,
            allowKeys: ['DATABASE_URL', 'API_TOKEN'],
        }
        expect(
            parseSecretInheritance(serializeSecretInheritance(inheritance))
        ).toEqual({ inheritance, error: null })
        expect(
            parseSecretInheritance(
                JSON.stringify({ mode: 'allow-list', allowKeys: [1] })
            ).error
        ).toContain('allowKeys')
        const classification = {
            DATABASE_URL: 'secret' as const,
            PUBLIC_URL: 'non-secret' as const,
            API_TOKEN: 'sealed' as const,
        }
        expect(
            parseSecretClassification(
                serializeSecretClassification(classification)
            )
        ).toEqual({ classification, error: null })
        expect(
            parseSecretClassification(
                JSON.stringify({ API_TOKEN: 'plaintext' })
            ).error
        ).toContain('API_TOKEN')
    })
})

describe('the tree adapter', () => {
    it('reads dependencies from real bindings and settings through the tree', () => {
        const state = stateFor()
        const web = state.services.find((entry) => entry.id === WEB)
        const db = state.services.find((entry) => entry.id === DB)
        expect(web?.dependsOn).toEqual([API])
        expect(web?.preview).toMatchObject({
            enabled: true,
            defaultBaselineId: 'staging',
        })
        expect(web?.preview?.traffic).toMatchObject({
            urlPattern: 'pr-{number}.{service}.{domain}',
            protection: 'sign-in',
        })
        expect(db?.kind).toBe('database')
        expect(db?.preview?.enabled).toBe(false)
        expect(db?.provides).toMatchObject({
            peer: false,
            namespaceBy: 'schema',
        })
        expect(state.environments.map((entry) => entry.id).sort()).toEqual([
            'production',
            'staging',
        ])
    })

    it('inherits a group value and lets a service replace it', () => {
        const withoutShopTtl = tree({
            settings: tree().settings.filter(
                (entry) => entry.key !== 'previews.ttl'
            ),
        })
        const inheritedTree = {
            ...withoutShopTtl,
            settings: [
                ...withoutShopTtl.settings,
                setting('root-ttl', ROOT, 'previews.ttl', '7d'),
            ],
        }
        expect(
            previewStateFromTree(inheritedTree, { now: NOW }).services.find(
                (entry) => entry.id === WEB
            )?.preview?.lifecycle.expiry
        ).toEqual({ mode: 'absolute', hours: 168 })
        const replacedTree = {
            ...inheritedTree,
            settings: [
                ...inheritedTree.settings,
                setting('web-ttl', WEB, 'previews.ttl', '3d'),
            ],
        }
        expect(
            previewStateFromTree(replacedTree, { now: NOW }).services.find(
                (entry) => entry.id === WEB
            )?.preview?.lifecycle.expiry
        ).toEqual({ mode: 'absolute', hours: 72 })
    })

    it('holds a production-only baseline to safe mode whatever the stored values say', () => {
        const productionOnly = tree({
            environments: [
                environment('env-production', 'production', 'production', 0),
            ],
            settings: tree().settings.map((entry) =>
                entry.key === 'previews.baseline'
                    ? { ...entry, value: 'auto' }
                    : entry
            ),
        })
        const state = previewStateFromTree(
            settingWith(
                productionOnly,
                SHOP,
                'previews.dependencies',
                'read-write'
            ),
            { now: NOW }
        )
        const web = state.services.find((entry) => entry.id === WEB)
        expect(web?.preview?.defaultBaselineId).toBe('production')
        expect(web?.preview?.dependencies[0]?.otherwise).toMatchObject({
            kind: 'baseline',
            access: 'read-only',
        })
        expect(web?.preview?.secrets.source).toBe('preview-scoped')
        expect(web?.preview?.traffic.protection).toBe('sign-in')
    })
})

describe('planning', () => {
    it('creates a preview for every enabled service and skips the one that is off', () => {
        const state = stateFor()
        const plan = planEvent(state, ctx())
        expect(
            plan.map((entry) => `${entry.serviceId}:${entry.action}`).sort()
        ).toEqual([`${API}:create`, `${WEB}:create`])
        const web = plan.find((entry) => entry.serviceId === WEB)
        expect(web).toMatchObject({
            action: 'create',
            baselineEnvironmentId: 'staging',
            rule: 'A pull request is opened or updated',
        })
        expect(web?.reason).toContain('Cut from The default baseline.')
    })

    it('wires a dependency from the baseline and records the rule that decided it', () => {
        const state = stateFor()
        const plan = planEvent(state, ctx())
        const after = applyPlan(state, plan, ctx(), {
            baseDomain: 'shop.acme.dev',
            projectName: 'Acme',
        })
        const web = after.deployments.find((entry) => entry.serviceId === WEB)
        expect(web?.url).toBe('https://pr-42.web.shop.acme.dev')
        const apiWiring = web?.wiring.find(
            (entry) => entry.dependencyId === API
        )
        expect(apiWiring?.resolved).toMatchObject({
            kind: 'instance',
            serviceId: API,
            environmentId: 'staging',
            access: 'read-only',
        })
        expect(apiWiring?.chosenBy).toEqual({ type: 'default' })
        const api = after.deployments.find((entry) => entry.serviceId === API)
        const dbWiring = api?.wiring.find((entry) => entry.dependencyId === DB)
        expect(dbWiring?.resolved).toMatchObject({
            kind: 'instance',
            serviceId: DB,
            environmentId: 'staging',
            access: 'read-only',
        })
        expect(dbWiring?.health).toBe('ok')
    })

    it('degrades an access request the dependency does not allow, and denies what nothing allows', () => {
        const readOnlyDb = serializeProvides({
            peer: false,
            own: true,
            shared: [{ environmentKind: 'staging', access: ['read-only'] }],
            namespaceBy: null,
        })
        const degradedState = previewStateFromTree(
            settingWith(
                settingWith(tree(), DB, 'previews.provides', readOnlyDb),
                SHOP,
                'previews.dependencies',
                'read-write'
            ),
            { now: NOW }
        )
        const degraded = applyPlan(
            degradedState,
            planEvent(degradedState, ctx()),
            ctx(),
            { baseDomain: 'shop.acme.dev', projectName: 'Acme' }
        )
        const api = degraded.deployments.find(
            (entry) => entry.serviceId === API
        )
        expect(
            api?.wiring.find((entry) => entry.dependencyId === DB)
        ).toMatchObject({
            health: 'degraded',
            resolved: { kind: 'instance', access: 'read-only' },
        })

        const closedDb = serializeProvides({
            peer: false,
            own: true,
            shared: [{ environmentKind: 'staging', access: [] }],
            namespaceBy: null,
        })
        const deniedState = previewStateFromTree(
            settingWith(
                settingWith(tree(), DB, 'previews.provides', closedDb),
                SHOP,
                'previews.dependencies',
                'read-only'
            ),
            { now: NOW }
        )
        const denied = applyPlan(
            deniedState,
            planEvent(deniedState, ctx()),
            ctx(),
            { baseDomain: 'shop.acme.dev', projectName: 'Acme' }
        )
        const deniedApi = denied.deployments.find(
            (entry) => entry.serviceId === API
        )
        expect(
            deniedApi?.wiring.find((entry) => entry.dependencyId === DB)
        ).toMatchObject({ health: 'missing', resolved: { kind: 'denied' } })
    })

    it('uses the saved trigger rules and explains a skip when none matches', () => {
        const triggers = serializeTriggerRules([
            {
                id: 't-label',
                name: 'The preview label is added',
                on: ['pr_labeled'],
                when: when('label', 'is', 'preview'),
                action: 'create',
            },
        ])
        const state = stateFor({
            settings: [
                ...tree().settings,
                setting('shop-triggers', SHOP, 'previews.triggers', triggers),
            ],
        })
        const opened = planEvent(state, ctx({ event: 'pr_opened' }))
        expect(
            opened.every(
                (entry) =>
                    entry.action === 'skip' && entry.rule === 'No trigger'
            )
        ).toBe(true)
        const labelled = planEvent(
            state,
            ctx({ event: 'pr_labeled', labels: ['preview'] })
        )
        expect(
            labelled.every(
                (entry) =>
                    entry.action === 'create' &&
                    entry.rule === 'The preview label is added'
            )
        ).toBe(true)
        const unlabelled = planEvent(
            state,
            ctx({ event: 'pr_labeled', labels: [] })
        )
        expect(unlabelled.every((entry) => entry.action === 'skip')).toBe(true)
    })

    it('updates and destroys an existing preview instead of creating a second one', () => {
        const existing = existingPreview()
        const state = stateFor({}, [existing])
        const updated = planEvent(state, ctx({ event: 'pr_updated' }))
        expect(updated.find((entry) => entry.serviceId === WEB)).toMatchObject({
            action: 'update',
            rule: 'A pull request is opened or updated',
        })
        const merged = planEvent(state, ctx({ event: 'pr_merged' }))
        expect(merged.find((entry) => entry.serviceId === WEB)).toMatchObject({
            action: 'destroy',
            rule: 'A pull request ends',
        })
        const other = planEvent(
            state,
            ctx({ event: 'pr_opened', prNumber: 43, branch: 'feature/other' })
        )
        expect(other.find((entry) => entry.serviceId === WEB)?.action).toBe(
            'create'
        )
    })

    it('blocks a change that matches the exclusion before any trigger runs', () => {
        const plan = planEvent(stateFor(), ctx({ draft: true }))
        expect(
            plan.every(
                (entry) => entry.action === 'skip' && entry.rule === 'Exclusion'
            )
        ).toBe(true)
        expect(plan[0]?.reason).toBe(
            'Excluded: the pull request is a draft or a label is “no-preview”.'
        )
    })
})

describe('settings documents', () => {
    it('parses and serialises trigger rules', () => {
        const rules = defaultTriggers()
        const parsed = parseTriggerRules(serializeTriggerRules(rules))
        expect(parsed.error).toBeNull()
        expect(parsed.rules).toEqual(rules)
        expect(parseTriggerRules('{').error).toBe(
            'The saved trigger rules are not valid JSON.'
        )
        expect(parseTriggerRules('[{"id":"x"}]').error).toContain('has no name')
    })

    it('parses and serialises provides', () => {
        const provides = {
            peer: true,
            own: false,
            shared: [
                {
                    environmentKind: 'staging' as const,
                    access: ['read-only' as const],
                },
            ],
            namespaceBy: null,
        }
        const parsed = parseProvides(serializeProvides(provides))
        expect(parsed.error).toBeNull()
        expect(parsed.provides).toEqual(provides)
        expect(parseProvides('{"peer":true}').error).toContain('own')
        expect(parseProvides('{').error).toBe(
            'The saved provides document is not valid JSON.'
        )
    })

    it('degrades a namespaced request only when the dependency names an isolation', () => {
        const environment = {
            id: 'staging',
            name: 'staging',
            kind: 'staging' as const,
        }
        const namespaced = {
            peer: false,
            own: true,
            shared: [
                {
                    environmentKind: 'staging' as const,
                    access: ['namespaced' as const],
                },
            ],
            namespaceBy: 'schema' as const,
        }
        expect(
            allowedAccess(namespaced, environment, 'namespaced', null)
        ).toMatchObject({
            access: 'namespaced',
            namespace: 'schema',
            degraded: false,
        })
        const noNamespace = { ...namespaced, namespaceBy: null }
        expect(
            allowedAccess(noNamespace, environment, 'namespaced', null)
        ).toBeNull()
        const readOnly = {
            ...namespaced,
            shared: [
                {
                    environmentKind: 'staging' as const,
                    access: ['read-only' as const],
                },
            ],
        }
        expect(
            allowedAccess(readOnly, environment, 'read-only', null)
        ).toMatchObject({ access: 'read-only', degraded: false })
    })
})
