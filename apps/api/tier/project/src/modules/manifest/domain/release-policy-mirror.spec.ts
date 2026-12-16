import { describe, expect, it } from 'vitest'

import {
    defaultReleasePolicy,
    releasePolicySchema,
} from '@deployer/project-contracts'

import {
    RELEASE_POLICY_SETTING_KEYS,
    releasePolicyMirror,
} from './release-policy-mirror'

describe('releasePolicyMirror', () => {
    it('mirrors a manual policy without inventing a tag pattern', () => {
        const policy = defaultReleasePolicy()
        const mirror = releasePolicyMirror(policy)

        expect(mirror.providerConfig).toMatchObject({
            releaseMode: 'manual',
            releaseBranch: '',
            releaseTag: '',
            releaseRules: [],
            releaseFallback: 'skip',
            releaseSchedule: '0 3 * * *',
            releaseTimezone: 'UTC',
            releaseCatchUp: 'skip',
            tagPattern: null,
            releasePattern: null,
        })
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.mode]).toBe('manual')
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.concurrency]).toBe(
            'queue'
        )
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.approvals]).toBe(
            false
        )
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.approvers]).toBe(1)
    })

    it('uses the policy tag as both legacy patterns', () => {
        const policy = releasePolicySchema.parse({
            mode: 'tag',
            tag: 'v*',
        })
        const mirror = releasePolicyMirror(policy)

        expect(mirror.providerConfig.tagPattern).toBe('v*')
        expect(mirror.providerConfig.releasePattern).toBe('v*')
    })

    it('falls back to the first enabled tag/release rule', () => {
        const policy = releasePolicySchema.parse({
            mode: 'rules',
            rules: [
                {
                    id: 'push-rule',
                    name: 'push',
                    event: 'push',
                    branch: 'main',
                    tag: 'ignored-*',
                    action: 'deploy',
                },
                {
                    id: 'disabled-tag',
                    name: 'disabled tag',
                    enabled: false,
                    event: 'tag',
                    tag: 'disabled-*',
                    action: 'deploy',
                },
                {
                    id: 'release-rule',
                    name: 'release',
                    event: 'release',
                    tag: 'release-*',
                    action: 'deploy',
                },
            ],
        })
        const mirror = releasePolicyMirror(policy)

        expect(mirror.providerConfig.tagPattern).toBe('release-*')
        expect(mirror.providerConfig.releaseRules).toEqual(policy.rules)
    })

    it('keeps the hook commands trimmed, with empty scripts becoming null', () => {
        const policy = releasePolicySchema.parse({
            scripts: {
                before: '  bun run migrate  ',
                after: '   ',
                onFailure: 'ignored',
            },
        })
        const mirror = releasePolicyMirror(policy)

        expect(mirror.builderConfig).toEqual({
            preDeployCommand: 'bun run migrate',
            postDeployCommand: null,
        })
    })

    it('mirrors freeze windows, approvals and rollback for the deploy path', () => {
        const policy = releasePolicySchema.parse({
            requireApproval: true,
            approvalsRequired: 2,
            concurrency: 'cancel',
            windows: [
                {
                    id: 'freeze',
                    name: 'Friday freeze',
                    days: [5],
                    from: '17:00',
                    to: '23:59',
                    timezone: 'Europe/Paris',
                    action: 'block',
                },
            ],
            rollback: {
                enabled: false,
                strategy: 'previous-image',
                automatic: true,
                maxAttempts: 2,
            },
        })
        const mirror = releasePolicyMirror(policy)

        expect(
            JSON.parse(
                String(
                    mirror.settings[RELEASE_POLICY_SETTING_KEYS.freezeWindows]
                )
            )
        ).toEqual(policy.windows)
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.approvals]).toBe(
            true
        )
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.approvers]).toBe(2)
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.rollback]).toEqual(
            policy.rollback
        )
        expect(mirror.settings[RELEASE_POLICY_SETTING_KEYS.concurrency]).toBe(
            'cancel'
        )
    })

    it('returns plain JSON-safe data and leaves the policy untouched', () => {
        const policy = releasePolicySchema.parse({
            mode: 'push',
            branch: 'main',
            rules: [
                {
                    id: 'rule',
                    name: 'main',
                    event: 'push',
                    branch: 'main',
                    action: 'deploy',
                },
            ],
        })
        const before = structuredClone(policy)
        const mirror = releasePolicyMirror(policy)

        expect(policy).toEqual(before)
        expect(() => JSON.stringify(mirror)).not.toThrow()
        expect(mirror.providerConfig).not.toBe(policy)
    })
})
