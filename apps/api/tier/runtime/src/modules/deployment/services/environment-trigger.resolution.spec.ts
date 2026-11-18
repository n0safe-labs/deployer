import { describe, expect, it } from 'vitest'

import {
    branchPatternMatches,
    resolveTriggeredEnvironment,
    type TriggeredEnvironment,
} from './environment-trigger.resolution'

const environment = (
    name: string,
    trigger: TriggeredEnvironment['trigger'],
    kind = 'preview'
): TriggeredEnvironment => ({ name, kind, trigger })

describe('PROJ-072 environment trigger resolution', () => {
    it('matches an exact branch and a wildcard branch', () => {
        expect(branchPatternMatches('main', 'main')).toBe(true)
        expect(branchPatternMatches('main', 'mainline')).toBe(false)
        expect(branchPatternMatches('feat/*', 'feat/login')).toBe(true)
        expect(branchPatternMatches('feat/*', 'fix/login')).toBe(false)
        expect(branchPatternMatches('  ', 'main')).toBe(false)
    })

    it('maps a push branch to the environment whose branch trigger matches', () => {
        const environments = [
            environment('staging', {
                source: 'branch',
                sourceBranch: 'develop',
                destroyOnMerge: false,
            }),
            environment('feature-login', {
                source: 'branch',
                sourceBranch: 'feat/login',
                destroyOnMerge: false,
            }),
        ]

        expect(
            resolveTriggeredEnvironment(environments, {
                source: 'branch',
                branch: 'feat/login',
            })
        ).toBe('feature-login')
        expect(
            resolveTriggeredEnvironment(environments, {
                source: 'branch',
                branch: 'main',
            })
        ).toBeNull()
    })

    it('prefers the exact pattern over a wildcard that also matches', () => {
        const environments = [
            environment('all-features', {
                source: 'branch',
                sourceBranch: 'feat/*',
                destroyOnMerge: false,
            }),
            environment('feature-main', {
                source: 'branch',
                sourceBranch: 'feat/main',
                destroyOnMerge: false,
            }),
        ]

        expect(
            resolveTriggeredEnvironment(environments, {
                source: 'branch',
                branch: 'feat/main',
            })
        ).toBe('feature-main')
    })

    it('selects the pull-request environment for a PR preview', () => {
        const environments = [
            environment('preview', {
                source: 'pull-request',
                destroyOnMerge: true,
            }),
            environment('qa', {
                source: 'branch',
                sourceBranch: 'main',
                destroyOnMerge: false,
            }),
        ]

        expect(
            resolveTriggeredEnvironment(environments, {
                source: 'pull-request',
            })
        ).toBe('preview')
    })

    it('never resolves from a manual trigger', () => {
        const environments = [
            environment('scratch', { source: 'manual', destroyOnMerge: false }),
        ]

        expect(
            resolveTriggeredEnvironment(environments, { source: 'manual' })
        ).toBeNull()
    })
})
