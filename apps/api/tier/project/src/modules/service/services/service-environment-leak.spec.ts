import { describe, expect, it } from 'vitest'

import { services } from '@deployer/schema/global/project/deployment'

import { toDto } from '../repositories/service.repository'

import {
    recordSecretChanges,
    MASKED_ENV_VALUE,
} from './env-secrets/env-secrets'
import { serviceEventContracts } from './service-event.service'

/**
 * PROJ-021 / PROJ-156: the value of a secret env var never leaves the server.
 *
 * `env-secrets.spec.ts` covers the masking/merge policy itself. This spec covers
 * the three SURFACES the roadmap's "Done when" names, and it exercises the real
 * seams rather than a hand-built shape:
 *
 *   1. the API response — `toDto`, the only row → DTO map svc-project reads through;
 *   2. the audit — "last changed by/at" carries a timestamp and a user id, no value;
 *   3. the job payload — the `service.updated` event contract, which strips any
 *      field it does not declare, so an accidental value cannot ride along.
 *
 * Deployment logs are svc-runtime's (DEPLOY-063) and are not asserted here.
 */

const SECRET_VALUE = 'tok_live_abc123'
const AUDIT_AT = '2026-11-18T10:00:00.000Z'

type ServiceRow = typeof services.$inferSelect

/**
 * A stored row as the driver hands it back (already decrypted by the codec).
 * Cast once: the fixture names the fields `toDto` reads, so a column added
 * elsewhere does not break this proof.
 */
function serviceRow(overrides: Partial<ServiceRow> = {}): ServiceRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        name: 'api',
        description: null,
        type: 'docker',
        providerId: 'github',
        providerConfig: null,
        builderId: 'dockerfile',
        builderConfig: null,
        port: null,
        environmentVariables: { API_TOKEN: SECRET_VALUE, LOG_LEVEL: 'debug' },
        secretEnvironmentVariables: ['API_TOKEN'],
        environmentVariablesAudit: {
            API_TOKEN: { at: AUDIT_AT, by: 'user-1' },
        },
        resourceLimits: null,
        healthCheckPath: '/health',
        healthCheckInterval: 30,
        healthCheckTimeout: 10,
        healthCheckRetries: 3,
        deploymentRetention: null,
        traefikConfig: null,
        customDomains: null,
        network: null,
        implementsContract: null,
        preview: null,
        isActive: true,
        metadata: null,
        parentId: null,
        parentPath: null,
        depth: 0,
        deployHookTokenHash: 'sha256-of-the-hook',
        deployHookTokenPrefix: 'dh_live_',
        deployHookRotatedAt: null,
        createdAt: new Date('2026-11-18T09:00:00Z'),
        updatedAt: new Date('2026-11-18T10:00:00Z'),
        ...overrides,
    } as ServiceRow
}

describe('the service DTO is the read guarantee', () => {
    it('masks the secret value, keeps the readable one and names the masked key', () => {
        const dto = toDto(serviceRow())

        expect(dto.environmentVariables).toEqual({
            API_TOKEN: MASKED_ENV_VALUE,
            LOG_LEVEL: 'debug',
        })
        expect(dto.secretEnvironmentVariables).toEqual(['API_TOKEN'])
    })

    it('serializes a response with no plaintext secret and no deploy-hook hash', () => {
        const wire = JSON.stringify(toDto(serviceRow()))

        expect(wire).not.toContain(SECRET_VALUE)
        expect(wire).not.toContain('sha256-of-the-hook')
        expect(wire).toContain('debug')
    })

    it('returns the per-key audit unchanged: a timestamp and a user id, no value', () => {
        const dto = toDto(serviceRow())

        expect(dto.environmentVariablesAudit).toEqual({
            API_TOKEN: { at: AUDIT_AT, by: 'user-1' },
        })
        expect(JSON.stringify(dto.environmentVariablesAudit)).not.toContain(
            SECRET_VALUE
        )
    })
})

describe('the service.updated job payload cannot carry a value', () => {
    it('drops an environment map a caller adds to the event payload', () => {
        const parsed = serviceEventContracts.serviceUpdated.output.parse({
            serviceId: 'svc-1',
            projectId: 'p-1',
            changedFields: ['environmentVariables'],
            timestamp: AUDIT_AT,
            environmentVariables: { API_TOKEN: SECRET_VALUE },
        })

        expect(parsed).not.toHaveProperty('environmentVariables')
        expect(JSON.stringify(parsed)).not.toContain(SECRET_VALUE)
    })
})

describe('recordSecretChanges', () => {
    it('records the author of a newly written secret', () => {
        expect(
            recordSecretChanges({
                previous: null,
                next: { API_TOKEN: SECRET_VALUE },
                secretKeys: ['API_TOKEN'],
                by: 'user-1',
                at: AUDIT_AT,
            })
        ).toEqual({ API_TOKEN: { at: AUDIT_AT, by: 'user-1' } })
    })

    it('re-stamps a secret whose value changed', () => {
        expect(
            recordSecretChanges({
                previous: { API_TOKEN: 'old' },
                next: { API_TOKEN: 'new' },
                secretKeys: ['API_TOKEN'],
                previousAudit: {
                    API_TOKEN: { at: '2026-11-01T00:00:00.000Z', by: 'user-0' },
                },
                by: 'user-1',
                at: AUDIT_AT,
            })
        ).toEqual({ API_TOKEN: { at: AUDIT_AT, by: 'user-1' } })
    })

    it('keeps the original author when the value did not change', () => {
        const prior = { at: '2026-11-01T00:00:00.000Z', by: 'user-0' }

        expect(
            recordSecretChanges({
                previous: { API_TOKEN: SECRET_VALUE },
                next: { API_TOKEN: SECRET_VALUE },
                secretKeys: ['API_TOKEN'],
                previousAudit: { API_TOKEN: prior },
                by: 'user-1',
                at: AUDIT_AT,
            })
        ).toEqual({ API_TOKEN: prior })
    })

    it('prunes a key that is no longer secret, or no longer present', () => {
        const prior = { at: '2026-11-01T00:00:00.000Z', by: 'user-0' }

        expect(
            recordSecretChanges({
                previous: { API_TOKEN: SECRET_VALUE, GONE: 'x' },
                next: { API_TOKEN: SECRET_VALUE },
                secretKeys: ['GONE'],
                previousAudit: { API_TOKEN: prior, GONE: prior },
                by: 'user-1',
                at: AUDIT_AT,
            })
        ).toBeNull()
    })

    it('records nothing when no key is secret', () => {
        expect(
            recordSecretChanges({
                previous: null,
                next: { LOG_LEVEL: 'debug' },
                secretKeys: null,
                by: 'user-1',
                at: AUDIT_AT,
            })
        ).toBeNull()
    })
})
