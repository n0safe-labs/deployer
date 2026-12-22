import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    assertNoSecretValue,
    classifySecretValue,
    envRef,
    parsePlatformSecretRef,
    redactSecretValue,
    resolveSecretGrant,
    secretNameRef,
    type RuntimeSecretGrantRuleRow,
} from './runtime-app.secrets.rules'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '00000000-0000-4000-8000-000000000003',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: '00000000-0000-4000-8000-000000000001',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['secrets.metadata', 'secrets.read', 'secrets.rotate'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function grant(
    overrides: Partial<RuntimeSecretGrantRuleRow> = {}
): RuntimeSecretGrantRuleRow {
    return {
        organizationId: claims.organizationId,
        projectId: null,
        environmentId: null,
        serviceId: null,
        secretRef: 'secret:API_KEY',
        allowRead: true,
        allowRotate: true,
        stepUpRequired: false,
        ...overrides,
    }
}

describe('runtime-app secrets rules', () => {
    it('builds stable refs and detects platform bindings', () => {
        expect(envRef('DATABASE_URL')).toBe('env:DATABASE_URL')
        expect(secretNameRef('API_KEY')).toBe('secret:API_KEY')
        expect(parsePlatformSecretRef('platform-secret:BILLING_KEY')).toBe(
            'BILLING_KEY'
        )
        expect(parsePlatformSecretRef('  platform://OPS/TOKEN  ')).toBe(
            'OPS/TOKEN'
        )
        expect(parsePlatformSecretRef('platform-secret:')).toBeNull()
        expect(parsePlatformSecretRef('vault://secret/prod#key')).toBeNull()

        expect(classifySecretValue(' platform-secret:BILLING_KEY ')).toEqual({
            kind: 'platform_secret',
            key: 'BILLING_KEY',
            ref: 'platform-secret:BILLING_KEY',
        })
        expect(classifySecretValue('platform://OPS/TOKEN')).toEqual({
            kind: 'platform_secret',
            key: 'OPS/TOKEN',
            ref: 'platform-secret:OPS/TOKEN',
        })
    })

    it('classifies external provider references and ignores literals', () => {
        const vault = classifySecretValue('vault://secret/prod/db#password')
        expect(vault).toMatchObject({
            kind: 'external_provider',
            provider: 'vault',
            ref: 'vault://secret/prod/db#password',
            reference: {
                provider: 'vault',
                mount: 'secret',
                path: 'prod/db',
                key: 'password',
            },
        })
        const infisical = classifySecretValue('infisical://prod/API_KEY')
        expect(infisical).toMatchObject({
            kind: 'external_provider',
            provider: 'infisical',
            ref: 'infisical://prod/API_KEY',
        })
        expect(classifySecretValue('plain-literal')).toBeNull()
        expect(classifySecretValue('${{secrets.API_KEY}}')).toBeNull()
        expect(classifySecretValue(null)).toBeNull()
        expect(classifySecretValue('vault://broken')).toBeNull()
    })

    it('resolves grants by most specific matching scope', () => {
        expect(resolveSecretGrant([], claims, 'secret:API_KEY')).toEqual({
            allowRead: true,
            allowRotate: true,
            stepUpRequired: false,
        })

        const grants: RuntimeSecretGrantRuleRow[] = [
            grant({
                allowRead: false,
                allowRotate: false,
                stepUpRequired: false,
            }),
            grant({
                projectId: claims.projectId,
                allowRead: true,
                allowRotate: false,
                stepUpRequired: false,
            }),
            grant({
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                allowRead: true,
                allowRotate: true,
                stepUpRequired: true,
            }),
            grant({
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                serviceId: claims.serviceId,
                allowRead: true,
                allowRotate: true,
                stepUpRequired: false,
            }),
            // Unrelated scopes must be ignored.
            grant({
                organizationId: 'other-org',
                allowRead: false,
                allowRotate: false,
            }),
            grant({ secretRef: 'secret:OTHER', allowRead: false }),
            grant({
                serviceId: '00000000-0000-4000-8000-000000000099',
                allowRead: false,
            }),
            grant({
                environmentId: '00000000-0000-4000-8000-000000000099',
                allowRead: false,
            }),
            grant({
                projectId: '00000000-0000-4000-8000-000000000099',
                allowRead: false,
            }),
        ]

        expect(resolveSecretGrant(grants, claims, 'secret:API_KEY')).toEqual({
            allowRead: true,
            allowRotate: true,
            stepUpRequired: false,
        })

        const withoutService = grants.slice(0, 3)
        expect(
            resolveSecretGrant(withoutService, claims, 'secret:API_KEY')
        ).toEqual({
            allowRead: true,
            allowRotate: true,
            stepUpRequired: true,
        })

        const projectOnly = [grants[0]!, grants[1]!]
        expect(
            resolveSecretGrant(projectOnly, claims, 'secret:API_KEY')
        ).toEqual({
            allowRead: true,
            allowRotate: false,
            stepUpRequired: false,
        })

        expect(
            resolveSecretGrant([grants[0]!], claims, 'secret:API_KEY')
        ).toEqual({
            allowRead: false,
            allowRotate: false,
            stepUpRequired: false,
        })
    })

    it('detects and redacts secret values in payloads', () => {
        const payload = { note: 'token super-secret-value here' }
        expect(() => {
            assertNoSecretValue(payload, ['super-secret-value'])
        }).toThrow('Payload contains a secret value')
        expect(() => {
            assertNoSecretValue(payload, ['absent'])
        }).not.toThrow()
        expect(
            redactSecretValue('a super-secret-value b', ['super-secret-value'])
        ).toBe('a [REDACTED] b')
    })
})
