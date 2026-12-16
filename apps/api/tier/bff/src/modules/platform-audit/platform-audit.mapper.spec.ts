import { describe, expect, it } from 'vitest'

import {
    isExplicitlyRecorded,
    mapAuditRequest,
    normalizeAuditPath,
} from './platform-audit.mapper'
import {
    requestAuditMetadata,
    sanitizePlatformAuditMetadata,
} from './services/platform-audit.metadata'

describe('the request → audit event mapper', () => {
    it('maps a service creation and takes the new id from the response', () => {
        const draft = mapAuditRequest({
            method: 'POST',
            path: '/services',
            params: {},
            result: { id: 'svc-9', name: 'api' },
            status: 200,
        })

        expect(draft).toEqual({
            action: 'service.create',
            resourceType: 'service',
            resourceId: 'svc-9',
            projectId: null,
            serviceId: 'svc-9',
            summary: 'Created a service',
        })
    })

    it('maps the deploy actions and keeps the release id from the path', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/releases/run/rel-4/rollback',
                params: {},
                result: { id: 'rel-5' },
                status: 200,
            })
        ).toMatchObject({
            action: 'deploy.rollback',
            resourceType: 'deployment',
            resourceId: 'rel-5',
        })

        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/releases/run/rel-4/cancel',
                params: {},
                result: { id: 'rel-4' },
                status: 200,
            })
        ).toMatchObject({
            action: 'deploy.cancel',
            resourceId: 'rel-4',
        })
    })

    it('maps access mutations to the person and the capability action', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/access/users/user-7/role',
                params: {},
                status: 200,
            })
        ).toMatchObject({
            action: 'access.user.role_change',
            resourceType: 'user',
            resourceId: 'user-7',
        })
    })

    it('does not use the body-only routes: their controller records them', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/releases',
                params: {},
                result: { releaseId: 'rel-1' },
                status: 200,
            })
        ).toBeNull()
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/services/svc-1/environments/env-1/variables',
                params: {},
                result: { ok: true },
                status: 200,
            })
        ).toBeNull()
        expect(
            isExplicitlyRecorded(
                'PATCH',
                '/services/svc-1/environments/env-1/variables/var-1'
            )
        ).toBe(true)
    })

    it('leaves retention and legal-hold requests to their controllers', () => {
        expect(isExplicitlyRecorded('PUT', '/audit/retention')).toBe(true)
        expect(isExplicitlyRecorded('POST', '/audit/retention/enforce')).toBe(
            true
        )
        expect(
            isExplicitlyRecorded('POST', '/audit/retention/enforce-all')
        ).toBe(true)
        expect(isExplicitlyRecorded('POST', '/audit/holds')).toBe(true)
        expect(
            isExplicitlyRecorded(
                'POST',
                '/audit/holds/11111111-1111-4111-8111-111111111111/release'
            )
        ).toBe(true)
        expect(
            isExplicitlyRecorded(
                'POST',
                '/audit/holds/11111111-1111-4111-8111-111111111111/approve'
            )
        ).toBe(true)
        expect(
            isExplicitlyRecorded(
                'POST',
                '/audit/holds/11111111-1111-4111-8111-111111111111/reject'
            )
        ).toBe(true)
        expect(
            mapAuditRequest({
                method: 'PUT',
                path: '/audit/retention',
                params: {},
                result: { ok: true },
                status: 200,
            })
        ).toBeNull()
    })

    it('records an unmapped mutation with only the facts it actually knows', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/widgets',
                params: { id: 'widget-1' },
                result: { ok: true },
                status: 200,
            })
        ).toEqual({
            action: 'widgets.mutation',
            resourceType: 'widgets',
            resourceId: 'widget-1',
            projectId: null,
            serviceId: null,
            summary: 'A POST request changed a widgets',
        })
    })

    it('ignores reads, probes and high-frequency terminal input', () => {
        for (const facts of [
            { method: 'GET', path: '/audit', status: 200 },
            { method: 'POST', path: '/ingress/preview', status: 200 },
            {
                method: 'POST',
                path: '/settings/node/database-test',
                status: 200,
            },
            { method: 'POST', path: '/containers/terminal/input', status: 200 },
            { method: 'POST', path: '/inbox/seen', status: 200 },
        ]) {
            expect(
                mapAuditRequest({ ...facts, params: {}, result: {} })
            ).toBeNull()
        }
    })

    it('names managed-database reveals, backups and PITR actions', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/databases/db-1/connection-string',
                params: {},
                status: 200,
            })
        ).toMatchObject({
            action: 'database.connection_string.reveal',
            resourceType: 'database',
            resourceId: 'db-1',
        })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/databases/db-1/backups',
                params: {},
                status: 200,
            })
        ).toMatchObject({
            action: 'database.backup.run',
            resourceId: 'db-1',
        })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/databases/db-1/backups/drill',
                params: {},
                status: 200,
            })
        ).toMatchObject({ action: 'database.backup.drill' })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/databases/db-1/pitr/restore',
                params: {},
                status: 200,
            })
        ).toMatchObject({ action: 'database.pitr.restore' })
    })

    it('names platform backup and secrets-provider actions', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/backups',
                params: {},
                result: { id: 'b-1' },
                status: 200,
            })
        ).toMatchObject({
            action: 'backup.create',
            resourceId: 'b-1',
        })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/backups/b-1/restore',
                params: {},
                status: 200,
            })
        ).toMatchObject({ action: 'backup.restore', resourceId: 'b-1' })
        expect(
            mapAuditRequest({
                method: 'PUT',
                path: '/secrets-providers/vault',
                params: {},
                status: 200,
            })
        ).toMatchObject({
            action: 'secrets_provider.upsert',
            resourceId: 'vault',
        })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/secrets-providers/vault/rotate',
                params: {},
                status: 200,
            })
        ).toMatchObject({ action: 'secrets_provider.rotate' })
    })

    it('ignores the provider key preview and the restore plan', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/secrets-providers/vault/keys',
                params: {},
                status: 200,
            })
        ).toBeNull()
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/databases/db-1/pitr/restore/plan',
                params: {},
                status: 200,
            })
        ).toBeNull()
    })

    it('normalizes an /api prefix and a query string before matching', () => {
        expect(normalizeAuditPath('/api/services/svc-1/?x=1')).toBe(
            '/services/svc-1'
        )
    })
})

describe('the metadata allowlist', () => {
    it('keeps only method, path, status and changed key names', () => {
        const clean = sanitizePlatformAuditMetadata({
            method: 'PATCH',
            path: '/services/svc-1',
            status: 200,
            changedKeys: ['ZED', 'ALPHA', 'ZED'],
            body: { API_TOKEN: 'super-secret' },
            headers: { cookie: 'session=secret' },
        })

        expect(clean).toEqual({
            method: 'PATCH',
            path: '/services/svc-1',
            status: 200,
            changedKeys: ['ALPHA', 'ZED'],
        })
        expect(JSON.stringify(clean)).not.toContain('super-secret')
        expect(JSON.stringify(clean)).not.toContain('session=secret')
    })

    it('drops a malformed status and a non-string key', () => {
        expect(
            sanitizePlatformAuditMetadata({
                method: 'POST',
                path: '/services',
                status: 999,
                changedKeys: ['OK', 42],
            })
        ).toEqual({
            method: 'POST',
            path: '/services',
            changedKeys: ['OK'],
        })
    })

    it('builds the request metadata the interceptor stores', () => {
        expect(requestAuditMetadata('POST', '/services', 200, ['FOO'])).toEqual(
            {
                method: 'POST',
                path: '/services',
                status: 200,
                changedKeys: ['FOO'],
            }
        )
    })

    it('leaves compliance evidence and DSAR writes to the compliance service', () => {
        for (const path of [
            '/audit/evidence',
            '/audit/dsar/export',
            '/audit/dsar/erasure',
        ]) {
            expect(isExplicitlyRecorded('POST', path)).toBe(true)
            expect(
                mapAuditRequest({
                    method: 'POST',
                    path,
                    params: {},
                    result: { ok: true },
                    status: 200,
                })
            ).toBeNull()
        }
        // Reads are not mutations and never reach the interceptor's recorder.
        expect(isExplicitlyRecorded('GET', '/audit/evidence')).toBe(false)
    })

    it('names SSO and API-key mutations semantically', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/identity-sso/providers',
                params: {},
                result: { id: 'sso-1' },
                status: 200,
            })
        ).toMatchObject({
            action: 'sso.provider.create',
            resourceType: 'sso_provider',
            resourceId: 'sso-1',
        })
        expect(
            mapAuditRequest({
                method: 'PATCH',
                path: '/identity-sso/providers/sso-1',
                params: { id: 'sso-1' },
                result: { id: 'sso-1' },
                status: 200,
            })?.action
        ).toBe('sso.provider.update')
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/access/keys/key-1/rotate',
                params: { id: 'key-1' },
                result: { apiKey: { id: 'key-2' } },
                status: 200,
            })
        ).toMatchObject({
            action: 'access.key.rotate',
            resourceType: 'api_key',
            resourceId: 'key-1',
        })
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/metering/quotas/update',
                params: {},
                result: { ok: true },
                status: 200,
            })?.action
        ).toBe('quota.update')
    })

    it('ignores the SSO provider probe (a POST that only validates)', () => {
        expect(
            mapAuditRequest({
                method: 'POST',
                path: '/identity-sso/providers/probe',
                params: {},
                result: { ok: true },
                status: 200,
            })
        ).toBeNull()
    })
})
