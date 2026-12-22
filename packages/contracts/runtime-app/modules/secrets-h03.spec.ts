import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeDomainAppContract } from './domain'
import {
    domainAppSecretBindContract,
    domainAppSecretRevokeContract,
    domainAppSecretWriteContract,
    runtimeAppSecretNameSchema,
    runtimeSecretBindInputSchema,
    runtimeSecretBindSchema,
    runtimeSecretBindingSchema,
    runtimeSecretRevokeInputSchema,
    runtimeSecretRevokeSchema,
    runtimeSecretWriteInputSchema,
    runtimeSecretWriteSchema,
    runtimeSecretsBindContract,
    runtimeSecretsContract,
    runtimeSecretsRevokeContract,
    runtimeSecretsWriteContract,
    runtimeSecretKindSchema,
} from '../index'
import { SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS } from './secrets/registry'

const UUID = '00000000-0000-4000-8000-000000000001'
const NOW = '2026-12-16T00:00:00.000Z'

describe('secrets H03 contracts', () => {
    it('adds app_owned secret kind without dropping existing kinds', () => {
        expect(runtimeSecretKindSchema.options).toEqual([
            'environment_variable',
            'secret_reference',
            'external_provider',
            'platform_secret',
            'app_owned',
        ])
    })

    it('validates app secret name, write and bind inputs', () => {
        expect(
            runtimeAppSecretNameSchema.safeParse('API_KEY-1.a').success
        ).toBe(true)
        expect(runtimeAppSecretNameSchema.safeParse('1LEADING').success).toBe(
            false
        )
        expect(runtimeAppSecretNameSchema.safeParse('bad name').success).toBe(
            false
        )
        expect(
            runtimeAppSecretNameSchema.safeParse('a'.repeat(129)).success
        ).toBe(false)

        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: 'secret-value',
                expectedVersion: 2,
                stepUpProof: 'proof',
            }).success
        ).toBe(true)
        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: 'secret-value',
                stepUpProof: 3,
            }).success
        ).toBe(false)
        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: '',
            }).success
        ).toBe(false)
        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: 'x'.repeat(65537),
            }).success
        ).toBe(false)
        expect(
            runtimeSecretWriteInputSchema.safeParse({
                name: 'API_KEY',
                value: 'value',
                extra: true,
            }).success
        ).toBe(false)

        expect(
            runtimeSecretWriteSchema.safeParse({
                ref: 'app-secret:API_KEY',
                name: 'API_KEY',
                version: 1,
                sizeBytes: 5,
                status: 'active',
                createdAt: NOW,
                rotatedAt: null,
            }).success
        ).toBe(true)

        expect(
            runtimeSecretBindInputSchema.safeParse({
                name: 'API_KEY',
                bindingName: 'API_KEY',
                expiresSeconds: 3600,
                stepUpProof: 'proof',
            }).success
        ).toBe(true)
        expect(
            runtimeSecretBindInputSchema.safeParse({
                name: 'API_KEY',
                expiresSeconds: 30,
            }).success
        ).toBe(false)
        expect(
            runtimeSecretBindInputSchema.safeParse({
                name: 'API_KEY',
                expiresSeconds: 2592001,
            }).success
        ).toBe(false)
        expect(
            runtimeSecretBindInputSchema.safeParse({
                name: 'API_KEY',
                unexpected: 1,
            }).success
        ).toBe(false)
    })

    it('validates binding, revoke and route contracts', () => {
        const binding = {
            bindingId: UUID,
            ref: 'app-secret:API_KEY',
            name: 'API_KEY',
            bindingName: 'API_KEY',
            secretVersion: 1,
            status: 'active',
            expiresAt: NOW,
            lease: {
                id: UUID,
                action: 'read',
                status: 'active',
                issuedAt: NOW,
                expiresAt: NOW,
                revokedAt: null,
                usedAt: null,
            },
        }
        expect(runtimeSecretBindingSchema.safeParse(binding).success).toBe(true)
        expect(runtimeSecretBindSchema.safeParse({ binding }).success).toBe(
            true
        )
        expect(
            runtimeSecretRevokeInputSchema.safeParse({
                name: 'API_KEY',
                bindingId: UUID,
                reason: 'cleanup',
            }).success
        ).toBe(true)
        expect(
            runtimeSecretRevokeInputSchema.safeParse({
                name: 'API_KEY',
                reason: 'x'.repeat(201),
            }).success
        ).toBe(false)
        expect(
            runtimeSecretRevokeSchema.safeParse({
                revoked: true,
                ref: 'app-secret:API_KEY',
                revokedBindingIds: [UUID],
                revokedLeaseIds: [],
            }).success
        ).toBe(true)

        expect(runtimeSecretsWriteContract).toBeDefined()
        expect(runtimeSecretsBindContract).toBeDefined()
        expect(runtimeSecretsRevokeContract).toBeDefined()
        expect(domainAppSecretWriteContract).toBeDefined()
        expect(domainAppSecretBindContract).toBeDefined()
        expect(domainAppSecretRevokeContract).toBeDefined()
        expect(Object.keys(runtimeSecretsContract)).toEqual(
            expect.arrayContaining([
                'list',
                'read',
                'rotate',
                'write',
                'bind',
                'revoke',
            ])
        )
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining(['secrets', 'secretRead', 'secretRotate'])
        )
    })

    it('publishes write, bind and revoke on the runtime and domain routers', async () => {
        const generator = new OpenAPIGenerator({
            converters: [new ZodToJsonSchemaConverter()],
        })
        const base = { base: { info: { title: 'test', version: '1' } } }
        const runtimeDoc = (await generator.generate(
            oc.router({ secrets: runtimeSecretsContract }),
            base
        )) as unknown as { paths?: Record<string, Record<string, unknown>> }
        const domainDoc = (await generator.generate(
            oc.router({
                secretWrite: domainAppSecretWriteContract,
                secretBind: domainAppSecretBindContract,
                secretRevoke: domainAppSecretRevokeContract,
            }),
            base
        )) as unknown as { paths?: Record<string, Record<string, unknown>> }
        for (const path of [
            '/v1/secrets/write',
            '/v1/secrets/bind',
            '/v1/secrets/revoke',
        ]) {
            expect(runtimeDoc.paths?.[path]?.post, path).toBeDefined()
        }
        for (const path of [
            '/app/v1/runtime/secrets/write',
            '/app/v1/runtime/secrets/bind',
            '/app/v1/runtime/secrets/revoke',
        ]) {
            expect(domainDoc.paths?.[path]?.post, path).toBeDefined()
        }
    })

    it('registers write, bind and revoke under secrets.write', () => {
        expect(SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'secrets.write',
                method: 'POST',
                path: '/v1/secrets/write',
                action: 'secrets.write',
                feature: 'secrets',
                scope: 'secrets.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'secrets.bind',
                method: 'POST',
                path: '/v1/secrets/bind',
                action: 'secrets.bind',
                feature: 'secrets',
                scope: 'secrets.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'secrets.revoke',
                method: 'POST',
                path: '/v1/secrets/revoke',
                action: 'secrets.revoke',
                feature: 'secrets',
                scope: 'secrets.write',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
    })
})
