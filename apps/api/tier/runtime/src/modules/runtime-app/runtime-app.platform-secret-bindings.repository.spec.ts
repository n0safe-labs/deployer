import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    activeBindingByKeyWhere,
    expiredPendingBindingWhere,
} from './runtime-app.platform-secret-bindings.repository'

const NOW = new Date('2026-01-02T00:00:00.000Z')
const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '00000000-0000-4000-8000-000000000004',
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: '00000000-0000-4000-8000-000000000002',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000003',
    scopes: ['secrets.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 0,
    exp: 4_102_444_800,
}

describe('runtime-app platform secret bindings repository queries', () => {
    it('scopes by-key lookups to the workload tenant and hides expired active rows', () => {
        const compiled = new PgDialect().sqlToQuery(
            activeBindingByKeyWhere(claims, 'DATABASE_URL', NOW) as never
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."organization_id" = $1'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."project_id" = $2'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."environment_id" = $3'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."service_id" = $4'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."deployment_id" = $5'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."workload_id" = $6'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."platform_secret_key" = $7'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."status" <> $8'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."expires_at" > $9'
        )
        expect(compiled.sql).toContain('is null')
        expect(compiled.params).toEqual([
            claims.organizationId,
            claims.projectId,
            claims.environmentId,
            claims.serviceId,
            claims.deploymentId,
            claims.sub,
            'DATABASE_URL',
            'active',
            NOW.toISOString(),
        ])
    })

    it('selects only due active rows with a non-null expiry at or before now', () => {
        const compiled = new PgDialect().sqlToQuery(
            expiredPendingBindingWhere(NOW) as never
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."status" = $1'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."expires_at" is not null'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."expires_at" <= $2'
        )
        expect(compiled.params).toEqual(['active', NOW.toISOString()])
    })
})
