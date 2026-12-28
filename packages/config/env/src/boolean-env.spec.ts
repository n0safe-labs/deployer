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
        expect(shape.BACKUP_S3_SECONDARY_FORCE_PATH_STYLE.parse('')).toBe(false)
        expect(shape.ENABLE_MASTER_TOKEN.parse('')).toBe(false)
        expect(shape.MANAGED_WEB_APP_ENABLED.parse('')).toBe(true)
        expect(shape.NODE_AGENT_SWARM_MODE.parse('')).toBe(true)
        expect(shape.NODE_LOCAL_DB_ENABLED.parse('')).toBe(true)
    })

    it('defaults the node config source to prefer and validates the enum', () => {
        const shape = apiEnvSchema.shape

        expect(shape.NODE_CONFIG_SOURCE.parse(undefined)).toBe('prefer')
        expect(shape.NODE_CONFIG_SOURCE.parse('projection')).toBe('projection')
        expect(shape.NODE_CONFIG_SOURCE.parse('off')).toBe('off')
        expect(shape.NODE_CONFIG_SOURCE.safeParse('local').success).toBe(false)
        expect(shape.NODE_CONFIG_PROJECTION_PATH.parse(undefined)).toBe(
            '/run/deployer-secrets/node-secrets.json'
        )
        expect(shape.NODE_LOCAL_DB_ENABLED.parse(undefined)).toBe(true)
        expect(shape.NODE_LOCAL_DB_ENABLED.parse('false')).toBe(false)
    })
})
