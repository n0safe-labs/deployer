import { describe, expect, it } from 'vitest'

import { projectCreateContract, projectCreateInputSchema } from './create'

/**
 * The create contract is the boundary a dashboard POST hits first: an
 * over-strict schema here shows up as a 400 for a body the service accepts.
 *
 * `description` was required and `baseDomain` was `unwrap()`ed (so `null` was
 * rejected), which made `{ name, description }` and the form's `baseDomain: null`
 * fail before the project service ever saw them.
 */

type ValidateFn = (input: unknown) => Promise<{
    issues?: unknown
    value?: unknown
}>

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(): ValidateFn {
    const descriptor = (
        projectCreateContract as unknown as {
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

describe('project create input', () => {
    it('accepts the normal body the dashboard sends', async () => {
        const result = await validate({
            name: 'e2e-deploy',
            description: 'e2e',
        })
        expect(result.issues).toBeUndefined()
        expect(result.value).toMatchObject({ name: 'e2e-deploy' })
    })

    it('accepts an omitted description and a null one', async () => {
        expect((await validate({ name: 'x' })).issues).toBeUndefined()
        expect(
            (await validate({ name: 'x', description: null })).issues
        ).toBeUndefined()
    })

    it('accepts null for every nullable optional field', async () => {
        const result = await validate({
            name: 'x',
            description: null,
            baseDomain: null,
            settings: null,
            network: null,
        })
        expect(result.issues).toBeUndefined()
    })

    it('still requires a name', async () => {
        expect((await validate({ description: 'x' })).issues).toBeDefined()
    })

    it('is the schema the exported input uses', () => {
        expect(projectCreateInputSchema.parse({ name: 'x' })).toMatchObject({
            name: 'x',
        })
    })
})
