import { describe, expect, it } from 'vitest'

import {
    accessReviewFingerprint,
    approvalFingerprint,
    deploymentFailureFingerprint,
    incidentFingerprint,
    nodeSilenceFingerprint,
    serviceDownFingerprint,
} from './attention-fingerprints'

describe('attention fingerprints', () => {
    it('embeds the evidence generation so a new run is a new row', () => {
        expect(deploymentFailureFingerprint('svc-1', 'run-1')).toBe(
            'deployment:svc-1:failed:run-1'
        )
        expect(deploymentFailureFingerprint('svc-1', 'run-2')).not.toBe(
            deploymentFailureFingerprint('svc-1', 'run-1')
        )
    })

    it('reopens an access review only when the remaining decision count moves', () => {
        expect(accessReviewFingerprint('campaign-1', 4)).toBe(
            'access_review:campaign-1:4'
        )
        expect(accessReviewFingerprint('campaign-1', 3)).not.toBe(
            accessReviewFingerprint('campaign-1', 4)
        )
    })

    it('keeps the legacy approval and node spellings the derivation emits', () => {
        expect(approvalFingerprint('a-1', 1, 2)).toBe('approval:a-1:1/2')
        expect(nodeSilenceFingerprint('n1', '2026-12-08T10:00:00.000Z')).toBe(
            'node:n1:silent:2026-12-08T10:00:00.000Z'
        )
    })

    it('uses the outage instant as the incident and service-down generation', () => {
        expect(incidentFingerprint('service:svc@1765000000000')).toBe(
            'incident:service:svc@1765000000000'
        )
        expect(
            serviceDownFingerprint('svc-1', '2026-12-08T10:00:00.000Z')
        ).toBe('service:svc-1:down:2026-12-08T10:00:00.000Z')
    })
})
