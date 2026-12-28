import { describe, expect, it } from 'vitest'

import { DockerNotFound, DockerUnavailable } from '@deployer/docker'

import {
    describeDockerFailure,
    isDockerNotFound,
    sanitizeFailureCause,
} from './errors'

describe('Docker failure classification', () => {
    it('detects DockerNotFound by instance and by tag, and rejects other failures', () => {
        expect(isDockerNotFound(new DockerNotFound({ resource: 'svc' }))).toBe(
            true
        )
        expect(isDockerNotFound({ _tag: 'DockerNotFound' })).toBe(true)
        expect(
            isDockerNotFound(new DockerUnavailable({ reason: 'engine down' }))
        ).toBe(false)
        expect(isDockerNotFound(new Error('boom'))).toBe(false)
    })

    it('sanitizes, bounds and collapses a failure cause without leaking DSNs or secrets', () => {
        const raw = new Error(
            `connect   postgres://user:supersecret@db:5432/app password=hunter2 token=tok secret=s3 authorization: Bearer abc\n${'x'.repeat(500)}`
        )
        const sanitized = sanitizeFailureCause(raw)

        expect(sanitized).toContain('postgres://***@db:5432/app')
        expect(sanitized).toContain('password=***')
        expect(sanitized).toContain('token=***')
        expect(sanitized).toContain('secret=***')
        expect(sanitized).toContain('authorization=***')
        expect(sanitized).not.toContain('supersecret')
        expect(sanitized).not.toContain('hunter2')
        expect(sanitized).not.toContain('Bearer abc')
        expect(sanitized).not.toContain('\n')
        expect(sanitized.length).toBeLessThanOrEqual(300)
    })

    it('describes other Docker failures as an unavailable engine with a sanitized cause', () => {
        const described = describeDockerFailure(
            new DockerUnavailable({
                reason: 'Failed to inspect: postgres://u:pw@host/db password=secret',
            })
        )
        expect(described).toContain('Docker engine unavailable:')
        expect(described).not.toContain('pw@')
        expect(described).not.toContain('password=secret')
    })
})
