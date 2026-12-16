import { describe, expect, it } from 'vitest'

import type {
    PreviewStatusState,
    PullRequestPreview,
} from '@deployer/bff-contracts/modules/previews'

import {
    actionRefusalLabel,
    canApprove,
    canExtendPreview,
    canRedeployPreview,
    canRetryPreview,
    canTeardownPreview,
    checkStateLabel,
    checkStateTone,
    deploymentHref,
    isAwaitingApproval,
    isExpired,
    parseLinkConfigLines,
    prLabel,
    previewAccessEnforcedLabel,
    previewAccessModeLabel,
    previewAccessStatusLabel,
    previewAccessStatusTone,
    previewApprovalStatusLabel,
    previewApprovalStatusTone,
    previewDependencyBindingModeLabel,
    previewDependencyBindingSeedLabel,
    previewDependencyBindingTarget,
    previewLinkConfigSummary,
    previewOperatorActionLabel,
    previewOperatorOutcomeLabel,
    previewOperatorOutcomeTone,
    previewSecretBindingValueLabel,
    previewSecretSourceLabel,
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

    it('names the provider when the refusal has one', () => {
        expect(refusalLabel('provider_not_connected', 'bitbucket')).toBe(
            'Bitbucket not connected'
        )
        expect(refusalLabel('provider_unauthorized', 'gitea')).toBe(
            'Gitea refused the credential'
        )
        expect(refusalLabel('provider_unsupported', 'gitlab')).toBe(
            'GitLab cannot post this check'
        )
        expect(refusalLabel('provider_not_connected', 'github')).toBe(
            'GitHub not connected'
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

describe('operator action availability', () => {
    const states: PullRequestPreview['status'][] = [
        'queued',
        'provisioning',
        'ready',
        'failed',
        'destroying',
        'destroyed',
        'skipped',
    ]

    it('offers retry and redeploy while the preview can still change', () => {
        expect(states.map(canRetryPreview)).toEqual([
            true,
            true,
            true,
            true,
            false,
            false,
            true,
        ])
        expect(states.map(canRedeployPreview)).toEqual([
            true,
            true,
            true,
            true,
            false,
            false,
            true,
        ])
    })

    it('offers extend only while there is a lifetime to extend', () => {
        expect(states.map(canExtendPreview)).toEqual([
            true,
            true,
            true,
            true,
            false,
            false,
            false,
        ])
    })

    it('recognises a queued preview awaiting approval', () => {
        expect(
            isAwaitingApproval({
                status: 'queued',
                statusDetail: 'awaiting_approval',
            })
        ).toBe(true)
        expect(
            isAwaitingApproval({ status: 'ready', statusDetail: 'ready' })
        ).toBe(false)
    })
})

describe('the approval and access vocabulary', () => {
    it('labels and tones each approval status', () => {
        expect(
            (['pending', 'approved', 'rejected', 'withdrawn'] as const).map(
                previewApprovalStatusLabel
            )
        ).toEqual(['Pending', 'Approved', 'Rejected', 'Withdrawn'])
        expect(previewApprovalStatusTone('pending')).toBe('motion')
        expect(previewApprovalStatusTone('approved')).toBe('live')
        expect(previewApprovalStatusTone('rejected')).toBe('fault')
        expect(previewApprovalStatusTone('withdrawn')).toBe('idle')
    })

    it('only offers a decision on a pending approval', () => {
        expect(canApprove({ status: 'pending' })).toBe(true)
        expect(canApprove({ status: 'approved' })).toBe(false)
        expect(canApprove({ status: 'rejected' })).toBe(false)
        expect(canApprove({ status: 'withdrawn' })).toBe(false)
    })

    it('labels access modes, statuses and enforcement', () => {
        expect(previewAccessModeLabel('none')).toBe('Open to anyone')
        expect(previewAccessModeLabel('sign-in')).toBe('People who sign in')
        expect(previewAccessModeLabel('token')).toBe('People with a link token')
        expect(previewAccessStatusLabel('active')).toBe('Active')
        expect(previewAccessStatusLabel('pending')).toBe('Pending')
        expect(previewAccessStatusLabel('refused')).toBe('Refused')
        expect(previewAccessStatusTone('active')).toBe('live')
        expect(previewAccessStatusTone('pending')).toBe('motion')
        expect(previewAccessStatusTone('refused')).toBe('fault')
        expect(previewAccessEnforcedLabel({ enforced: true })).toBe('Enforced')
        expect(previewAccessEnforcedLabel({ enforced: false })).toBe(
            'Not enforced'
        )
    })
})

describe('the operator ledger vocabulary', () => {
    it('labels actions and outcomes', () => {
        expect(
            (
                [
                    'trigger',
                    'retry',
                    'redeploy',
                    'extend',
                    'teardown',
                    'approve',
                    'reject',
                ] as const
            ).map(previewOperatorActionLabel)
        ).toEqual([
            'Trigger',
            'Retry',
            'Redeploy',
            'Extend',
            'Delete',
            'Approve',
            'Reject',
        ])
        expect(previewOperatorOutcomeLabel('succeeded')).toBe('Succeeded')
        expect(previewOperatorOutcomeLabel('refused')).toBe('Refused')
        expect(previewOperatorOutcomeLabel('failed')).toBe('Failed')
        expect(previewOperatorOutcomeTone('succeeded')).toBe('live')
        expect(previewOperatorOutcomeTone('refused')).toBe('idle')
        expect(previewOperatorOutcomeTone('failed')).toBe('fault')
    })

    it('maps action refusals and keeps unknown reasons verbatim', () => {
        expect(actionRefusalLabel('pending_approval')).toBe(
            'Waiting for approval'
        )
        expect(actionRefusalLabel('approval_rejected')).toBe(
            'Rejected by an approver'
        )
        expect(actionRefusalLabel('previews_disabled')).toBe(
            'Preview mode is off for this service'
        )
        expect(actionRefusalLabel('preview_protection_refused')).toBe(
            'Preview protection refused this preview'
        )
        expect(actionRefusalLabel('custom_reason')).toBe('custom_reason')
        expect(actionRefusalLabel(null)).toBeNull()
        expect(actionRefusalLabel('  ')).toBeNull()
    })
})

describe('binding vocabulary and link config parsing', () => {
    it('labels secret sources, dependency modes and seeds', () => {
        expect(previewSecretSourceLabel('literal')).toBe('Literal value')
        expect(previewSecretSourceLabel('environment-variable')).toBe(
            'Environment variable'
        )
        expect(previewSecretSourceLabel('platform-secret')).toBe(
            'Platform secret'
        )
        expect(previewDependencyBindingModeLabel('shared')).toBe('Shared')
        expect(previewDependencyBindingModeLabel('external')).toBe('External')
        expect(previewDependencyBindingSeedLabel('none')).toBe('None')
        expect(previewDependencyBindingSeedLabel('latest-backup')).toBe(
            'Latest backup'
        )
    })

    it('summarises binding targets and secret values', () => {
        expect(
            previewDependencyBindingTarget({
                dependencyServiceId: 'svc-1',
                externalUrl: null,
                mode: 'isolated',
            })
        ).toBe('svc-1')
        expect(
            previewDependencyBindingTarget({
                dependencyServiceId: null,
                externalUrl: 'https://example.com',
                mode: 'external',
            })
        ).toBe('https://example.com')
        expect(
            previewLinkConfigSummary({
                linkConfig: { HOST: 'db', PORT: '5432' },
            })
        ).toBe('HOST=db, PORT=5432')
        expect(previewLinkConfigSummary({ linkConfig: {} })).toBeNull()
        expect(
            previewSecretBindingValueLabel({
                source: 'literal',
                hasValue: true,
                secretRef: null,
            })
        ).toBe('Stored (write-only)')
        expect(
            previewSecretBindingValueLabel({
                source: 'literal',
                hasValue: false,
                secretRef: null,
            })
        ).toBe('Missing')
        expect(
            previewSecretBindingValueLabel({
                source: 'environment-variable',
                hasValue: false,
                secretRef: 'DATABASE_URL',
            })
        ).toBe('DATABASE_URL')
    })

    it('parses KEY=value lines and reports the first invalid line', () => {
        expect(
            parseLinkConfigLines(
                '# comment\n\nHOST=database\nURL=https://a?x=1\nEMPTY=\n'
            )
        ).toEqual({
            config: {
                HOST: 'database',
                URL: 'https://a?x=1',
                EMPTY: '',
            },
            error: null,
        })
        expect(parseLinkConfigLines('  ')).toEqual({
            config: {},
            error: null,
        })
        expect(parseLinkConfigLines('HOST db')).toEqual({
            config: {},
            error: 'Line 1 must use KEY=value',
        })
        expect(parseLinkConfigLines('HOST=db\n1BAD=value')).toEqual({
            config: {},
            error: 'Line 2 has an invalid key: 1BAD',
        })
    })
})
