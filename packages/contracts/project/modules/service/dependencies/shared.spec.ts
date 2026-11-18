import { describe, expect, it } from 'vitest'

import {
    cascadeDisposition,
    readServiceDependencyTargetConfig,
    serviceDependencyTargetConfigSchema,
} from './shared'

describe('service dependency target config (PROJ-164)', () => {
    it('defaults to the pre-164 behaviour for an empty/missing document', () => {
        expect(readServiceDependencyTargetConfig({})).toEqual({
            mode: 'shared',
            environment: null,
            link: {},
            seed: 'none',
            lifecycle: 'destroy',
        })
        expect(readServiceDependencyTargetConfig(null).mode).toBe('shared')
    })

    it('refuses a plaintext link value', () => {
        const parsed = serviceDependencyTargetConfigSchema.safeParse({
            mode: 'isolated',
            link: { DATABASE_URL: 'postgres://user:pass@db/app' },
        })
        expect(parsed.success).toBe(false)
    })

    it('accepts reference links and exposes them as-is', () => {
        const config = serviceDependencyTargetConfigSchema.parse({
            mode: 'isolated',
            link: { DATABASE_URL: '${{db.url}}' },
        })
        expect(config.link).toEqual({ DATABASE_URL: '${{db.url}}' })
    })

    it('requires an environment for staging and keeps external out of teardown', () => {
        expect(
            serviceDependencyTargetConfigSchema.safeParse({ mode: 'staging' })
                .success
        ).toBe(false)
        expect(
            serviceDependencyTargetConfigSchema.safeParse({
                mode: 'external',
                lifecycle: 'destroy',
            }).success
        ).toBe(false)
        expect(
            serviceDependencyTargetConfigSchema.safeParse({
                mode: 'external',
                lifecycle: 'keep',
            }).success
        ).toBe(true)
    })

    it('refuses a seed on any resource the run does not create', () => {
        // Matching the runtime executor: only isolated/ephemeral are created by a run.
        expect(
            serviceDependencyTargetConfigSchema.safeParse({
                mode: 'staging',
                environment: 'staging',
                seed: 'latest-backup',
            }).success
        ).toBe(false)
        expect(
            serviceDependencyTargetConfigSchema.safeParse({
                mode: 'ephemeral',
                seed: 'schema',
            }).success
        ).toBe(true)
    })

    it('maps modes to cascade dispositions', () => {
        expect(cascadeDisposition('shared')).toBe('deploy')
        expect(cascadeDisposition('isolated')).toBe('deploy')
        expect(cascadeDisposition('ephemeral')).toBe('deploy')
        expect(cascadeDisposition('staging')).toBe('reuse')
        expect(cascadeDisposition('external')).toBe('link-only')
    })
})
