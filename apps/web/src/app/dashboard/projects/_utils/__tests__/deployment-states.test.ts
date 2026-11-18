import { describe, expect, it } from 'vitest'

import {
    DEPLOYMENT_COPY,
    cancelAbortText,
    failureNotice,
    isPreviewDeployment,
    previewRowState,
    previousSuccessfulDeployment,
    splitDeploymentGroups,
} from '../deployment-states'

const row = (over: Partial<Parameters<typeof isPreviewDeployment>[0]>) => ({
    id: 'dep-1',
    serviceId: 'svc-1',
    status: 'success',
    environment: 'production',
    createdAt: '2026-10-01T00:00:00Z',
    ...over,
})

describe('deployment states', () => {
    it('uses one "Nothing deployed yet" copy constant', () => {
        expect(DEPLOYMENT_COPY.nothingDeployed.title).toBe(
            'Nothing deployed yet'
        )
        expect(DEPLOYMENT_COPY.nothingDeployed.action).toBeTruthy()
    })

    it('detects previews by environment or PR number and groups them apart', () => {
        const list = [
            row({ id: 'prod' }),
            row({ id: 'preview-env', environment: 'preview' }),
            row({
                id: 'pr',
                environment: 'staging',
                sourceConfig: { pullRequestNumber: 12 },
            }),
        ]
        const groups = splitDeploymentGroups(list)
        expect(groups.standard.map((d) => d.id)).toEqual(['prod'])
        expect(groups.previews.map((d) => d.id)).toEqual(['preview-env', 'pr'])
        expect(isPreviewDeployment(list[0]!)).toBe(false)
        expect(isPreviewDeployment(list[1]!)).toBe(true)
    })

    it('labels a preview superseded by a newer run of the same PR as removed', () => {
        const older = row({
            id: 'old',
            environment: 'preview',
            createdAt: '2026-10-01T00:00:00Z',
            sourceConfig: { pullRequestNumber: 7 },
        })
        const newer = row({
            id: 'new',
            environment: 'preview',
            createdAt: '2026-10-02T00:00:00Z',
            sourceConfig: { pullRequestNumber: 7 },
        })
        expect(previewRowState(older, [older, newer])).toBe('removed')
        expect(previewRowState(newer, [older, newer])).toBe('live')
        expect(previewRowState(row({ status: 'building' }), [])).toBe(
            'deploying'
        )
        expect(previewRowState(row({ status: 'failed' }), [])).toBe('failed')
    })

    it('never claims a previous version is live without a successful run', () => {
        const failed = row({
            id: 'failed-run',
            status: 'failed',
            createdAt: '2026-10-02T00:00:00Z',
        })
        const lonely = failureNotice(failed, [failed])
        expect(lonely?.previousSuccessfulId).toBeNull()
        expect(lonely?.description).toContain(
            'No earlier successful deployment'
        )

        const success = row({ id: 'good-run' })
        expect(
            previousSuccessfulDeployment(failed, [failed, success])?.id
        ).toBe('good-run')
        const withLive = failureNotice(failed, [failed, success])
        expect(withLive?.previousSuccessfulId).toBe('good-run')
        expect(withLive?.description).toContain('stays live')
        expect(withLive?.description).toContain('production')
    })

    it('says nothing about the live version once a newer run exists', () => {
        const failed = row({
            id: 'failed-run',
            status: 'failed',
            createdAt: '2026-10-02T00:00:00Z',
        })
        const newerSuccess = row({
            id: 'newer-run',
            createdAt: '2026-10-03T00:00:00Z',
        })
        expect(failureNotice(failed, [failed, newerSuccess])).toBeNull()
    })

    it('ignores a success in another environment or a newer one', () => {
        const failed = row({
            id: 'failed-run',
            status: 'failed',
            createdAt: '2026-10-02T00:00:00Z',
        })
        expect(
            previousSuccessfulDeployment(failed, [
                failed,
                row({ id: 'staging-good', environment: 'staging' }),
                row({
                    id: 'newer-production',
                    createdAt: '2026-10-03T00:00:00Z',
                }),
            ])
        ).toBeNull()
    })

    it('cancel copy names the phase and only adds the live version when known', () => {
        const building = cancelAbortText({ id: 'abc12345', status: 'building' })
        expect(building).toContain('abc12345')
        expect(building).toContain('aborts the build')
        expect(building).not.toContain('stays live')

        expect(cancelAbortText({ id: 'q1', status: 'queued' })).toContain(
            'still queued'
        )
        expect(
            cancelAbortText({
                id: 'd1',
                status: 'deploying',
                previousSuccessfulId: 'live1234',
            })
        ).toContain('previous successful deployment (live1234) stays live')
    })
})
