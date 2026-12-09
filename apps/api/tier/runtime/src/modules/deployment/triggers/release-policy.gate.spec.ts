import { describe, expect, it } from 'vitest'

import {
    evaluateDeploymentAttemptPolicy,
    evaluatePushPolicy,
    evaluateReleaseRules,
    evaluateTagPolicy,
    releasePatternMatches,
} from './release-policy.gate'

const rule = (over: Record<string, unknown> = {}) => ({
    id: 'rule-1',
    name: 'Rule one',
    enabled: true,
    event: 'push',
    branch: '',
    tag: '',
    paths: [],
    excludePaths: [],
    requireAllPaths: false,
    action: 'deploy',
    environment: '',
    ...over,
})

describe('releasePatternMatches', () => {
    it('treats an empty pattern as every value and * as spanning /', () => {
        expect(releasePatternMatches('', 'main')).toBe(true)
        expect(releasePatternMatches('*', 'release/v1')).toBe(true)
        expect(releasePatternMatches('release/*', 'release/v1')).toBe(true)
        expect(releasePatternMatches('v?', 'v1')).toBe(true)
        expect(releasePatternMatches('v[0-9]', 'v1')).toBe(false)
        expect(releasePatternMatches('regex:^v\\d+$', 'v12')).toBe(true)
    })
})

describe('evaluatePushPolicy', () => {
    it('keeps legacy services deployable (no releaseMode)', () => {
        expect(
            evaluatePushPolicy({ providerConfig: {}, branch: 'main' })
        ).toEqual({
            allowed: true,
            action: 'deploy',
            environment: null,
            ruleId: null,
        })
        expect(
            evaluatePushPolicy({ providerConfig: null, branch: 'any' })
        ).toMatchObject({ allowed: true })
    })

    it('refuses every branch push in manual mode', () => {
        const decision = evaluatePushPolicy({
            providerConfig: { releaseMode: 'manual' },
            branch: 'main',
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'release_mode_manual',
        })
    })

    it('matches the configured branch glob and treats empty as any branch', () => {
        const policy = { releaseMode: 'push', releaseBranch: 'release/*' }
        expect(
            evaluatePushPolicy({ providerConfig: policy, branch: 'release/v1' })
        ).toMatchObject({ allowed: true })
        expect(
            evaluatePushPolicy({ providerConfig: policy, branch: 'main' })
        ).toMatchObject({
            allowed: false,
            code: 'release_branch_mismatch',
        })
        expect(
            evaluatePushPolicy({
                providerConfig: { releaseMode: 'push', releaseBranch: '' },
                branch: 'anything',
            })
        ).toMatchObject({ allowed: true })
    })

    it('refuses a push in tag/rules-neutral modes', () => {
        for (const releaseMode of ['tag', 'image', 'webhook', 'schedule']) {
            expect(
                evaluatePushPolicy({
                    providerConfig: { releaseMode },
                    branch: 'main',
                })
            ).toMatchObject({
                allowed: false,
                code: 'release_event_not_watched',
            })
        }
    })

    it('refuses an unknown stored mode instead of deploying through it', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: { releaseMode: 'sometimes' },
                branch: 'main',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_mode_unknown',
        })
    })

    it('lets a matching push rule narrow the mode with an environment', () => {
        const decision = evaluatePushPolicy({
            providerConfig: {
                releaseMode: 'push',
                releaseBranch: 'main',
                releaseRules: [
                    rule({
                        branch: 'ma*',
                        environment: 'production',
                    }),
                ],
            },
            branch: 'main',
        })
        expect(decision).toEqual({
            allowed: true,
            action: 'deploy',
            environment: 'production',
            ruleId: 'rule-1',
        })
    })

    it('refuses when a matching push rule says skip', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: {
                    releaseMode: 'push',
                    releaseBranch: 'main',
                    releaseRules: [
                        rule({ action: 'skip', name: 'Freeze main' }),
                    ],
                },
                branch: 'main',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_rule_skip',
            reason: "Release rule 'Freeze main' skips this push.",
        })
    })
})

describe('evaluateTagPolicy', () => {
    it('keeps the legacy tag/release patterns', () => {
        expect(
            evaluateTagPolicy({
                providerConfig: { tagPattern: 'v*' },
                tag: 'v1.2.3',
                releaseName: 'Stable',
            })
        ).toMatchObject({ allowed: true })
        expect(
            evaluateTagPolicy({
                providerConfig: { tagPattern: 'v*' },
                tag: 'nightly-1',
                releaseName: 'nightly-1',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_tag_mismatch',
        })
        expect(
            evaluateTagPolicy({
                providerConfig: {
                    tagPattern: 'v*',
                    releasePattern: 'Stable *',
                },
                tag: 'v1.2.3',
                releaseName: 'Beta',
                event: 'release',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_tag_mismatch',
        })
        // A tag push has no release name to gate.
        expect(
            evaluateTagPolicy({
                providerConfig: {
                    tagPattern: 'v*',
                    releasePattern: 'Stable *',
                },
                tag: 'v1.2.3',
                releaseName: 'v1.2.3',
            })
        ).toMatchObject({ allowed: true })
    })

    it('refuses every tag and release in manual mode', () => {
        expect(
            evaluateTagPolicy({
                providerConfig: { releaseMode: 'manual' },
                tag: 'v1.0.0',
                releaseName: 'v1.0.0',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_mode_manual',
        })
    })

    it('matches the configured tag glob in tag mode', () => {
        const policy = { releaseMode: 'tag', releaseTag: 'v*' }
        expect(
            evaluateTagPolicy({
                providerConfig: policy,
                tag: 'v2.0.0',
                releaseName: 'v2.0.0',
            })
        ).toMatchObject({ allowed: true })
        expect(
            evaluateTagPolicy({
                providerConfig: policy,
                tag: 'nightly',
                releaseName: 'nightly',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_tag_mismatch',
        })
    })

    it('refuses a tag in push mode and a push in tag mode', () => {
        expect(
            evaluateTagPolicy({
                providerConfig: { releaseMode: 'push', releaseBranch: 'main' },
                tag: 'v1',
                releaseName: 'v1',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_event_not_watched',
        })
        expect(
            evaluatePushPolicy({
                providerConfig: { releaseMode: 'tag', releaseTag: 'v*' },
                branch: 'main',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_event_not_watched',
        })
    })
})

describe('evaluateReleaseRules', () => {
    const base = {
        releaseMode: 'rules',
        releaseFallback: 'skip',
    }

    it('uses the first matching enabled rule in array order', () => {
        const decision = evaluatePushPolicy({
            providerConfig: {
                ...base,
                releaseRules: [
                    rule({
                        id: 'disabled',
                        name: 'Disabled',
                        enabled: false,
                        action: 'skip',
                    }),
                    rule({
                        id: 'first',
                        name: 'First',
                        branch: 'main',
                        environment: 'staging',
                    }),
                    rule({
                        id: 'second',
                        name: 'Second',
                        branch: '*',
                        environment: 'production',
                        action: 'skip',
                    }),
                ],
            },
            branch: 'main',
        })
        expect(decision).toEqual({
            allowed: true,
            action: 'deploy',
            environment: 'staging',
            ruleId: 'first',
        })
    })

    it('refuses a matched preview rule honestly', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: {
                    ...base,
                    releaseRules: [
                        rule({ action: 'preview', name: 'Preview' }),
                    ],
                },
                branch: 'main',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_preview_not_mapped',
        })
    })

    it('falls back to deploy when no rule matches and fallback says deploy', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: {
                    releaseMode: 'rules',
                    releaseFallback: 'deploy',
                    releaseRules: [rule({ branch: 'release/*' })],
                },
                branch: 'main',
            })
        ).toMatchObject({ allowed: true, ruleId: null })
    })

    it('refuses when no rule matches and fallback says skip', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: {
                    ...base,
                    releaseRules: [rule({ branch: 'release/*' })],
                },
                branch: 'main',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_no_rule_matched',
        })
    })

    it('applies paths, excludePaths and requireAllPaths', () => {
        const providerConfig = {
            ...base,
            releaseRules: [
                rule({
                    branch: 'main',
                    paths: ['apps/web/**', 'packages/ui/**'],
                    requireAllPaths: true,
                }),
            ],
        }
        expect(
            evaluatePushPolicy({
                providerConfig,
                branch: 'main',
                changedFiles: ['apps/web/src/page.tsx'],
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_no_rule_matched',
        })
        expect(
            evaluatePushPolicy({
                providerConfig,
                branch: 'main',
                changedFiles: [
                    'apps/web/src/page.tsx',
                    'packages/ui/src/button.tsx',
                ],
            })
        ).toMatchObject({ allowed: true })

        expect(
            evaluatePushPolicy({
                providerConfig: {
                    ...base,
                    releaseRules: [
                        rule({
                            branch: 'main',
                            paths: ['apps/web/**'],
                            excludePaths: ['apps/web/docs/**'],
                        }),
                    ],
                },
                branch: 'main',
                changedFiles: ['apps/web/docs/readme.md'],
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_no_rule_matched',
        })
    })

    it('does not drop a push when the payload carries no file list', () => {
        expect(
            evaluatePushPolicy({
                providerConfig: {
                    ...base,
                    releaseRules: [
                        rule({ branch: 'main', paths: ['apps/**'] }),
                    ],
                },
                branch: 'main',
                changedFiles: null,
            })
        ).toMatchObject({ allowed: true })
    })

    it('evaluates tag rules for a tag event and release rules for a release', () => {
        const providerConfig = {
            releaseMode: 'rules',
            releaseFallback: 'skip',
            releaseRules: [
                rule({
                    id: 'tag-rule',
                    name: 'Tag',
                    event: 'tag',
                    tag: 'v*',
                    environment: 'production',
                }),
                rule({
                    id: 'release-rule',
                    name: 'Release',
                    event: 'release',
                    tag: 'v*',
                }),
            ],
        }
        expect(
            evaluateTagPolicy({
                providerConfig,
                tag: 'v1.0.0',
                releaseName: 'v1.0.0',
                event: 'tag',
            })
        ).toMatchObject({ allowed: true, ruleId: 'tag-rule' })
        expect(
            evaluateTagPolicy({
                providerConfig,
                tag: 'v1.0.0',
                releaseName: 'Stable 1',
                event: 'release',
            })
        ).toMatchObject({ allowed: true, ruleId: 'release-rule' })
        expect(
            evaluateReleaseRules({
                providerConfig,
                event: 'tag',
                tag: 'nightly',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_no_rule_matched',
        })
    })
})

describe('evaluateDeploymentAttemptPolicy', () => {
    it('allows a person to deploy manually in every mode', () => {
        for (const releaseMode of [
            'manual',
            'push',
            'tag',
            'image',
            'rules',
            'webhook',
            'schedule',
        ]) {
            expect(
                evaluateDeploymentAttemptPolicy({
                    origin: 'manual',
                    providerConfig: { releaseMode },
                })
            ).toMatchObject({ allowed: true })
        }
    })

    it('refuses an automatic attempt under a manual policy', () => {
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'event',
                providerConfig: { releaseMode: 'manual' },
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_mode_manual',
        })
    })

    it('allows event attempts in the git modes (the source checked the selector)', () => {
        for (const releaseMode of ['push', 'tag', 'rules']) {
            expect(
                evaluateDeploymentAttemptPolicy({
                    origin: 'event',
                    providerConfig: { releaseMode },
                })
            ).toMatchObject({ allowed: true })
        }
    })

    it('allows an image auto-update in image mode but keeps manual mode shut', () => {
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'auto-update',
                providerConfig: { releaseMode: 'image' },
            })
        ).toMatchObject({ allowed: true })
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'auto-update',
                providerConfig: { releaseMode: 'manual' },
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_mode_manual',
        })
    })

    it('allows a schedule dispatch only when the trigger source is schedule', () => {
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'event',
                providerConfig: { releaseMode: 'schedule' },
                sourceId: 'schedule',
            })
        ).toMatchObject({ allowed: true })
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'event',
                providerConfig: { releaseMode: 'schedule' },
                sourceId: 'github-push',
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_event_not_watched',
        })
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'event',
                providerConfig: { releaseMode: 'schedule' },
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_event_not_watched',
        })
    })

    it('reads releases.mode from settings when the provider config is legacy', () => {
        expect(
            evaluateDeploymentAttemptPolicy({
                origin: 'event',
                providerConfig: { tagPattern: 'v*' },
                settings: { 'releases.mode': 'manual' },
            })
        ).toMatchObject({
            allowed: false,
            code: 'release_mode_manual',
        })
    })
})
