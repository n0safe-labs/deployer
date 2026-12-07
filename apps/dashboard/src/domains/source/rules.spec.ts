import { describe, expect, it } from 'vitest'

import { emptySource } from './model'
import {
    cronProblem,
    defaultReleasePolicy,
    describeReleasePolicy,
    newRule,
    newWebhook,
    releaseModesFor,
    releasePolicyProblems,
    withReleasePolicy,
} from './rules'

const GIT = {
    ...emptySource('github'),
    location: 'acme/api',
    refType: 'branch' as const,
    ref: 'main',
}

describe('release policy', () => {
    it('starts from what the source already says', () => {
        const policy = defaultReleasePolicy(GIT)
        expect(policy.mode).toBe('push')
        expect(policy.branch).toBe('main')
        expect(policy.rules).toHaveLength(1)
        expect(releasePolicyProblems(policy, GIT)).toEqual([])
    })

    it('asks for the branch a push rule watches', () => {
        const policy = defaultReleasePolicy(GIT)
        expect(
            releasePolicyProblems({ ...policy, branch: '' }, GIT)
        ).toHaveLength(1)
    })

    it('offers no branch trigger to an image source', () => {
        const modes = releaseModesFor(emptySource('docker-hub')).map(
            (entry) => entry.value
        )
        expect(modes).not.toContain('push')
        expect(modes).not.toContain('tag')
        expect(modes).toContain('image')
    })

    it('validates a schedule instead of accepting any text', () => {
        expect(cronProblem('0 3 * * *')).toBeNull()
        expect(cronProblem('0 3 * *')).not.toBeNull()
        expect(cronProblem('nope')).not.toBeNull()
    })

    it('needs a secret for every webhook release', () => {
        const policy = {
            ...defaultReleasePolicy(GIT),
            mode: 'webhook' as const,
        }
        expect(releasePolicyProblems(policy, GIT).length).toBeGreaterThan(0)
        const withHook = {
            ...policy,
            webhooks: [
                {
                    id: 'h',
                    name: 'ci',
                    secret: 'secret123',
                    events: ['push' as const],
                    ref: '',
                    enabled: true,
                },
            ],
        }
        expect(releasePolicyProblems(withHook, GIT)).toEqual([])
    })

    it('needs a branch on a rule that matches pushes', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const rule = { ...newRule(GIT), name: 'main', branch: '' }
        expect(
            releasePolicyProblems({ ...policy, rules: [rule] }, GIT).length
        ).toBeGreaterThan(0)
    })

    it('keeps the legacy trigger in step with the mode', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'tag' as const }
        expect(withReleasePolicy(GIT, policy).trigger).toBe('tag')
        expect(describeReleasePolicy(policy, GIT)).toContain('tag')
    })

    it('only lets a pull request start a preview, and names the environment', () => {
        const policy = {
            ...defaultReleasePolicy(GIT),
            mode: 'rules' as const,
            fallback: 'skip' as const,
        }
        const preview = {
            ...newRule(GIT),
            name: 'preview',
            event: 'pull_request' as const,
            branch: 'feature/*',
            baseBranch: 'main',
            action: 'preview' as const,
            environment: 'preview',
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [preview] }, GIT, {
                environments: ['preview'],
            })
        ).toEqual([])
        expect(
            releasePolicyProblems(
                { ...policy, rules: [{ ...preview, event: 'push' }] },
                GIT,
                { environments: ['preview'] }
            ).some((problem) => problem.includes('only a pull request'))
        ).toBe(true)
        expect(
            releasePolicyProblems(
                { ...policy, rules: [{ ...preview, environment: '' }] },
                GIT
            ).some((problem) => problem.includes('preview environment'))
        ).toBe(true)
    })

    it('makes a webhook rule name a declared webhook', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const hook = { ...newWebhook(), name: 'ci', secret: 'secret123' }
        const rule = {
            ...newRule(GIT),
            name: 'ci call',
            event: 'webhook' as const,
            hookId: hook.id,
        }
        expect(
            releasePolicyProblems(
                { ...policy, webhooks: [hook], rules: [rule] },
                GIT
            )
        ).toEqual([])
        expect(
            releasePolicyProblems(
                {
                    ...policy,
                    webhooks: [hook],
                    rules: [{ ...rule, hookId: null }],
                },
                GIT
            ).some((problem) => problem.includes('must name the webhook'))
        ).toBe(true)
    })

    it('rejects duplicate names, bad windows and impossible environments', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const one = { ...newRule(GIT), name: 'same', branch: 'main' }
        const two = {
            ...newRule(GIT),
            name: 'SAME',
            branch: 'main',
            event: 'push' as const,
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [one, two] }, GIT).some(
                (problem) => problem.includes('two rules')
            )
        ).toBe(true)
        const window = {
            id: 'w',
            name: 'freeze',
            days: [9],
            from: '25:00',
            to: '09:00',
            timezone: 'UTC',
            action: 'block' as const,
        }
        expect(
            releasePolicyProblems({ ...policy, windows: [window] }, GIT).some(
                (problem) => problem.includes('window')
            )
        ).toBe(true)
        const rule = {
            ...newRule(GIT),
            name: 'prod',
            branch: 'main',
            environment: 'production',
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [rule] }, GIT, {
                environments: ['staging'],
            }).some((problem) => problem.includes('not placed in'))
        ).toBe(true)
    })

    it('bounds cron fields instead of accepting any text', () => {
        expect(cronProblem('0 3 * * *')).toBeNull()
        expect(cronProblem('0 3 * * MON-FRI')).toBeNull()
        expect(cronProblem('99 3 * * *')).not.toBeNull()
        expect(cronProblem('*/0 3 * * *')).not.toBeNull()
        expect(cronProblem('0 3 * * * *')).not.toBeNull()
    })
})
