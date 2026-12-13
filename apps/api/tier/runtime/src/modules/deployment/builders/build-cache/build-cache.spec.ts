import { describe, expect, it } from 'vitest'

import { buildCacheRefs, createCommitImageTag } from './build-cache'

describe('build cache flags (DEPLOY-050)', () => {
    it('exports and imports nothing without a registry', () => {
        expect(
            buildCacheRefs({
                registry: null,
                serviceId: 'svc-1',
                branch: 'main',
            })
        ).toEqual({ importRefs: [], exportRefs: [] })
    })

    it('scopes the registry cache to one service and one branch', () => {
        const registry = { prefix: 'registry.example/team' }
        const main = buildCacheRefs({
            registry,
            serviceId: 'service-a',
            branch: 'main',
        })
        const feature = buildCacheRefs({
            registry,
            serviceId: 'service-a',
            branch: 'feat/Login Form',
        })
        const other = buildCacheRefs({
            registry,
            serviceId: 'service-b',
            branch: 'main',
        })

        expect(main.importRefs).toEqual([
            'type=registry,ref=registry.example/team/deployer/service-a:buildcache-main',
        ])
        expect(main.exportRefs).toEqual([
            'type=registry,ref=registry.example/team/deployer/service-a:buildcache-main,mode=max',
        ])
        // A branch name that is not a legal tag cannot make two branches share a ref.
        expect(feature.importRefs).toEqual([
            'type=registry,ref=registry.example/team/deployer/service-a:buildcache-feat-login-form',
        ])
        expect(other.importRefs).not.toEqual(main.importRefs)
    })

    it('falls back to one ref when the source has no branch', () => {
        expect(
            buildCacheRefs({
                registry: { prefix: 'registry.example' },
                serviceId: 'svc-1',
                branch: null,
            }).importRefs
        ).toEqual([
            'type=registry,ref=registry.example/deployer/svc-1:buildcache-default',
        ])
    })
})

describe('commit image tag (DEPLOY-050)', () => {
    const base = {
        serviceId: 'svc-1',
        commitSha: 'abcdef0123456789',
        builder: 'dockerfile',
    }

    it('is stable for the same commit, builder and commands', () => {
        expect(createCommitImageTag(base)).toBe(
            createCommitImageTag({ ...base, customCommands: null })
        )
        expect(createCommitImageTag(base)).toContain(
            'deployer/svc-1:sha-abcdef012345'
        )
    })

    it('changes when the builder or the custom commands change', () => {
        expect(createCommitImageTag({ ...base, builder: 'railpack' })).not.toBe(
            createCommitImageTag(base)
        )
        expect(
            createCommitImageTag({
                ...base,
                customCommands: { buildCommand: 'bun run build' },
            })
        ).not.toBe(createCommitImageTag(base))
    })

    it('changes when a build arg changes (DEPLOY-048)', () => {
        expect(
            createCommitImageTag({ ...base, buildArgs: { PUBLIC_FLAG: '1' } })
        ).not.toBe(createCommitImageTag(base))
    })

    it('changes when the platform or target stage changes (C05)', () => {
        expect(
            createCommitImageTag({ ...base, platform: 'linux/arm64' })
        ).not.toBe(createCommitImageTag(base))
        expect(
            createCommitImageTag({ ...base, targetStage: 'runtime' })
        ).not.toBe(createCommitImageTag(base))
        expect(createCommitImageTag({ ...base, platform: 'linux/arm64' })).toBe(
            createCommitImageTag({ ...base, platform: 'linux/arm64' })
        )
    })

    it('changes when an applied patch changes (FEAT-046)', () => {
        const withPatch = createCommitImageTag({
            ...base,
            patches: [{ path: 'Dockerfile', sha256: 'a'.repeat(64) }],
        })
        expect(withPatch).not.toBe(createCommitImageTag(base))
        expect(withPatch).not.toBe(
            createCommitImageTag({
                ...base,
                patches: [{ path: 'Dockerfile', sha256: 'b'.repeat(64) }],
            })
        )
    })
})
