import { describe, expect, it } from 'vitest'

import {
    defaultReleasePolicy,
    manifestReleasePolicySchema,
    normalizeReleasePolicy,
    releaseCronProblem,
    releaseLifecycleCommands,
    releasePolicyProblems,
    releasePolicySchema,
    toReleasePolicyManifest,
    toReleasePolicyView,
} from './release-policy'

describe('release policy', () => {
    it('derives a push policy from a branch source', () => {
        const policy = defaultReleasePolicy({
            branch: 'main',
            trigger: 'push',
        })
        expect(policy.mode).toBe('push')
        expect(policy.branch).toBe('main')
        expect(policy.rules[0]?.event).toBe('push')
        expect(releasePolicyProblems(policy)).toEqual([])
    })

    it('derives a tag policy and validates its pattern', () => {
        const policy = defaultReleasePolicy({ trigger: 'tag' })
        expect(policy.mode).toBe('tag')
        expect(policy.tag).toBe('v*')

        const broken = releasePolicySchema.parse({ ...policy, tag: '' })
        expect(releasePolicyProblems(broken)).toContain(
            'The release policy: a tag deployment needs the tag pattern to watch.'
        )
    })

    it('refuses a schedule that is not five valid fields', () => {
        expect(releaseCronProblem('0 3 * * *')).toBeNull()
        expect(releaseCronProblem('0 3 * *')).not.toBeNull()
        expect(releaseCronProblem('0 90 * * *')).not.toBeNull()

        const policy = releasePolicySchema.parse({
            mode: 'schedule',
            schedule: '0 90 * * *',
        })
        expect(releasePolicyProblems(policy).join(' ')).toContain('hour')
    })

    it('redacts webhook secrets in the view', () => {
        const policy = releasePolicySchema.parse({
            webhooks: [
                {
                    id: 'hook_1',
                    name: 'CI',
                    secret: 'super-secret',
                    events: ['push'],
                },
            ],
        })
        const view = toReleasePolicyView(policy)
        expect(view.webhooks[0]).toEqual({
            id: 'hook_1',
            name: 'CI',
            events: ['push'],
            ref: '',
            enabled: true,
            secretSet: true,
        })
        expect(JSON.stringify(view)).not.toContain('super-secret')

        const manifest = toReleasePolicyManifest(policy)
        expect(manifestReleasePolicySchema.safeParse(manifest).success).toBe(
            true
        )
        expect(JSON.stringify(manifest)).not.toContain('super-secret')
        expect(JSON.stringify(manifest)).not.toContain('secretSet')
    })

    it('maps the hook scripts onto the runtime lifecycle commands', () => {
        const policy = releasePolicySchema.parse({
            scripts: {
                before: ' bun run migrate ',
                after: '',
                onFailure: 'echo failed',
            },
        })
        expect(releaseLifecycleCommands(policy)).toEqual({
            preDeployCommand: 'bun run migrate',
            postDeployCommand: null,
        })
    })

    it('normalises a stored document and rejects a broken one', () => {
        expect(
            normalizeReleasePolicy({ mode: 'push', branch: 'main' })
        ).toMatchObject({
            mode: 'push',
            branch: 'main',
            concurrency: 'queue',
        })
        expect(normalizeReleasePolicy({ mode: 'not-a-mode' })).toBeNull()
    })
})
