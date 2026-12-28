import { describe, expect, it } from 'vitest'

import { PURPOSE_NAMES } from './purpose-keys'
import {
    isProjectionAppRole,
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
    projectionAppPurposes,
    projectionAppRoleFromEnv,
} from './projection-app-roles'

describe('projection app roles', () => {
    it('maps every app to an exact non-empty subset of the known purposes', () => {
        for (const app of PROJECTION_APP_ROLES) {
            const purposes = PROJECTION_APP_PURPOSES[app]
            expect(purposes.length).toBeGreaterThan(0)
            expect(new Set(purposes).size).toBe(purposes.length)
            for (const purpose of purposes) {
                expect(PURPOSE_NAMES).toContain(purpose)
            }
            expect(projectionAppPurposes(app)).toBe(purposes)
        }
    })

    it('keeps the expected purpose split between apps', () => {
        expect(PROJECTION_APP_PURPOSES.runtime).toContain('workload')
        expect(PROJECTION_APP_PURPOSES.project).toContain('workload')
        expect(PROJECTION_APP_PURPOSES.runtime).toContain('backup')
        expect(PROJECTION_APP_PURPOSES.health).not.toContain('workload')
        expect(PROJECTION_APP_PURPOSES.identity).toContain('sso-legacy')
        expect(PROJECTION_APP_PURPOSES.bff).toContain('ingress')
        expect(PROJECTION_APP_PURPOSES.bff).not.toContain('workload')
    })

    it('validates role names', () => {
        for (const app of PROJECTION_APP_ROLES) {
            expect(isProjectionAppRole(app)).toBe(true)
        }
        for (const value of ['unknown', 'svc-identity', '', null, undefined]) {
            expect(isProjectionAppRole(value)).toBe(false)
        }
    })

    it('reads NODE_CONFIG_PROJECTION_APP first and falls back to service names', () => {
        expect(
            projectionAppRoleFromEnv({
                NODE_CONFIG_PROJECTION_APP: 'runtime',
                SERVICE_NAME: 'svc-health',
            })
        ).toBe('runtime')
        expect(
            projectionAppRoleFromEnv({
                SERVICE_NAME: 'svc-identity',
                OTEL_SERVICE_NAME: 'svc-fleet',
            })
        ).toBe('identity')
        expect(
            projectionAppRoleFromEnv({
                SERVICE_NAME: 'unrelated',
                OTEL_SERVICE_NAME: 'svc-project',
            })
        ).toBe('project')
        expect(projectionAppRoleFromEnv({ OTEL_SERVICE_NAME: 'bff' })).toBe(
            'bff'
        )
        expect(projectionAppRoleFromEnv({})).toBeNull()
        expect(
            projectionAppRoleFromEnv({ SERVICE_NAME: 'svc-unrelated' })
        ).toBeNull()
    })

    it('returns null for an explicitly set unknown app role', () => {
        expect(
            projectionAppRoleFromEnv({
                NODE_CONFIG_PROJECTION_APP: 'not-an-app',
                SERVICE_NAME: 'svc-health',
            })
        ).toBeNull()
    })
})
