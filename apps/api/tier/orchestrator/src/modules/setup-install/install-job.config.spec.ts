import { describe, expect, it } from 'vitest'

import {
    INSTALL_FLAG_ENV,
    InstallJobConfigError,
    installRunsInOrchestrator,
    parseInstallJobConfig,
} from './install-job.config'

describe('installRunsInOrchestrator', () => {
    it.each(['1', 'true', 'TRUE', ' True '])('is on for %j', (value) => {
        expect(installRunsInOrchestrator({ [INSTALL_FLAG_ENV]: value })).toBe(
            true
        )
    })

    it.each([undefined, '', '0', 'false', 'yes', 'on'])(
        'is off for %j (the forward to the API stays)',
        (value) => {
            expect(
                installRunsInOrchestrator(
                    value === undefined ? {} : { [INSTALL_FLAG_ENV]: value }
                )
            ).toBe(false)
        }
    )
})

describe('parseInstallJobConfig', () => {
    it('reads the image and leaves the optional settings null', () => {
        expect(
            parseInstallJobConfig({ DEPLOYER_INSTALL_IMAGE: 'identity:1.2' })
        ).toEqual({
            image: 'identity:1.2',
            network: null,
            depOutputVolume: null,
            nodeEnv: null,
        })
    })

    it('reads the network, the dependency volume and NODE_ENV', () => {
        expect(
            parseInstallJobConfig({
                DEPLOYER_INSTALL_IMAGE: ' identity:1.2 ',
                INSTALL_JOB_NETWORK: 'deployer_default',
                INSTALL_JOB_DEP_OUTPUT_VOLUME: 'dep-output',
                NODE_ENV: 'production',
            })
        ).toEqual({
            image: 'identity:1.2',
            network: 'deployer_default',
            depOutputVolume: 'dep-output',
            nodeEnv: 'production',
        })
    })

    it('treats blank optional variables as unset', () => {
        const config = parseInstallJobConfig({
            DEPLOYER_INSTALL_IMAGE: 'identity:1.2',
            INSTALL_JOB_NETWORK: '  ',
            INSTALL_JOB_DEP_OUTPUT_VOLUME: '',
        })
        expect(config.network).toBeNull()
        expect(config.depOutputVolume).toBeNull()
    })

    it('fails loudly naming the missing variable', () => {
        expect(() => parseInstallJobConfig({})).toThrow(InstallJobConfigError)
        expect(() => parseInstallJobConfig({ DEPLOYER_INSTALL_IMAGE: '  ' })).toThrow(
            /DEPLOYER_INSTALL_IMAGE is not set/
        )
    })

    it('never puts a value of the environment in the error', () => {
        let message = ''
        try {
            parseInstallJobConfig({
                INSTALL_JOB_NETWORK: 'secret-network-name',
                NODE_ENV: 'secret-env',
            })
        } catch (error) {
            message = error instanceof Error ? error.message : ''
        }
        expect(message).toContain('DEPLOYER_INSTALL_IMAGE')
        expect(message).not.toContain('secret-network-name')
        expect(message).not.toContain('secret-env')
    })
})
