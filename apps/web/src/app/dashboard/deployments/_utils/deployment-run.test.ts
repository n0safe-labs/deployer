import { describe, expect, it } from 'vitest'

import type { Deployment } from '@deployer/contracts-entities'

import {
    commitUrl,
    compareRuns,
    deployAgainSource,
    deploymentTimeline,
} from './deployment-run'

const AT = '2026-01-01T10:00:00.000Z'
const LATER = '2026-01-01T10:02:30.000Z'

type RunFixture = Pick<
    Deployment,
    | 'status'
    | 'createdAt'
    | 'buildStartedAt'
    | 'buildCompletedAt'
    | 'deployStartedAt'
    | 'deployCompletedAt'
    | 'errorMessage'
    | 'progress'
    | 'sourceType'
    | 'sourceConfig'
    | 'containerImage'
>

function run(over: Partial<RunFixture> = {}): RunFixture {
    return {
        status: 'success',
        createdAt: AT,
        buildStartedAt: null,
        buildCompletedAt: null,
        deployStartedAt: null,
        deployCompletedAt: null,
        errorMessage: null,
        progress: null,
        sourceType: 'github',
        containerImage: 'registry/api:1',
        sourceConfig: {
            repositoryUrl: 'https://github.com/acme/api',
            branch: 'main',
            commitSha: 'a1b2c3d4e5f6a7b8',
        },
        ...over,
    }
}

describe('commitUrl', () => {
    it('links a real https github/gitlab commit', () => {
        expect(commitUrl(run().sourceConfig)).toBe(
            'https://github.com/acme/api/commit/a1b2c3d4e5f6a7b8'
        )
        expect(
            commitUrl({
                repositoryUrl: 'https://gitlab.com/acme/api.git',
                commitSha: 'a1b2c3d',
            })
        ).toBe('https://gitlab.com/acme/api/-/commit/a1b2c3d')
    })

    it('refuses anything it cannot verify', () => {
        // no guessed self-hosted host, no http, no unusable sha
        expect(
            commitUrl({
                repositoryUrl: 'https://git.acme.dev/api',
                commitSha: 'a1b2c3d',
            })
        ).toBeNull()
        expect(
            commitUrl({
                repositoryUrl: 'http://github.com/acme/api',
                commitSha: 'a1b2c3d',
            })
        ).toBeNull()
        expect(
            commitUrl({
                repositoryUrl: 'https://github.com/acme/api',
                commitSha: 'not-a-sha',
            })
        ).toBeNull()
        expect(
            commitUrl({ repositoryUrl: 'https://github.com', commitSha: 'a1b2c3d' })
        ).toBeNull()
        expect(commitUrl(null)).toBeNull()
    })
})

describe('deployAgainSource', () => {
    it('reconstructs a typed git source', () => {
        expect(deployAgainSource(run())).toEqual({
            ok: true,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/api',
                branch: 'main',
                commitSha: 'a1b2c3d4e5f6a7b8',
            },
        })
    })

    it('refuses a source with no usable ref', () => {
        const plan = deployAgainSource(
            run({
                sourceConfig: {
                    repositoryUrl: 'https://github.com/acme/api',
                    commitSha: 'nope',
                },
            })
        )
        expect(plan.ok).toBe(false)
    })

    it('refuses an upload and a custom run', () => {
        expect(
            deployAgainSource(
                run({ sourceType: 'upload', sourceConfig: { fileName: 'a.zip' } })
            ).ok
        ).toBe(false)
        expect(
            deployAgainSource(
                run({ sourceType: 'custom', sourceConfig: { customData: {} } })
            ).ok
        ).toBe(false)
        expect(
            deployAgainSource(run({ sourceConfig: null })).ok
        ).toBe(false)
    })
})

describe('deploymentTimeline', () => {
    it('renders only phases the run recorded', () => {
        const steps = deploymentTimeline(run())
        expect(steps.map((s) => s.key)).toEqual(['queued', 'terminal'])
    })

    it('adds build and deploy once they start', () => {
        const steps = deploymentTimeline(
            run({
                buildStartedAt: AT,
                buildCompletedAt: '2026-01-01T10:01:00.000Z',
                deployStartedAt: '2026-01-01T10:01:00.000Z',
                deployCompletedAt: LATER,
            })
        )
        expect(steps.map((s) => s.key)).toEqual([
            'queued',
            'build',
            'deploy',
            'terminal',
        ])
        expect(steps[1]).toMatchObject({ at: AT, state: 'done' })
        expect(steps[3]).toMatchObject({ at: LATER, state: 'done' })
    })

    it('shows the recorded error on a failed run and no time it never recorded', () => {
        const steps = deploymentTimeline(
            run({ status: 'failed', errorMessage: 'build failed' })
        )
        expect(steps.at(-1)).toMatchObject({
            key: 'terminal',
            at: null,
            state: 'failed',
            detail: 'build failed',
        })
    })

    it('keeps an in-progress phase active and does not invent an outcome time', () => {
        const steps = deploymentTimeline(
            run({
                status: 'building',
                buildStartedAt: AT,
                progress: { overallPercent: 40 },
            })
        )
        expect(steps[1]).toMatchObject({ state: 'active', end: null })
        expect(steps.at(-1)).toMatchObject({
            state: 'active',
            at: null,
            detail: '40% reported complete',
        })
    })
})

describe('compareRuns', () => {
    it('flags the fields that changed and uses recorded durations', () => {
        const current = run({
            buildStartedAt: AT,
            buildCompletedAt: LATER,
            sourceConfig: {
                repositoryUrl: 'https://github.com/acme/api',
                branch: 'main',
                commitSha: 'ffffffffffffffff',
            },
        })
        const previous = run({
            buildStartedAt: AT,
            buildCompletedAt: '2026-01-01T10:00:30.000Z',
        })
        const rows = compareRuns(current, previous, 0)
        const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]))
        expect(byLabel.Commit).toMatchObject({
            current: 'ffffffff',
            previous: 'a1b2c3d4',
            changed: true,
        })
        expect(byLabel.Branch?.changed).toBe(false)
        expect(byLabel.Duration).toMatchObject({
            current: '2m 30s',
            previous: '30s',
            changed: true,
        })
    })
})
