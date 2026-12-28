import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only identity reads over identity-owned rows (`organization_member`,
 * `user`). Every call needs a signed system-actor claim addressed to identity;
 * answers carry ids and names only, never credentials or secrets.
 */

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const identityInternalReadsOrganizationMembershipInputSchema = z.object({
    organizationId: z.string().min(1).max(300),
    userId: z.string().min(1).max(300),
})

export const identityInternalReadsOrganizationMembershipOutputSchema = z.object(
    {
        memberId: z.string().nullable(),
    }
)

export const identityInternalReadsUserByEmailInputSchema = z.object({
    email: z.string().min(1).max(320),
})

export const identityInternalReadsUserByEmailOutputSchema = z.object({
    userId: z.string().nullable(),
})

export const identityInternalReadsUserNamesByIdsInputSchema = z.object({
    ids: z.array(z.string().min(1).max(300)).max(500),
})

export const identityInternalReadsUserNameSchema = z.object({
    id: z.string(),
    name: z.string(),
})

export const identityInternalReadsUserNamesByIdsOutputSchema = z.object({
    users: z.array(identityInternalReadsUserNameSchema),
})

export const identityInternalReadsUserEmailByIdInputSchema = z.object({
    userId: z.string().min(1).max(300),
})

export const identityInternalReadsUserEmailByIdOutputSchema = z.object({
    email: z.string().nullable(),
})

export const identityInternalReadsEncryptedColumnKeyCountsOutputSchema =
    z.object({
        columns: z.array(
            z.object({
                table: z.string(),
                column: z.string(),
                byKey: z.record(z.string(), z.number()),
            })
        ),
        totals: z.record(z.string(), z.number()),
    })

export type IdentityInternalReadsEncryptedColumnKeyCountsOutput = z.infer<
    typeof identityInternalReadsEncryptedColumnKeyCountsOutputSchema
>

export const identityInternalReadsContract = oc
    .meta(
        openapi({
            tags: ['Identity internal reads'],
            prefix: '/internal/identity/reads',
        })
    )
    .router({
        organizationMembership: standard
            .zod(
                identityInternalReadsOrganizationMembershipOutputSchema,
                'identityInternalReadsOrganizationMembership'
            )
            .create()
            .path('/organization-membership')
            .input((b) =>
                b.body(
                    identityInternalReadsOrganizationMembershipInputSchema
                )
            )
            .output(identityInternalReadsOrganizationMembershipOutputSchema)
            .errors(errors)
            .build(),
        userByEmail: standard
            .zod(
                identityInternalReadsUserByEmailOutputSchema,
                'identityInternalReadsUserByEmail'
            )
            .create()
            .path('/user-by-email')
            .input((b) => b.body(identityInternalReadsUserByEmailInputSchema))
            .output(identityInternalReadsUserByEmailOutputSchema)
            .errors(errors)
            .build(),
        userNamesByIds: standard
            .zod(
                identityInternalReadsUserNamesByIdsOutputSchema,
                'identityInternalReadsUserNamesByIds'
            )
            .create()
            .path('/user-names-by-ids')
            .input((b) =>
                b.body(identityInternalReadsUserNamesByIdsInputSchema)
            )
            .output(identityInternalReadsUserNamesByIdsOutputSchema)
            .errors(errors)
            .build(),
        userEmailById: standard
            .zod(
                identityInternalReadsUserEmailByIdOutputSchema,
                'identityInternalReadsUserEmailById'
            )
            .create()
            .path('/user-email-by-id')
            .input((b) => b.body(identityInternalReadsUserEmailByIdInputSchema))
            .output(identityInternalReadsUserEmailByIdOutputSchema)
            .errors(errors)
            .build(),
        encryptedColumnKeyCounts: standard
            .zod(
                identityInternalReadsEncryptedColumnKeyCountsOutputSchema,
                'identityInternalReadsEncryptedColumnKeyCounts'
            )
            .create()
            .path('/encrypted-column-key-counts')
            .input((b) => b.body(z.object({})))
            .output(identityInternalReadsEncryptedColumnKeyCountsOutputSchema)
            .errors(errors)
            .build(),
    })

export type IdentityInternalReadsContract = typeof identityInternalReadsContract
