import { describe, expect, it } from 'vitest'

import { projectUpdateEnvironmentContract } from './update'

/**
 * The update boundary (PROJ-065): a patch may omit any field, but a key the
 * entity does not own must be a 400 instead of a silently dropped field, and
 * `rules`/`trigger` keep the entity schemas' strictness.
 */

type ValidateFn = (input: unknown) => Promise<{
    issues?: unknown
    value?: unknown
}>

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(): ValidateFn {
    const descriptor = (
        projectUpdateEnvironmentContract as unknown as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': { validate: ValidateFn }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return (input) => schema['~standard'].validate(input)
}

const validate = contractInputSchema()
const validateBody = (body: unknown) =>
    validate({
        params: {
            id: '00000000-0000-4000-8000-000000000001',
            environmentId: '00000000-0000-4000-8000-000000000002',
        },
        body,
    })

describe('project environment update input', () => {
    it('accepts a partial patch', async () => {
        expect((await validateBody({ name: 'qa-2' })).issues).toBeUndefined()
    })

    it('accepts clearing the trigger with null', async () => {
        expect((await validateBody({ trigger: null })).issues).toBeUndefined()
    })

    it('accepts a full rules object', async () => {
        const result = await validateBody({
            rules: { autoDeployEnabled: false, replicas: { min: 2, max: 2 } },
        })
        expect(result.issues).toBeUndefined()
    })

    it('rejects an invalid rules patch', async () => {
        const result = await validateBody({ rules: { replicas: { min: -1 } } })
        expect(result.issues).toBeDefined()
    })

    it('rejects a trigger without a source', async () => {
        const result = await validateBody({ trigger: { ttlHours: 4 } })
        expect(result.issues).toBeDefined()
    })

    it('rejects a key the entity does not own', async () => {
        const result = await validateBody({ status: 'healthy' })
        expect(result.issues).toBeDefined()
    })
})
