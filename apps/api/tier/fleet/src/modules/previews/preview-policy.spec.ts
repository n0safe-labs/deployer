import { describe, expect, it } from 'vitest'

import {
    applyPreviewUrlPattern,
    evaluatePreviewTriggerRules,
    previewPolicyProblems,
    previewPolicyTtlAt,
    resolvePreviewPolicy,
} from '@deployer/runtime-contracts'

const when = (
    field: string,
    op: string,
    value?: string | boolean | number | string[]
) => ({ type: 'match', field, op, value })

describe('preview policy resolution (F05)', () => {
    it('defaults to enabled previews with safe defaults and 30 days', () => {
        const policy = resolvePreviewPolicy({})
        expect(policy).toMatchObject({
            enabled: true,
            source: 'default',
            baseline: 'auto',
            ttl: null,
            ttlHours: 720,
            autoCleanupDays: 30,
            maxConcurrent: 10,
            maxPreviews: 10,
            protection: 'none',
            approval: false,
            dependencies: 'read-only',
            secrets: 'preview-scoped',
            triggers: null,
            provides: null,
        })
        expect(previewPolicyProblems(policy)).toEqual([])
    })

    it('reads group settings over legacy and clamps bounds', () => {
        const policy = resolvePreviewPolicy({
            groupSettings: {
                'previews.enabled': false,
                'previews.baseline': 'production',
                'previews.ttl': '6h',
                'previews.maxConcurrent': 500,
                'previews.urlPattern': 'pr-{number}.{domain}',
                'previews.protection': 'sign-in',
                'previews.approval': true,
                'previews.dependencies': 'read-write',
                'previews.secrets': 'inherit-baseline',
                'previews.triggers': JSON.stringify([
                    {
                        id: 'x',
                        name: 'only feature',
                        on: ['pr_opened'],
                        when: when('branch', 'glob', 'feature/*'),
                        action: 'create',
                    },
                ]),
                'previews.provides': JSON.stringify({
                    peer: true,
                    own: true,
                    shared: [],
                    namespaceBy: null,
                }),
            },
            legacyProjectSettings: {
                autoCleanupDays: 5,
                maxPreviewEnvironments: 3,
            },
        })
        expect(policy).toMatchObject({
            enabled: false,
            source: 'group',
            baseline: 'production',
            ttl: '6h',
            ttlHours: 6,
            autoCleanupDays: 1,
            maxConcurrent: 100,
            maxPreviews: 100,
            protection: 'sign-in',
            approval: true,
            dependencies: 'read-write',
            secrets: 'inherit-baseline',
        })
        expect(policy.triggers).toHaveLength(1)
        expect(policy.provides).toMatchObject({ peer: true, own: true })
        expect(previewPolicyProblems(policy)).toEqual([
            'preview_policy_production_write_refused',
            'preview_policy_production_secrets_refused',
        ])
    })

    it('uses legacy settings with source legacy and supports merged ttl', () => {
        const legacy = resolvePreviewPolicy({
            legacyProjectSettings: {
                autoCleanupDays: 10,
                maxPreviewEnvironments: 4,
            },
        })
        expect(legacy).toMatchObject({
            source: 'legacy',
            ttl: null,
            ttlHours: 240,
            autoCleanupDays: 10,
            maxConcurrent: 4,
            maxPreviews: 4,
        })
        const merged = resolvePreviewPolicy({
            groupSettings: { 'previews.ttl': 'merged' },
        })
        expect(merged.ttl).toBe('merged')
        expect(merged.ttlHours).toBeNull()
        expect(previewPolicyTtlAt(merged, new Date(0))).toBeNull()
        expect(
            previewPolicyTtlAt(
                resolvePreviewPolicy({
                    groupSettings: { 'previews.ttl': '24h' },
                }),
                new Date(0)
            )?.toISOString()
        ).toBe('1970-01-02T00:00:00.000Z')
    })

    it('reports malformed trigger/provides documents from raw settings', () => {
        const policy = resolvePreviewPolicy({
            groupSettings: {
                'previews.urlPattern': 'no-tokens.example.com',
                'previews.triggers': '{bad',
                'previews.provides': '{"peer":true}',
            },
        })
        expect(policy.triggers).toBeNull()
        expect(policy.provides).toBeNull()
        expect(
            previewPolicyProblems(policy, {
                groupSettings: {
                    'previews.triggers': '{bad',
                    'previews.provides': '{"peer":true}',
                },
            })
        ).toEqual([
            'preview_policy_url_pattern_invalid',
            'preview_policy_triggers_invalid',
            'preview_policy_provides_invalid',
        ])
    })

    it('resolves explicit secret inheritance/classification and reports malformed documents', () => {
        const policy = resolvePreviewPolicy({
            groupSettings: {
                'previews.secrets': 'inherit-baseline',
                'previews.secretInheritance': JSON.stringify({
                    mode: 'allow-list',
                    allowKeys: ['DATABASE_URL'],
                }),
                'previews.secretClassification': JSON.stringify({
                    DATABASE_URL: 'secret',
                    PUBLIC_URL: 'non-secret',
                }),
            },
        })
        expect(policy.secretInheritance).toEqual({
            mode: 'allow-list',
            allowKeys: ['DATABASE_URL'],
        })
        expect(policy.secretClassification).toEqual({
            DATABASE_URL: 'secret',
            PUBLIC_URL: 'non-secret',
        })
        expect(resolvePreviewPolicy({}).secretInheritance).toEqual({
            mode: 'none',
            allowKeys: [],
        })
        expect(
            resolvePreviewPolicy({
                groupSettings: { 'previews.secrets': 'inherit-baseline' },
            }).secretInheritance
        ).toEqual({ mode: 'all', allowKeys: [] })
        const malformed = resolvePreviewPolicy({
            groupSettings: {
                'previews.secretInheritance': '{"mode":"bogus"}',
                'previews.secretClassification': '{"KEY":"plaintext"}',
            },
        })
        expect(
            previewPolicyProblems(malformed, {
                groupSettings: {
                    'previews.secretInheritance': '{"mode":"bogus"}',
                    'previews.secretClassification': '{"KEY":"plaintext"}',
                },
            })
        ).toEqual([
            'preview_policy_secret_inheritance_invalid',
            'preview_policy_secret_classification_invalid',
        ])
        expect(
            previewPolicyProblems(
                resolvePreviewPolicy({
                    groupSettings: {
                        'previews.baseline': 'production',
                        'previews.secretInheritance': JSON.stringify({
                            mode: 'allow-list',
                            allowKeys: ['DATABASE_URL'],
                        }),
                    },
                })
            )
        ).toEqual(['preview_policy_production_secrets_refused'])
    })

    it('validates malformed extended trigger rules', () => {
        const invalid = (when: Record<string, unknown>) =>
            previewPolicyProblems(
                resolvePreviewPolicy({
                    groupSettings: {
                        'previews.triggers': JSON.stringify([
                            {
                                id: 'x',
                                name: 'x',
                                on: ['pr_opened'],
                                action: 'create',
                                when,
                            },
                        ]),
                    },
                }),
                {
                    groupSettings: {
                        'previews.triggers': JSON.stringify([
                            {
                                id: 'x',
                                name: 'x',
                                on: ['pr_opened'],
                                action: 'create',
                                when,
                            },
                        ]),
                    },
                }
            )
        expect(
            invalid({ type: 'match', field: 'labels', op: 'is', value: true })
        ).toContain('preview_policy_triggers_invalid')
        expect(
            invalid({ type: 'match', field: 'paths', op: 'in', value: [] })
        ).toContain('preview_policy_triggers_invalid')
        expect(
            invalid({
                type: 'match',
                field: 'comments',
                op: 'regex',
                value: '[',
            })
        ).toContain('preview_policy_triggers_invalid')
        expect(
            invalid({
                type: 'match',
                field: 'title',
                op: 'contains',
                value: 'x',
            })
        ).toEqual([])
    })
})

describe('evaluatePreviewTriggerRules (F05)', () => {
    const createRule = {
        id: 't-open',
        name: 'PR opened',
        on: ['pr_opened', 'pr_updated'],
        action: 'create',
        when: {
            type: 'all',
            of: [
                when('branch', 'glob', 'feature/*'),
                when('fork', 'is_not', true),
                { type: 'any', of: [when('draft', 'is', false)] },
            ],
        },
    }

    it('matches empty rules and matching rules, refuses non-matches', () => {
        const input = {
            event: 'pr_opened' as const,
            branch: 'feature/x',
            draft: false,
            fork: false,
            action: 'create' as const,
        }
        expect(evaluatePreviewTriggerRules([], input)).toEqual({
            matched: true,
            reason: null,
        })
        expect(evaluatePreviewTriggerRules([createRule], input)).toEqual({
            matched: true,
            reason: null,
        })
        expect(
            evaluatePreviewTriggerRules([createRule], {
                ...input,
                branch: 'main',
            })
        ).toEqual({
            matched: false,
            reason: 'preview_policy_trigger_not_matched',
        })
        expect(
            evaluatePreviewTriggerRules([createRule], {
                ...input,
                event: 'pr_closed',
            }).matched
        ).toBe(false)
    })

    it('returns invalid for malformed rules/conditions and unknown fields false', () => {
        const input = {
            event: 'pr_opened' as const,
            branch: 'feature/x',
            action: 'create' as const,
        }
        expect(
            evaluatePreviewTriggerRules([{ on: ['pr_opened'] }], input)
        ).toEqual({
            matched: false,
            reason: 'preview_policy_triggers_invalid',
        })
        expect(
            evaluatePreviewTriggerRules(
                [
                    {
                        on: ['pr_opened'],
                        action: 'create',
                        when: when('unknownField', 'is', 'x'),
                    },
                ],
                input
            ).matched
        ).toBe(false)
        expect(
            evaluatePreviewTriggerRules(
                [
                    {
                        on: ['pr_opened'],
                        action: 'create',
                        when: when('branch', 'regex', '['),
                    },
                ],
                input
            ).reason
        ).toBe('preview_policy_triggers_invalid')
    })

    it('matches title, author, team, labels, paths and comments fields', () => {
        const input = {
            event: 'pr_labeled' as const,
            branch: 'feature/x',
            title: 'Rework checkout flow',
            author: 'grace',
            team: ['payments', 'platform'],
            labels: ['preview', 'migration'],
            paths: ['apps/api/cart.ts', 'apps/web/cart.tsx'],
            comments: ['/preview api'],
            action: 'create' as const,
        }
        const rule = (condition: unknown) => [
            {
                id: 'x',
                name: 'x',
                on: ['pr_labeled'],
                action: 'create',
                when: condition,
            },
        ]
        expect(
            evaluatePreviewTriggerRules(
                rule({
                    type: 'all',
                    of: [
                        when('title', 'contains', 'checkout'),
                        when('author', 'is', 'grace'),
                        when('team', 'in', ['payments']),
                        when('labels', 'is', 'preview'),
                        when('labels', 'is_not', 'skip'),
                        when('paths', 'glob', 'apps/api/**'),
                        when('comments', 'contains', '/preview'),
                        when('labels', 'exists'),
                    ],
                }),
                input
            )
        ).toEqual({ matched: true, reason: null })
        expect(
            evaluatePreviewTriggerRules(
                rule({
                    type: 'all',
                    of: [
                        when('labels', 'is_not', 'preview'),
                        when('paths', 'is_not', 'apps/api/**'),
                        when('comments', 'contains', '/deploy'),
                    ],
                }),
                input
            )
        ).toEqual({
            matched: false,
            reason: 'preview_policy_trigger_not_matched',
        })
        expect(
            evaluatePreviewTriggerRules(rule(when('labels', 'is', 'preview')), {
                ...input,
                labels: [],
            })
        ).toEqual({
            matched: false,
            reason: 'preview_policy_trigger_not_matched',
        })
    })

    it('supports in, contains, regex, exists and not', () => {
        const input = {
            event: 'pr_labeled' as const,
            branch: 'release/1.2',
            prNumber: 12,
            commit: 'abc123',
            repo: 'acme/app',
            action: 'create' as const,
        }
        expect(
            evaluatePreviewTriggerRules(
                [
                    {
                        on: ['pr_labeled'],
                        action: 'create',
                        when: {
                            type: 'all',
                            of: [
                                when('branch', 'regex', '^release/'),
                                when('branch', 'contains', 'RELEASE'),
                                when('repo', 'is', 'acme/app'),
                                when('prNumber', 'in', ['12', '13']),
                                {
                                    type: 'not',
                                    of: when('baseBranch', 'exists'),
                                },
                            ],
                        },
                    },
                ],
                input
            )
        ).toEqual({ matched: true, reason: null })
    })
})

describe('applyPreviewUrlPattern (F05)', () => {
    it('renders tokens sanitized to lowercase DNS labels', () => {
        expect(
            applyPreviewUrlPattern('pr-{number}.{service}.{domain}', {
                number: 42,
                service: 'Web App_1',
                branch: 'Feat/X',
                domain: 'Example.COM',
            })
        ).toBe('pr-42.web-app-1.example.com')
        expect(
            applyPreviewUrlPattern('{branch}-{number}.{domain}', {
                number: 7,
                service: 'web',
                branch: null,
                domain: 'example.com',
            })
        ).toBe('branch-7.example.com')
    })
})
