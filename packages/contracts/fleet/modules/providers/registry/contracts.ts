/**
 * Container Registry Contracts (CLUSTER-050)
 *
 * CRUD for the registry credentials the platform pulls from and pushes to, under
 * `orpc.providers.registry.*`.
 *
 * The password/token is write-only: it appears in the create/update INPUTS and in NO output. `registrySchema`
 * is the read model, deliberately without a credential field, so an API response cannot carry a secret.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

/** The registry as clients see it: every non-secret column. */
export const registrySchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    /** Image host this credential serves: `ghcr.io`, `registry.example:5000`, `docker.io`. */
    host: z.string().min(1),
    username: z.string().min(1),
    isActive: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type RegistryView = z.infer<typeof registrySchema>

export const createRegistryInputSchema = z.object({
    name: z.string().min(1, 'Name is required'),
    host: z.string().min(1, 'Registry host is required'),
    username: z.string().min(1, 'Username is required'),
    /** Token or password. Encrypted at rest; never returned. */
    password: z.string().min(1, 'Password or token is required'),
    isActive: z.boolean().optional(),
})
export type CreateRegistryInput = z.infer<typeof createRegistryInputSchema>

export const updateRegistryInputSchema = z.object({
    name: z.string().min(1).optional(),
    host: z.string().min(1).optional(),
    username: z.string().min(1).optional(),
    /** Send only to rotate the credential. */
    password: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
})
export type UpdateRegistryInput = z.infer<typeof updateRegistryInputSchema>

/** Result of a live `GET /v2/` probe with the stored credential. */
export const registryConnectionResultSchema = z.object({
    reachable: z.boolean(),
    status: z.number().int().nullable(),
    detail: z.string().nullable(),
})
export type RegistryConnectionResult = z.infer<
    typeof registryConnectionResultSchema
>

const registryOps = standard.zod(registrySchema, 'registry')

export const registriesListContract = registryOps
    .list()
    .path('/registries')
    .input(z.object({}))
    .output(z.object({ registries: z.array(registrySchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registriesCreateContract = registryOps
    .create()
    .path('/registries')
    .input((b) => b.body(createRegistryInputSchema))
    .output(registrySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registriesUpdateContract = registryOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/registries/${p('id', z.string())}`)
            .body(updateRegistryInputSchema)
    )
    .output(registrySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registriesDeleteContract = registryOps
    .delete()
    .input((b) => b.params((p) => p`/registries/${p('id', z.string())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Live probe: does the stored credential authenticate against the registry's API? */
export const registriesCheckConnectionContract = registryOps
    .read()
    .input((b) => b.params((p) => p`/registries/${p('id', z.string())}/check`))
    .output(registryConnectionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryContract = {
    list: registriesListContract,
    create: registriesCreateContract,
    update: registriesUpdateContract,
    delete: registriesDeleteContract,
    checkConnection: registriesCheckConnectionContract,
}

export type RegistryContract = typeof registryContract
