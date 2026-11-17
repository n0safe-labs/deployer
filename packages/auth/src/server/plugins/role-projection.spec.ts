import { describe, expect, it } from 'vitest'

import { deployerUserSchemaPlugin } from './schema'

/**
 * `AUTH-052`: `role` is a projection, not a client-writable field.
 *
 * The plugin is what `better-auth generate` reads, and `input: false` is what removes the field from
 * the accepted payloads (`sign-up`, `update-user`). If this flips back to writable, a caller names its
 * own platform role again — the escalation the identity service's `Grants` exists to prevent.
 */
describe('deployer user schema', () => {
    it('declares `role` as server-written, with the baseline default', () => {
        const fields = deployerUserSchemaPlugin().schema.user.fields

        expect(fields.role).toMatchObject({
            type: 'string',
            required: true,
            defaultValue: 'user',
            input: false,
        })
    })

    it('declares the ban columns as server-written too', () => {
        const fields = deployerUserSchemaPlugin().schema.user.fields

        for (const field of ['banned', 'banReason', 'banExpires'] as const) {
            expect(fields[field]).toMatchObject({ input: false })
        }
    })
})
