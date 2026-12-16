import { describe, expect, it } from 'vitest'

import type { ReleasePolicy } from '@/domains/source/models/rules'

import {
    isReleasePolicyConflict,
    releasePolicySaveBody,
    releasePolicySourceOf,
} from './release-policy-settings-model'

const basePolicy: ReleasePolicy = {
    mode: 'push',
    branch: 'main',
    tag: '',
    schedule: '0 3 * * *',
    timezone: 'UTC',
    catchUp: 'skip',
    rules: [],
    fallback: 'skip',
    webhooks: [],
    scripts: { before: '', after: '', onFailure: '' },
    windows: [],
    concurrency: 'queue',
    approvalsRequired: 1,
    requireApproval: false,
    rollback: {
        enabled: true,
        strategy: 'previous-release',
        automatic: false,
        maxAttempts: 1,
    },
}

describe('release policy settings helpers', () => {
    it('builds a minimal source that exposes the policy mode', () => {
        expect(releasePolicySourceOf(basePolicy).ref).toBe('main')
        const image = releasePolicySourceOf({ ...basePolicy, mode: 'image' })
        expect(image.provider).toBe('ghcr')
    })

    it('sends the version that was read as expectedVersion', () => {
        const body = releasePolicySaveBody(
            {
                ...basePolicy,
                concurrency: 'cancel',
                rollback: {
                    enabled: true,
                    strategy: 'previous-release',
                    automatic: false,
                    maxAttempts: 2,
                },
            },
            7
        )
        expect(body.expectedVersion).toBe(7)
        expect(body.concurrency).toBe('cancel')
        expect(body.rollback?.maxAttempts).toBe(2)
    })

    it('recognises the server version-conflict refusal', () => {
        expect(
            isReleasePolicyConflict(
                new Error(
                    'The release policy changed since it was read (expected version 3, stored 4). Reload and edit again.'
                )
            )
        ).toBe(true)
        expect(isReleasePolicyConflict(new Error('network down'))).toBe(false)
    })
})
