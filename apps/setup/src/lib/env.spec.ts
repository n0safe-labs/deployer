import { describe, expect, it } from 'vitest'

import {
    DEFAULT_SETUP_PORT,
    DEV_SETUP_CLAIM_TOKEN,
    parseSetupEnv,
    SetupEnvError,
    setupPublicHost,
    trimBase,
} from './env'

const valid = {
    ORCHESTRATOR_URL: 'http://orchestrator:3100',
    SETUP_API_URL: 'http://bff:3005',
    NODE_ENV: 'production',
}

describe('parseSetupEnv', () => {
    it('accepts the two routing keys and defaults the rest', () => {
        const env = parseSetupEnv(valid)
        expect(env.ORCHESTRATOR_URL).toBe('http://orchestrator:3100')
        expect(env.SETUP_PORT).toBe(DEFAULT_SETUP_PORT)
        expect(env.SETUP_CLAIM_TOKEN).toBeUndefined()
        expect(env.DEPLOYER_PREFIX).toBeUndefined()
    })

    it('fails loudly when a required key is missing, naming it', () => {
        expect(() =>
            parseSetupEnv({ ...valid, ORCHESTRATOR_URL: undefined })
        ).toThrow(/ORCHESTRATOR_URL: is required/)
        expect(() => parseSetupEnv({ ...valid, SETUP_API_URL: '' })).toThrow(
            /SETUP_API_URL: is required/
        )
    })

    it('lists every problem, not only the first', () => {
        try {
            parseSetupEnv({})
            expect.unreachable()
        } catch (error) {
            expect(error).toBeInstanceOf(SetupEnvError)
            const issues = (error as SetupEnvError).issues.join('\n')
            expect(issues).toContain('ORCHESTRATOR_URL')
            expect(issues).toContain('SETUP_API_URL')
            expect(issues).toContain('NODE_ENV')
        }
    })

    it('rejects a routing key that is not a URL', () => {
        expect(() =>
            parseSetupEnv({ ...valid, SETUP_API_URL: 'not a url' })
        ).toThrow(/SETUP_API_URL/)
    })

    it('treats an empty claim token as "mint one"', () => {
        expect(
            parseSetupEnv({ ...valid, SETUP_CLAIM_TOKEN: '' }).SETUP_CLAIM_TOKEN
        ).toBeUndefined()
    })

    it('refuses a claim token that is too short to be the installer’s', () => {
        expect(() =>
            parseSetupEnv({ ...valid, SETUP_CLAIM_TOKEN: 'short' })
        ).toThrow(/SETUP_CLAIM_TOKEN/)
        expect(
            parseSetupEnv({ ...valid, SETUP_CLAIM_TOKEN: 'a'.repeat(32) })
                .SETUP_CLAIM_TOKEN
        ).toBe('a'.repeat(32))
    })

    it('accepts installer-format claim tokens in production', () => {
        for (const token of [
            'a'.repeat(32),
            '0123456789abcdef0123456789abcdef',
            'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-',
        ]) {
            expect(
                parseSetupEnv({ ...valid, SETUP_CLAIM_TOKEN: token })
                    .SETUP_CLAIM_TOKEN
            ).toBe(token)
        }
    })

    it('rejects the dev-only claim placeholder in production', () => {
        try {
            parseSetupEnv({
                ...valid,
                SETUP_CLAIM_TOKEN: DEV_SETUP_CLAIM_TOKEN,
            })
            expect.unreachable()
        } catch (error) {
            expect(error).toBeInstanceOf(SetupEnvError)
            expect((error as SetupEnvError).issues.join('\n')).toContain(
                'SETUP_CLAIM_TOKEN'
            )
            expect((error as SetupEnvError).message).not.toContain(
                DEV_SETUP_CLAIM_TOKEN
            )
        }
    })

    it('keeps the dev-only claim placeholder accepted outside production', () => {
        for (const NODE_ENV of ['development', 'test'] as const) {
            expect(
                parseSetupEnv({
                    ...valid,
                    NODE_ENV,
                    SETUP_CLAIM_TOKEN: DEV_SETUP_CLAIM_TOKEN,
                }).SETUP_CLAIM_TOKEN
            ).toBe(DEV_SETUP_CLAIM_TOKEN)
        }
    })

    it('coerces the port and bounds it', () => {
        expect(parseSetupEnv({ ...valid, SETUP_PORT: '4000' }).SETUP_PORT).toBe(
            4000
        )
        expect(parseSetupEnv({ ...valid, SETUP_PORT: '' }).SETUP_PORT).toBe(
            DEFAULT_SETUP_PORT
        )
        expect(() => parseSetupEnv({ ...valid, SETUP_PORT: '70000' })).toThrow(
            /SETUP_PORT/
        )
        expect(() => parseSetupEnv({ ...valid, SETUP_PORT: 'abc' })).toThrow(
            /SETUP_PORT/
        )
    })

    it('only knows three environments', () => {
        expect(() => parseSetupEnv({ ...valid, NODE_ENV: 'staging' })).toThrow(
            /NODE_ENV/
        )
    })
})

describe('setupPublicHost', () => {
    it('is the plain host without a prefix', () => {
        expect(setupPublicHost({ DEPLOYER_PREFIX: undefined })).toBe(
            'setup.deployer.localhost'
        )
    })

    it('puts the prefix between the service and the domain', () => {
        expect(setupPublicHost({ DEPLOYER_PREFIX: 'acme' })).toBe(
            'setup.acme.deployer.localhost'
        )
    })
})

describe('trimBase', () => {
    it('drops trailing slashes only', () => {
        expect(trimBase('http://a:1///')).toBe('http://a:1')
        expect(trimBase('http://a:1/x')).toBe('http://a:1/x')
    })
})
