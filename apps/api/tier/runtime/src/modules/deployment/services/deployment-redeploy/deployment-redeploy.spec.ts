import { describe, expect, it } from 'vitest'

import {
    buildRedeploySourcePlan,
    commitLinkOf,
    type RedeploySourceDeployment,
} from './deployment-redeploy'

function deployment(
    overrides: Partial<RedeploySourceDeployment> = {}
): RedeploySourceDeployment {
    return {
        status: 'success',
        sourceType: 'github',
        sourceConfig: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/api',
            branch: 'main',
            commitSha: 'abc1234def5678',
        },
        phaseMetadata: null,
        environment: 'production',
        ...overrides,
    }
}

describe('commitLinkOf', () => {
    it('builds the provider commit page per source type', () => {
        expect(
            commitLinkOf('github', 'https://github.com/acme/api', 'abc1234')
        ).toBe('https://github.com/acme/api/commit/abc1234')
        expect(
            commitLinkOf('gitlab', 'https://gitlab.com/acme/api', 'abc1234')
        ).toBe('https://gitlab.com/acme/api/-/commit/abc1234')
        expect(
            commitLinkOf('gitea', 'https://git.acme.dev/acme/api', 'abc1234')
        ).toBe('https://git.acme.dev/acme/api/commit/abc1234')
        expect(
            commitLinkOf(
                'bitbucket',
                'https://bitbucket.org/acme/api',
                'abc1234'
            )
        ).toBe('https://bitbucket.org/acme/api/commits/abc1234')
    })

    it('strips a trailing .git and slash, and refuses unknown providers', () => {
        expect(
            commitLinkOf(
                'github',
                'https://github.com/acme/api.git/',
                'abc1234'
            )
        ).toBe('https://github.com/acme/api/commit/abc1234')
        expect(
            commitLinkOf('git', 'https://example.com/acme/api', 'abc1234')
        ).toBeNull()
        expect(commitLinkOf('github', null, 'abc1234')).toBeNull()
        expect(
            commitLinkOf('github', 'https://github.com/acme/api', '')
        ).toBeNull()
    })
})

describe('buildRedeploySourcePlan', () => {
    it('plans a git redeploy from the pinned commit', () => {
        const plan = buildRedeploySourcePlan({ deployment: deployment() })

        expect(plan.blocked).toBeNull()
        expect(plan.commit).toMatchObject({
            sha: 'abc1234def5678',
            url: 'https://github.com/acme/api/commit/abc1234def5678',
            authorName: null,
            authorKnown: false,
        })
        expect(plan.commit?.authorReason).toContain('not the commit author')
        expect(plan.reused).toContain('Source commit abc1234def5678')
        expect(plan.reused).toContain('Target environment production')
        expect(plan.reused[0]).toContain('Saved service configuration')
        expect(plan.rebuilt).toEqual([
            'Container image built from commit abc1234def5678',
            'Release plan and sealed manifest',
        ])
    })

    it('falls back to the phase metadata commit the checkout recorded', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({
                sourceConfig: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/api.git',
                    branch: 'main',
                },
                phaseMetadata: { sourceCommit: 'def5678abc1234' },
            }),
        })

        expect(plan.blocked).toBeNull()
        expect(plan.commit?.sha).toBe('def5678abc1234')
        expect(plan.commit?.url).toBe(
            'https://github.com/acme/api/commit/def5678abc1234'
        )
    })

    it('plans an upload redeploy from the stored file', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({
                status: 'failed',
                sourceType: 'upload',
                sourceConfig: {
                    sourceType: 'upload',
                    uploadId: 'upload-1',
                    uploadPath: '/data/uploads/upload-1.zip',
                    fileName: 'app.zip',
                    fileSize: 2048,
                },
            }),
        })

        expect(plan.blocked).toBeNull()
        expect(plan.commit).toBeNull()
        expect(plan.reused).toContain('Uploaded source app.zip')
        expect(plan.rebuilt).toEqual([
            'Container image from the stored upload',
            'Release plan and sealed manifest',
        ])
    })

    it('refuses a custom trigger, which records no reproducible source', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({
                sourceType: 'custom',
                sourceConfig: { sourceType: 'custom', customData: {} },
            }),
        })

        expect(plan.blocked?.code).toBe('source_unavailable')
        expect(plan.blocked?.reason).toContain('records no reproducible source')
        expect(plan.commit).toBeNull()
        expect(plan.reused).toEqual([])
        expect(plan.rebuilt).toEqual([])
    })

    it('refuses while the deployment is still running, naming its status', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({ status: 'building' }),
        })

        expect(plan.blocked?.code).toBe('status_running')
        expect(plan.blocked?.reason).toContain('building')
    })

    it('refuses a git source that names no commit', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({
                sourceConfig: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/api',
                    branch: 'main',
                },
                phaseMetadata: null,
            }),
        })

        expect(plan.blocked?.code).toBe('source_unavailable')
        expect(plan.blocked?.reason).toBe(
            'The recorded source names no commit, so the same source cannot be re-run.'
        )
    })

    it('refuses an upload source that names no upload', () => {
        const plan = buildRedeploySourcePlan({
            deployment: deployment({
                sourceType: 'upload',
                sourceConfig: { sourceType: 'upload' },
            }),
        })

        expect(plan.blocked?.code).toBe('source_unavailable')
    })
})
