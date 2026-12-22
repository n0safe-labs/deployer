import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS,
    domainAppSecretBindingResolveContract,
    domainAppSecretBindingsListContract,
    domainAppStepUpIssueContract,
    platformSecretSealedReference,
    runtimePlatformSecretBindingSchema,
    runtimePlatformSecretBindingsContract,
    runtimePlatformSecretBindingsListQuerySchema,
    runtimePlatformSecretBindingsListSchema,
    runtimeSecretBindingResolveInputSchema,
    runtimeSecretBindingResolveSchema,
    runtimeStepUpActionSchema,
    runtimeStepUpIssueContract,
    runtimeStepUpIssueInputSchema,
    runtimeStepUpProofSchema,
    secretBindingResolveContract,
    secretBindingsListContract,
} from './index'

const generator = new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
})

describe('platform-secret bindings contracts', () => {
    it('freezes the step-up action vocabulary and strict issue input', () => {
        expect(runtimeStepUpActionSchema.options).toEqual([
            'secret.resolve',
            'secret.bind',
            'secret.reveal',
            'secret.write',
        ])
        expect(
            runtimeStepUpIssueInputSchema.parse({
                action: 'secret.resolve',
                resourceRef: '  binding-1  ',
            })
        ).toEqual({ action: 'secret.resolve', resourceRef: 'binding-1' })
        expect(
            runtimeStepUpIssueInputSchema.safeParse({
                action: 'secret.resolve',
                resourceRef: 'binding-1',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeStepUpIssueInputSchema.safeParse({
                action: 'secret.delete',
                resourceRef: 'binding-1',
            }).success
        ).toBe(false)
    })

    it('validates proof, binding metadata and resolve input', () => {
        const now = '2026-01-01T00:00:00.000Z'
        expect(
            runtimeStepUpProofSchema.safeParse({
                proof: 'v1.x.y.z',
                proofId: '11111111-1111-4111-8111-111111111111',
                nonce: 'abcd',
                action: 'secret.resolve',
                resourceRef: '11111111-1111-4111-8111-111111111111',
                issuedAt: now,
                expiresAt: now,
            }).success
        ).toBe(true)
        expect(
            runtimePlatformSecretBindingSchema.safeParse({
                id: '11111111-1111-4111-8111-111111111111',
                organizationId: 'org-1',
                projectId: null,
                environmentId: null,
                environment: null,
                serviceId: '22222222-2222-4222-8222-222222222222',
                deploymentId: null,
                workloadId: null,
                grantId: '33333333-3333-4333-8333-333333333333',
                platformSecretId: '44444444-4444-4444-8444-444444444444',
                platformSecretKey: 'DATABASE_URL',
                versionMode: 'pinned',
                pinnedVersion: 2,
                status: 'active',
                expiresAt: null,
                rotatedAt: null,
                revision: 1,
                createdBy: 'user-1',
                createdAt: now,
                updatedAt: now,
            }).success
        ).toBe(true)
        expect(
            runtimeSecretBindingResolveInputSchema.safeParse({
                stepUpProof: 'proof',
            }).success
        ).toBe(false)
        expect(
            runtimeSecretBindingResolveInputSchema.safeParse({
                bindingId: '11111111-1111-4111-8111-111111111111',
                stepUpProof: 'proof',
            }).success
        ).toBe(true)
        expect(
            runtimeSecretBindingResolveInputSchema.safeParse({
                ref: 'platform-secret:DATABASE_URL',
                stepUpProof: 'proof',
            }).success
        ).toBe(true)
        expect(
            runtimeSecretBindingResolveInputSchema.safeParse({
                bindingId: '11111111-1111-4111-8111-111111111111',
                ref: 'platform-secret:DATABASE_URL',
                stepUpProof: 'proof',
                value: 'nope',
            }).success
        ).toBe(false)
        expect(
            runtimeSecretBindingResolveSchema.safeParse({
                bindingId: '11111111-1111-4111-8111-111111111111',
                ref: 'platform-secret:DATABASE_URL',
                secretKind: 'secret',
                value: 'secret-value',
                platformSecretId: '44444444-4444-4444-8444-444444444444',
                platformSecretKey: 'DATABASE_URL',
                version: 1,
                versionId: '55555555-5555-4555-8555-555555555555',
                lease: {
                    id: '66666666-6666-4666-8666-666666666666',
                    action: 'read',
                    status: 'used',
                    issuedAt: now,
                    expiresAt: now,
                    revokedAt: null,
                    usedAt: now,
                },
                resolvedAt: now,
            }).success
        ).toBe(true)
    })

    it('defaults and clamps list query pagination', () => {
        expect(runtimePlatformSecretBindingsListQuerySchema.parse({})).toEqual({
            limit: 20,
        })
        expect(
            runtimePlatformSecretBindingsListQuerySchema.parse({
                limit: '100',
                cursor: 'abc',
                status: 'expired',
            })
        ).toEqual({ limit: 100, cursor: 'abc', status: 'expired' })
        expect(
            runtimePlatformSecretBindingsListQuerySchema.safeParse({
                limit: 101,
            }).success
        ).toBe(false)
        expect(
            runtimePlatformSecretBindingsListSchema.safeParse({
                bindings: [],
                nextCursor: null,
                generatedAt: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(true)
    })

    it('builds deterministic sealed references for pinned and latest modes', () => {
        expect(
            platformSecretSealedReference({
                platformSecretId: 'secret-1',
                platformSecretKey: 'API_KEY',
                versionMode: 'pinned',
                pinnedVersion: 3,
            })
        ).toBe('platform-secret:secret-1:v3:API_KEY')
        expect(
            platformSecretSealedReference({
                platformSecretId: 'secret-1',
                platformSecretKey: 'API_KEY',
                versionMode: 'latest',
            })
        ).toBe('platform-secret:secret-1:vlatest:API_KEY')
        expect(() =>
            platformSecretSealedReference({
                platformSecretId: 'secret-1',
                platformSecretKey: 'API_KEY',
                versionMode: 'pinned',
            })
        ).toThrow()
    })

    it('freezes routes and registry additions', () => {
        const route = (contract: {
            '~orpc': { meta: Record<string, unknown> }
        }) =>
            (contract['~orpc'].meta as Record<string, Record<string, unknown>>)[
                '~openapi'
            ]
        expect(route(secretBindingsListContract as never)).toMatchObject({
            method: 'GET',
            path: '/v1/secret-bindings',
        })
        expect(route(secretBindingResolveContract as never)).toMatchObject({
            method: 'POST',
            path: '/v1/secret-bindings/resolve',
        })
        expect(route(runtimeStepUpIssueContract as never)).toMatchObject({
            method: 'POST',
            path: '/v1/secrets/step-up',
        })
        expect(
            route(domainAppSecretBindingsListContract as never)
        ).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/secret-bindings',
        })
        expect(
            route(domainAppSecretBindingResolveContract as never)
        ).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/secret-bindings/resolve',
        })
        expect(route(domainAppStepUpIssueContract as never)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/secrets/step-up',
        })
        expect(Object.keys(runtimePlatformSecretBindingsContract)).toEqual([
            'bindings',
            'stepUp',
        ])
        expect(
            PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS.map(
                (entry) => ({
                    id: entry.id,
                    method: entry.method,
                    path: entry.path,
                    action: entry.action,
                    feature: entry.feature,
                    scope: entry.scope,
                    servedBy: entry.servedBy,
                    mutation: 'mutation' in entry ? entry.mutation : undefined,
                })
            )
        ).toEqual([
            {
                id: 'secretBindings.list',
                method: 'GET',
                path: '/v1/secret-bindings',
                action: 'secretBindings.list',
                feature: 'secrets',
                scope: 'secrets.metadata',
                servedBy: 'runtime',
                mutation: undefined,
            },
            {
                id: 'secretBindings.resolve',
                method: 'POST',
                path: '/v1/secret-bindings/resolve',
                action: 'secretBindings.resolve',
                feature: 'secrets',
                scope: 'secrets.read',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'stepUp.issue',
                method: 'POST',
                path: '/v1/secrets/step-up',
                action: 'stepUp.issue',
                feature: 'secrets',
                scope: 'secrets.read',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
    })

    it('emits OpenAPI paths for the runtime and domain routes', async () => {
        const document = (await generator.generate(
            oc.router({
                secretBindings: runtimePlatformSecretBindingsContract,
            }),
            { base: { info: { title: 'test', version: '1' } } }
        )) as unknown as { paths?: Record<string, unknown> }
        expect(Object.keys(document.paths ?? {})).toEqual(
            expect.arrayContaining([
                '/v1/secret-bindings',
                '/v1/secret-bindings/resolve',
                '/v1/secrets/step-up',
            ])
        )
    })
})
