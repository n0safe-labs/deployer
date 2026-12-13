import { describe, expect, it } from 'vitest'

import type { Deployment } from '@deployer/contracts-entities'

import { compareReleases } from './release-comparison'

function release(overrides: {
    id: string
    createdAt?: string
    commit?: string | null
    branch?: string | null
    image?: string | null
    digest?: string | null
    planHash?: string | null
    environment?: Record<string, string>
}): Deployment {
    return {
        id: overrides.id,
        createdAt: overrides.createdAt ?? '2026-12-01T10:00:00.000Z',
        sourceConfig:
            overrides.commit === undefined && overrides.branch === undefined
                ? null
                : {
                      commitSha: overrides.commit ?? undefined,
                      branch: overrides.branch ?? undefined,
                      repositoryUrl: 'https://github.com/acme/app',
                  },
        containerImage: overrides.image ?? 'ghcr.io/acme/app:latest',
        imageDigest: overrides.digest ?? null,
        releaseManifest:
            overrides.planHash === undefined &&
            overrides.environment === undefined
                ? null
                : {
                      planHash: overrides.planHash ?? null,
                      environmentVariables: Object.fromEntries(
                          Object.entries(overrides.environment ?? {}).map(
                              ([key, hash]) => [
                                  key,
                                  { ref: `env:${key}`, hash },
                              ]
                          )
                      ),
                  },
    } as unknown as Deployment
}

describe('compareReleases', () => {
    it('returns null when there is no previous success', () => {
        expect(compareReleases(release({ id: 'a' }), null)).toBeNull()
    })

    it('reports commit, branch, image and plan changes', () => {
        const comparison = compareReleases(
            release({
                id: 'new',
                commit: 'bbbbbbb',
                branch: 'main',
                image: 'ghcr.io/acme/app:2',
                digest: 'sha256:new',
                planHash: 'plan-new',
            }),
            release({
                id: 'old',
                commit: 'aaaaaaa',
                branch: 'main',
                image: 'ghcr.io/acme/app:1',
                digest: 'sha256:old',
                planHash: 'plan-old',
            })
        )
        expect(comparison).toMatchObject({
            previousReleaseId: 'old',
            commit: {
                from: 'aaaaaaa',
                to: 'bbbbbbb',
                repositoryUrl: 'https://github.com/acme/app',
            },
            branch: { from: 'main', to: 'main', changed: false },
            image: {
                from: 'sha256:old',
                to: 'sha256:new',
                changed: true,
            },
            planHash: {
                from: 'plan-old',
                to: 'plan-new',
                changed: true,
            },
        })
    })

    it('diffs environment keys by hash, never by value', () => {
        const comparison = compareReleases(
            release({
                id: 'new',
                environment: { KEEP: 'same', CHANGE: 'new', ADDED: 'x' },
            }),
            release({
                id: 'old',
                environment: {
                    KEEP: 'same',
                    CHANGE: 'old',
                    REMOVED: 'y',
                },
            })
        )
        expect(comparison?.environment).toEqual({
            added: ['ADDED'],
            removed: ['REMOVED'],
            changed: ['CHANGE'],
        })
        expect(JSON.stringify(comparison)).not.toContain('"same"')
    })
})
