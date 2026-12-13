import { describe, expect, it } from 'vitest'

import {
    evaluateComposeReviewGate,
    serviceComposeConfigHash,
} from './compose-review.gate'

const composeConfig = {
    builderId: 'docker_compose',
    builderConfig: { composeFile: 'deploy/compose.yml' },
} as const

const reviewedRow = {
    fingerprint: 'aaaaaaaa',
    reviewedFingerprint: 'aaaaaaaa',
    serviceConfigHash: serviceComposeConfigHash(composeConfig),
    pendingFingerprint: null,
}

describe('compose review gate', () => {
    it('allows a service that is not a compose service and has no row', () => {
        expect(
            evaluateComposeReviewGate({
                jobType: 'deploy',
                builderId: 'dockerfile',
                builderConfig: { dockerfilePath: 'Dockerfile' },
                row: null,
            })
        ).toEqual({ allowed: true })
    })

    it('allows a reviewed compose service whose configuration still matches', () => {
        expect(
            evaluateComposeReviewGate({
                jobType: 'deploy',
                ...composeConfig,
                row: reviewedRow,
            })
        ).toEqual({ allowed: true })
    })

    it('allows a rollback even with no review and a required compose file', () => {
        expect(
            evaluateComposeReviewGate({
                jobType: 'rollback',
                builderId: 'docker_compose',
                builderConfig: {
                    composeFile: 'deploy/compose.yml',
                    composeReviewRequired: true,
                },
                row: null,
            })
        ).toEqual({ allowed: true })
    })

    it('refuses a pending change even when the last read matches the baseline', () => {
        const decision = evaluateComposeReviewGate({
            jobType: 'deploy',
            ...composeConfig,
            row: { ...reviewedRow, pendingFingerprint: 'bbbbbbbb' },
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain('waiting')
    })

    it('refuses when the configuration hash differs from the review', () => {
        const decision = evaluateComposeReviewGate({
            jobType: 'retry',
            builderId: 'docker_compose',
            builderConfig: {
                composeFile: 'deploy/other-compose.yml',
                profiles: ['prod'],
            },
            row: reviewedRow,
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain(
            'different compose configuration'
        )
    })

    it('refuses when composeReviewRequired is set without a row', () => {
        const decision = evaluateComposeReviewGate({
            jobType: 'deploy',
            builderId: 'dockerfile',
            builderConfig: { composeReviewRequired: true },
            row: null,
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain('requires')
    })

    it('refuses a compose build that never recorded a review', () => {
        const decision = evaluateComposeReviewGate({
            jobType: 'cascade',
            ...composeConfig,
            row: null,
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain(
            'no compose review'
        )
    })

    it('refuses a row whose last read does not match its baseline', () => {
        const decision = evaluateComposeReviewGate({
            jobType: 'deploy',
            ...composeConfig,
            row: { ...reviewedRow, fingerprint: 'cccccccc' },
        })
        expect(decision.allowed).toBe(false)
        expect(!decision.allowed && decision.reason).toContain('does not match')
    })

    it('does not block a service that stopped being a compose service', () => {
        // The old row stays (a review is history), but the current builder is a
        // plain Dockerfile: an unrelated configuration change must not wedge it.
        expect(
            evaluateComposeReviewGate({
                jobType: 'deploy',
                builderId: 'dockerfile',
                builderConfig: { dockerfilePath: 'Dockerfile' },
                row: { ...reviewedRow, serviceConfigHash: 'stale000' },
            })
        ).toEqual({ allowed: true })
    })

    it('treats profiles as part of the reviewed configuration', () => {
        const hash = serviceComposeConfigHash({
            builderId: 'docker_compose',
            builderConfig: {
                composeFile: 'deploy/compose.yml',
                profiles: ['prod', 'web'],
            },
        })
        // Shared vector with svc-project's `serviceComposeConfigHash` spec.
        expect(hash).toBe('d093a2f9')
    })
})
