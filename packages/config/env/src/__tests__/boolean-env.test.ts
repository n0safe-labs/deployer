import { describe, expect, it } from 'vitest'

import { apiEnvSchema, booleanEnv } from '@deployer/env/index'

/**
 * Compose renders an unset `${FLAG:-}` as an EMPTY string, while the EnvService
 * re-parses its own output. These cases pin both halves: `''` must not fail
 * boot, and the parsed value must parse again unchanged.
 */
describe('booleanEnv', () => {
    it('maps an empty string to false (an empty flag is off)', () => {
        expect(booleanEnv().optional().parse('')).toBe(false)
        expect(booleanEnv().default(false).parse('')).toBe(false)
    })

    it('keeps a schema default of true for an empty string', () => {
        expect(booleanEnv({ empty: true }).default(true).parse('')).toBe(true)
    })

    it('still treats undefined as absent', () => {
        expect(booleanEnv().optional().parse(undefined)).toBeUndefined()
        expect(booleanEnv().default(false).parse(undefined)).toBe(false)
        expect(booleanEnv({ empty: true }).default(true).parse(undefined)).toBe(
            true
        )
    })

    it('is idempotent across a re-parse of its output', () => {
        for (const value of ['', 'true', 'false', '1', '0', undefined]) {
            const once = booleanEnv().optional().parse(value)
            expect(booleanEnv().optional().safeParse(once).success).toBe(true)
        }
    })

    it('parses the compose-passed empty values in apiEnvSchema', () => {
        const shape = apiEnvSchema.shape

        expect(shape.BACKUP_S3_FORCE_PATH_STYLE.parse('')).toBe(false)
        expect(
            shape.BACKUP_S3_SECONDARY_FORCE_PATH_STYLE.parse('')
        ).toBe(false)
        expect(shape.ENABLE_MASTER_TOKEN.parse('')).toBe(false)
        expect(shape.MANAGED_WEB_APP_ENABLED.parse('')).toBe(true)
        expect(shape.NODE_AGENT_SWARM_MODE.parse('')).toBe(true)
    })
})
