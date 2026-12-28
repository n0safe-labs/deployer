import { describe, expect, it } from 'vitest'

import { apiEnvSchema } from './index'
import {
    isKnownDevDefault,
    looksLikePlaceholderSecret,
    productionSecretProblem,
    productionSecretProblems,
    PRODUCTION_SECRET_MIN_LENGTHS,
} from './production-secrets'

/** A 39-char non-placeholder value used only for validation assertions. */
const STRONG = 'q7Zx2Lm9Rp4Vt8Bn3Kd6Wf1Yc5Hs0Jg7Qa2'
/** A 16-char non-placeholder value matching the setup claim token floor. */
const STRONG_CLAIM = 'q7Zx2Lm9Rp4Vt8Bn'
/** A long non-placeholder value carrying a placeholder marker. */
const LONG_PLACEHOLDER = 'q7Zx2Lm9Rp4Vt8Bn3Kd6Wf1Yc5Hs0Jg-change-me'

const SECRET_KEYS = Object.keys(PRODUCTION_SECRET_MIN_LENGTHS)

const DEV_DEFAULTS: Readonly<Record<string, string>> = {
    AUTH_SECRET: 'dev-only-auth-secret-change-me-0123456789abcdef',
    BETTER_AUTH_SECRET: 'dev-only-auth-secret-change-me-0123456789abcdef',
    ACTOR_CLAIM_SECRET: 'dev-only-actor-claim-secret-change-me-0123456789abcdef',
    DEV_AUTH_KEY: 'local-test-door',
    DRIZZLE_GATEWAY_MASTERPASS: 'change-me',
    SETUP_CLAIM_TOKEN: 'dev-only-setup-claim-change-me',
    MANAGED_GLOBAL_DB_PASSWORD: 'deployer',
    MANAGED_DATABASE_PASSWORD: 'deployer',
    PLATFORM_DB_PASSWORD: 'deployer',
    SERVICE_DB_PASSWORD: 'deployer',
    SERVICE_DB_IDENTITY_PASSWORD: 'deployer',
    SERVICE_DB_PROJECT_PASSWORD: 'deployer',
    SERVICE_DB_RUNTIME_PASSWORD: 'deployer',
    SERVICE_DB_FLEET_PASSWORD: 'deployer',
    SERVICE_DB_HEALTH_PASSWORD: 'deployer',
}

const parseProduction = (extra: Record<string, string>) =>
    apiEnvSchema.safeParse({ NODE_ENV: 'production', ...extra })

const issuesText = (result: ReturnType<typeof parseProduction>): string => {
    if (result.success) return ''
    return result.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n')
}

describe('production secret detection helpers', () => {
    it('recognises known dev defaults and placeholder fragments', () => {
        expect(isKnownDevDefault('deployer')).toBe(true)
        expect(isKnownDevDefault('local-test-door')).toBe(true)
        expect(looksLikePlaceholderSecret('dev-only-auth-secret-123')).toBe(true)
        expect(looksLikePlaceholderSecret(LONG_PLACEHOLDER)).toBe(true)
        expect(looksLikePlaceholderSecret(STRONG)).toBe(false)
        expect(looksLikePlaceholderSecret('short')).toBe(false)
    })

    it('leaves values outside production alone', () => {
        expect(
            productionSecretProblems({
                NODE_ENV: 'development',
                AUTH_SECRET: 'deployer',
                SETUP_CLAIM_TOKEN: 'dev-only-setup-claim-change-me',
            })
        ).toEqual([])
        expect(
            productionSecretProblems({
                NODE_ENV: 'test',
                MANAGED_DATABASE_PASSWORD: 'deployer',
            })
        ).toEqual([])
    })

    it('reports a known placeholder with a key-named reason and no value', () => {
        const problem = productionSecretProblem('AUTH_SECRET', STRONG + '-change-me')
        expect(problem?.reason).toBe('placeholder')
        expect(problem?.message).toContain('AUTH_SECRET')
        expect(problem?.message).not.toContain(STRONG)
        expect(problem?.message).not.toContain('change-me')
    })

    it('reports a short value with a key-named reason and no value', () => {
        const short = 'short-sentinel-xyz'
        const problem = productionSecretProblem('AUTH_SECRET', short)
        expect(problem?.reason).toBe('too-short')
        expect(problem?.message).toContain('AUTH_SECRET')
        expect(problem?.message).toContain('32')
        expect(problem?.message).not.toContain(short)
    })
})

describe('apiEnvSchema production secret guard (DL-120)', () => {
    it('rejects every applicable secret key when it holds its dev default', () => {
        for (const key of SECRET_KEYS) {
            const value = DEV_DEFAULTS[key]
            expect(value, `missing dev default fixture for ${key}`).toBeDefined()
            const result = parseProduction({ [key]: value ?? '' })
            expect(result.success, `${key} should reject its dev default`).toBe(
                false
            )
            if (!result.success) {
                const issue = result.error.issues.find(
                    (entry) => entry.path.join('.') === key
                )
                expect(issue, `${key} issue not reported`).toBeDefined()
                expect(issue?.message).toContain(key)
                expect(issuesText(result)).not.toContain(value ?? '')
            }
        }
    })

    it('rejects short values for every applicable secret key', () => {
        for (const key of SECRET_KEYS) {
            const short = 'q7Zx2Lm9Rp4'
            const result = parseProduction({ [key]: short })
            expect(result.success, `${key} should reject a short value`).toBe(
                false
            )
            if (!result.success) {
                const issue = result.error.issues.find(
                    (entry) => entry.path.join('.') === key
                )
                expect(issue?.message).toContain(key)
                expect(issue?.message).toMatch(/shorter than/i)
                expect(issue?.message).not.toContain(short)
                expect(issuesText(result)).not.toContain(short)
            }
        }
    })

    it('rejects long placeholder values for every applicable secret key', () => {
        for (const key of SECRET_KEYS) {
            const result = parseProduction({ [key]: LONG_PLACEHOLDER })
            expect(result.success, `${key} should reject a placeholder`).toBe(
                false
            )
            if (!result.success) {
                const issue = result.error.issues.find(
                    (entry) => entry.path.join('.') === key
                )
                expect(issue?.message).toContain(key)
                expect(issue?.message).toMatch(/placeholder/i)
                expect(issuesText(result)).not.toContain(LONG_PLACEHOLDER)
            }
        }
    })

    it('enforces the auth-secret 32-char floor and the claim-token 16-char floor', () => {
        expect(STRONG.length).toBeGreaterThanOrEqual(32)
        expect(STRONG_CLAIM.length).toBe(16)
        expect(
            parseProduction({ AUTH_SECRET: STRONG.slice(0, 31) }).success
        ).toBe(false)
        expect(parseProduction({ AUTH_SECRET: STRONG }).success).toBe(true)
        expect(
            parseProduction({ SETUP_CLAIM_TOKEN: STRONG_CLAIM.slice(0, 15) })
                .success
        ).toBe(false)
        expect(
            parseProduction({ SETUP_CLAIM_TOKEN: STRONG_CLAIM }).success
        ).toBe(true)
        expect(
            parseProduction({ SERVICE_DB_PASSWORD: STRONG.slice(0, 31) })
                .success
        ).toBe(false)
    })

    it('accepts a production config with strong explicit values for every secret key', () => {
        const env: Record<string, string> = { NODE_ENV: 'production' }
        for (const key of SECRET_KEYS) {
            env[key] = key === 'SETUP_CLAIM_TOKEN' ? STRONG_CLAIM : STRONG
        }
        const parsed = apiEnvSchema.parse(env)
        for (const key of SECRET_KEYS) {
            expect(
                (parsed as unknown as Record<string, unknown>)[key],
                `${key} should preserve its explicit value`
            ).toBe(key === 'SETUP_CLAIM_TOKEN' ? STRONG_CLAIM : STRONG)
        }
    })

    it('keeps optional secrets absent in production without inventing defaults', () => {
        const parsed = apiEnvSchema.parse({ NODE_ENV: 'production' })
        expect(parsed.AUTH_SECRET).toBeUndefined()
        expect(parsed.ACTOR_CLAIM_SECRET).toBeUndefined()
        expect(parsed.MANAGED_GLOBAL_DB_PASSWORD).toBeUndefined()
        expect(parsed.MANAGED_DATABASE_PASSWORD).toBeUndefined()
        expect(parsed.SERVICE_DB_PASSWORD).toBeUndefined()
        expect(parsed.SETUP_CLAIM_TOKEN).toBeUndefined()
    })

    it('never defaults MANAGED_DATABASE_PASSWORD to a dev password that can reach production', () => {
        expect(
            apiEnvSchema.shape.MANAGED_DATABASE_PASSWORD.parse(undefined)
        ).toBeUndefined()
        const parsed = apiEnvSchema.parse({ NODE_ENV: 'production' })
        expect(parsed.MANAGED_DATABASE_PASSWORD).toBeUndefined()

        const result = parseProduction({ MANAGED_DATABASE_PASSWORD: 'deployer' })
        expect(result.success).toBe(false)
        if (!result.success) {
            expect(
                result.error.issues.some(
                    (issue) =>
                        issue.path.join('.') === 'MANAGED_DATABASE_PASSWORD'
                )
            ).toBe(true)
            expect(issuesText(result)).not.toContain('deployer')
        }
    })

    it('keeps dev defaults and short values accepted outside production', () => {
        for (const NODE_ENV of ['development', 'test'] as const) {
            const env: Record<string, string> = {
                NODE_ENV,
                AUTH_SECRET: 'short',
                BETTER_AUTH_SECRET: 'short',
                ACTOR_CLAIM_SECRET: 'short',
                DEV_AUTH_KEY: 'local-test-door',
                DRIZZLE_GATEWAY_MASTERPASS: 'change-me',
                SETUP_CLAIM_TOKEN: 'dev-only-setup-claim-change-me',
                MANAGED_GLOBAL_DB_PASSWORD: 'deployer',
                MANAGED_DATABASE_PASSWORD: 'deployer',
                PLATFORM_DB_PASSWORD: 'deployer',
                SERVICE_DB_PASSWORD: 'short',
                SERVICE_DB_IDENTITY_PASSWORD: 'short',
                SERVICE_DB_PROJECT_PASSWORD: 'short',
                SERVICE_DB_RUNTIME_PASSWORD: 'short',
                SERVICE_DB_FLEET_PASSWORD: 'short',
                SERVICE_DB_HEALTH_PASSWORD: 'short',
            }
            const parsed = apiEnvSchema.parse(env)
            expect(parsed.NODE_ENV).toBe(NODE_ENV)
            expect(parsed.AUTH_SECRET).toBe('short')
            expect(parsed.MANAGED_DATABASE_PASSWORD).toBe('deployer')
            expect(parsed.SERVICE_DB_HEALTH_PASSWORD).toBe('short')
        }
    })

    it('never echoes provided secret values or unique fragments in errors', () => {
        const sentinel = 'dev-only-leaky-sentinel-0123456789abcdef'
        const placeholderResult = parseProduction({ ACTOR_CLAIM_SECRET: sentinel })
        expect(placeholderResult.success).toBe(false)
        const placeholderText = issuesText(placeholderResult)
        expect(placeholderText).toContain('ACTOR_CLAIM_SECRET')
        expect(placeholderText).not.toContain(sentinel)
        expect(placeholderText).not.toContain('leaky-sentinel')

        const shortSentinel = 'zq7-short-sentinel'
        const shortResult = parseProduction({
            SERVICE_DB_IDENTITY_PASSWORD: shortSentinel,
        })
        expect(shortResult.success).toBe(false)
        const shortText = issuesText(shortResult)
        expect(shortText).toContain('SERVICE_DB_IDENTITY_PASSWORD')
        expect(shortText).not.toContain(shortSentinel)
    })
})
