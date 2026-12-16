import { afterEach, describe, expect, it } from 'vitest'

import {
    DEFAULT_BUILD_TIMEOUT_MS,
    resolveBuildLimits,
} from './deployment-artifact-builder.service'

describe('build limits resolution', () => {
    const previous = process.env.DEPLOYER_BUILD_TIMEOUT_MS
    afterEach(() => {
        if (previous === undefined) {
            Reflect.deleteProperty(process.env, 'DEPLOYER_BUILD_TIMEOUT_MS')
        } else {
            process.env.DEPLOYER_BUILD_TIMEOUT_MS = previous
        }
    })

    it('uses saved timeout/CPU/memory when present', () => {
        expect(
            resolveBuildLimits({
                timeoutSeconds: 120,
                cpuCores: 2,
                memoryMiB: 1024,
            })
        ).toEqual({ timeoutMs: 120_000, cpuCores: 2, memoryMiB: 1024 })
    })

    it('falls back to the operator env and then the default timeout', () => {
        Reflect.deleteProperty(process.env, 'DEPLOYER_BUILD_TIMEOUT_MS')
        expect(resolveBuildLimits(null)).toEqual({
            timeoutMs: DEFAULT_BUILD_TIMEOUT_MS,
            cpuCores: null,
            memoryMiB: null,
        })
        process.env.DEPLOYER_BUILD_TIMEOUT_MS = '90000'
        expect(resolveBuildLimits(undefined).timeoutMs).toBe(90_000)
        expect(resolveBuildLimits({ timeoutSeconds: 75 }).timeoutMs).toBe(
            75_000
        )
    })
})
