import { describe, expect, it } from 'vitest'

import {
    DEFAULT_API_URL,
    NATIVE_API_URL,
    resolveDeployerConfig,
} from './config'

describe('CLI API origin', () => {
    it('defaults to the ingress, not a published BFF port', () => {
        const config = resolveDeployerConfig({ env: {} })

        expect(config.endpoints.bffUrl).toBe(DEFAULT_API_URL)
        expect(config.endpoints.bffUrl).toBe('http://api.deployer.localhost')
    })

    it('keeps the direct loopback port for a native stack', () => {
        const config = resolveDeployerConfig({
            env: { DEPLOYER_LOCAL_STACK: 'native' },
        })

        expect(config.endpoints.bffUrl).toBe(NATIVE_API_URL)
    })

    it('uses the ingress for a compose-dev stack', () => {
        const config = resolveDeployerConfig({
            env: {
                DEPLOYER_ENV: 'local',
                DEPLOYER_LOCAL_STACK: 'compose-dev',
            },
        })

        expect(config.endpoints.bffUrl).toBe(DEFAULT_API_URL)
    })

    it('lets DEPLOYER_API_URL win', () => {
        const config = resolveDeployerConfig({
            env: {
                DEPLOYER_LOCAL_STACK: 'native',
                DEPLOYER_API_URL: 'http://api.example.test',
            },
        })

        expect(config.endpoints.bffUrl).toBe('http://api.example.test')
    })
})
