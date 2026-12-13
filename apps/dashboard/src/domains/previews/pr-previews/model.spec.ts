import { describe, expect, it } from 'vitest'

import type {
    PreviewStatusState,
    PullRequestPreview,
} from '@deployer/bff-contracts/modules/previews'

import {
    canTeardownPreview,
    checkStateLabel,
    checkStateTone,
    deploymentHref,
    isExpired,
    prLabel,
    previewStatusLabel,
    previewStatusTone,
    refusalLabel,
    ttlLabel,
} from './model'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')

const preview = {
    id: 'p1',
    status: 'ready',
    ttlAt: '2026-12-13T15:00:00.000Z',
    deploymentId: 'd1',
    repositoryFullName: 'acme/api',
    pullRequestNumber: 42,
} satisfies Pick<
    PullRequestPreview,
    | 'id'
    | 'status'
    | 'ttlAt'
    | 'deploymentId'
    | 'repositoryFullName'
    | 'pullRequestNumber'
>

describe('the preview state vocabulary', () => {
    it('maps each lifecycle status to one tone and one word', () => {
        expect(previewStatusTone('ready')).toBe('live')
        expect(previewStatusTone('provisioning')).toBe('motion')
        expect(previewStatusTone('queued')).toBe('motion')
        expect(previewStatusTone('destroying')).toBe('motion')
        expect(previewStatusTone('failed')).toBe('fault')
        expect(previewStatusTone('destroyed')).toBe('idle')
        expect(previewStatusTone('skipped')).toBe('idle')
        expect(previewStatusLabel('provisioning')).toBe('Setting up')
        expect(previewStatusLabel('skipped')).toBe('Skipped')
    })

    it('maps each published check state to one tone and one word', () => {
        const states: PreviewStatusState[] = [
            'queued',
            'in_progress',
            'success',
            'failure',
            'error',
        ]
        expect(states.map(checkStateTone)).toEqual([
            'motion',
            'motion',
            'live',
            'fault',
            'fault',
        ])
        expect(states.map(checkStateLabel)).toEqual([
            'Queued',
            'In progress',
            'Passed',
            'Failed',
            'Error',
        ])
    })
})

describe('the provider refusal vocabulary', () => {
    it('translates the three typed refusals', () => {
        expect(refusalLabel('provider_not_connected')).toBe(
            'Provider not connected'
        )
        expect(refusalLabel('provider_unauthorized')).toBe(
            'Provider refused the credential'
        )
        expect(refusalLabel('provider_unsupported')).toBe(
            'Provider cannot post this check'
        )
    })

    it('keeps an untyped reason as the server wrote it', () => {
        expect(refusalLabel('missing checks:write scope')).toBe(
            'missing checks:write scope'
        )
        expect(refusalLabel(null)).toBeNull()
        expect(refusalLabel('   ')).toBeNull()
    })
})

describe('the preview clock', () => {
    it('is expired only while the preview is still meant to be up', () => {
        expect(isExpired(preview, NOW)).toBe(false)
        expect(
            isExpired({ ...preview, ttlAt: '2026-12-13T11:00:00.000Z' }, NOW)
        ).toBe(true)
        expect(
            isExpired(
                {
                    ...preview,
                    status: 'destroyed',
                    ttlAt: '2026-12-13T11:00:00.000Z',
                },
                NOW
            )
        ).toBe(false)
        expect(isExpired({ ...preview, ttlAt: null }, NOW)).toBe(false)
    })

    it('says when it expires, in the unit a person reads', () => {
        expect(ttlLabel(preview, NOW)).toBe('Expires in 3 h')
        expect(
            ttlLabel({ ...preview, ttlAt: '2026-12-13T12:00:30.000Z' }, NOW)
        ).toBe('Expires in 1 min')
        expect(
            ttlLabel({ ...preview, ttlAt: '2026-12-11T12:00:00.000Z' }, NOW)
        ).toBe('Expired 2 d ago')
        expect(ttlLabel({ ...preview, ttlAt: null }, NOW)).toBe('No expiry')
        expect(
            ttlLabel(
                {
                    ...preview,
                    status: 'destroyed',
                    ttlAt: '2026-12-14T15:00:00.000Z',
                },
                NOW
            )
        ).toBe('No lifetime left')
    })
})

describe('the manual teardown', () => {
    it('is offered only while a teardown can still change something', () => {
        const states: PullRequestPreview['status'][] = [
            'queued',
            'provisioning',
            'ready',
            'failed',
            'destroying',
            'destroyed',
            'skipped',
        ]
        expect(states.map(canTeardownPreview)).toEqual([
            true,
            true,
            true,
            true,
            false,
            false,
            true,
        ])
    })
})

describe('the preview identity', () => {
    it('links the deployment only when fleet recorded one', () => {
        expect(deploymentHref(preview)).toBe('/releases/d1')
        expect(deploymentHref({ ...preview, deploymentId: null })).toBeNull()
    })

    it('names the pull request with its repository', () => {
        expect(prLabel(preview)).toBe('acme/api#42')
    })
})
