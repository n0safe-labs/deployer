import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import {
    activeDuplicateWhere,
    platformSecretByKeyWhere,
} from './runtime-app-platform-secret-bindings.repository'

describe('runtime-app platform secret bindings repository query', () => {
    it('matches org-wide or scoped secrets for a scoped lookup', () => {
        const compiled = new PgDialect().sqlToQuery(
            platformSecretByKeyWhere('org-1', {
                projectId: 'project-1',
                environmentId: 'env-1',
                key: 'API_KEY',
            }) as never
        )
        expect(compiled.sql).toContain(
            '"platform_secrets"."organization_id" = $1'
        )
        expect(compiled.sql).toContain('"platform_secrets"."key" = $2')
        expect(compiled.sql).toMatch(
            /"platform_secrets"\."project_id" is null\)+ or \("platform_secrets"\."project_id" = \$3/
        )
        expect(compiled.sql).toMatch(
            /"platform_secrets"\."environment_id" is null\)+ or \("platform_secrets"\."environment_id" = \$4/
        )
        expect(compiled.params).toEqual([
            'org-1',
            'API_KEY',
            'project-1',
            'env-1',
        ])
    })

    it('requires exact null scope for organization-wide lookups', () => {
        const compiled = new PgDialect().sqlToQuery(
            platformSecretByKeyWhere('org-1', {
                projectId: null,
                environmentId: null,
                key: 'API_KEY',
            }) as never
        )
        expect(compiled.sql).toContain(
            '"platform_secrets"."organization_id" = $1'
        )
        expect(compiled.sql).toContain('"platform_secrets"."key" = $2')
        expect(compiled.sql).toContain(
            '"platform_secrets"."project_id" is null'
        )
        expect(compiled.sql).toContain(
            '"platform_secrets"."environment_id" is null'
        )
        expect(compiled.sql).not.toContain(' or ')
        expect(compiled.params).toEqual(['org-1', 'API_KEY'])
    })

    it('filters expired active bindings out of duplicate checks', () => {
        const now = new Date('2026-01-01T00:00:00.000Z')
        const compiled = new PgDialect().sqlToQuery(
            activeDuplicateWhere('org-1', {
                serviceId: 'svc-1',
                deploymentId: 'dep-1',
                platformSecretId: 'secret-1',
                now,
            }) as never
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."organization_id" = $1'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."service_id" = $2'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."deployment_id" = $3'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."platform_secret_id" = $4'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."status" = $5'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."expires_at" is null'
        )
        expect(compiled.sql).toContain(
            '"runtime_app_platform_secret_bindings"."expires_at" > $6'
        )
        expect(compiled.params).toEqual([
            'org-1',
            'svc-1',
            'dep-1',
            'secret-1',
            'active',
            now.toISOString(),
        ])
    })
})
