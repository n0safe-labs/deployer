import { describe, expect, it } from 'vitest'

import {
    bffSecretRotationContract,
    bffSecretRotationHealthContract,
    secretRotationPolicySchema,
    secretRotationTargetKindSchema,
} from './secret-rotation'

type ValidateFn = (
    input: unknown
) => Promise<{ issues?: unknown }> | { issues?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

describe('the BFF secret rotation contract', () => {
    it('exposes every policy, lease, health and reveal procedure', () => {
        expect(bffSecretRotationContract.policies.list).toBeDefined()
        expect(bffSecretRotationContract.policies.create).toBeDefined()
        expect(bffSecretRotationContract.policies.get).toBeDefined()
        expect(bffSecretRotationContract.policies.update).toBeDefined()
        expect(bffSecretRotationContract.policies.delete).toBeDefined()
        expect(bffSecretRotationContract.policies.rotateNow).toBeDefined()
        expect(bffSecretRotationContract.policies.runs).toBeDefined()
        expect(bffSecretRotationContract.policies.leases).toBeDefined()
        expect(bffSecretRotationContract.leases.reveal).toBeDefined()
        expect(bffSecretRotationContract.health).toBeDefined()
    })

    it('accepts the empty query the OpenAPI codec sends to health', async () => {
        const schema = bffSecretRotationHealthContract['~orpc']
            .inputSchemas?.[0] as StandardSchemaLike | undefined
        expect(schema).toBeDefined()
        const result = await schema?.['~standard'].validate({})
        expect(result).not.toHaveProperty('issues')
    })

    it('reuses the runtime target kinds and policy shape', () => {
        expect(secretRotationTargetKindSchema.options).toEqual([
            'environment_variable',
            'managed_database_user',
            'api_key',
            'provider_credential',
        ])
        expect(secretRotationPolicySchema.shape.targetKind.options).toEqual(
            secretRotationTargetKindSchema.options
        )
    })
})
