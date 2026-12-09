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
    /**
     * Whether a token/password is stored. The value itself is never returned;
     * this is the only fact the screen needs to say "saved" vs "none".
     */
    hasPassword: z.boolean(),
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

/**
 * FEAT-042 — the read-only registry browser.
 *
 * `_catalog` is optional in the Docker Registry HTTP API v2: Docker Hub and GHCR do not expose
 * it, and a registry may hide it from a credential. `supported: false` is therefore an ANSWER,
 * not an error, and `reason` says what the registry answered. A repository typed by hand still
 * gets its tags, so an unsupported catalog never blocks the screen.
 */
export const registryRepositoriesSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    /** Whether this registry/credential can list its catalog at all. */
    supported: z.boolean(),
    /** Why the catalog is unavailable; null when `supported` is true. */
    reason: z.string().nullable(),
    /** Full repository names (`acme/api`), never image hosts. */
    repositories: z.array(z.string()),
    /** The registry cursor for the next page, or null at the end. */
    nextCursor: z.string().nullable(),
    /** How many repository names the scan examined (more than the page when searching). */
    scanned: z.number().int().nonnegative(),
    /** True when the scan stopped at its bound before the catalog ended. */
    truncated: z.boolean(),
})
export type RegistryRepositories = z.infer<typeof registryRepositoriesSchema>

/** One tag, with the manifest facts the registry chose to report. */
export const registryTagSchema = z.object({
    name: z.string().min(1),
    /** The manifest digest, or null when the registry did not answer for this tag. */
    digest: z.string().nullable(),
    mediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    /** `Last-Modified` when the registry sends one; no registry exposes a portable tag time. */
    updatedAt: z.string().nullable(),
    /** False when the tag exists but its manifest could not be read. */
    resolved: z.boolean(),
})
export type RegistryTag = z.infer<typeof registryTagSchema>

export const registryTagsSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    /** Lexically ascending, the only stable order for the API's `last` cursor. */
    tags: z.array(registryTagSchema),
    nextCursor: z.string().nullable(),
})
export type RegistryTags = z.infer<typeof registryTagsSchema>

export const registryManifestSchema = z.object({
    registryId: z.string().min(1),
    host: z.string().min(1),
    repository: z.string().min(1),
    /** The tag or digest that was resolved. */
    reference: z.string().min(1),
    digest: z.string().min(1),
    mediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    /** A tag-pinned image reference ready to paste into a service source. */
    image: z.string().min(1),
})
export type RegistryManifest = z.infer<typeof registryManifestSchema>

const registryIdQuerySchema = z.object({
    id: z.string().min(1),
})

const registryBrowseQuerySchema = registryIdQuerySchema.extend({
    /** Case-insensitive substring, matched against repository names locally. */
    q: z.string().max(200).optional(),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})

const registryTagsQuerySchema = registryIdQuerySchema.extend({
    repository: z.string().min(1).max(1000),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
})

const registryManifestQuerySchema = registryIdQuerySchema.extend({
    repository: z.string().min(1).max(1000),
    reference: z.string().min(1).max(500),
})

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

/** List repositories, or say honestly that this registry does not expose a catalog. */
export const registriesRepositoriesContract = registryOps
    .list()
    .path('/registries/repositories')
    .input((b) => b.query(registryBrowseQuerySchema))
    .output(registryRepositoriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Tags of one repository, bounded and lexically ordered. No tag metadata is invented. */
export const registriesTagsContract = registryOps
    .list()
    .path('/registries/tags')
    .input((b) => b.query(registryTagsQuerySchema))
    .output(registryTagsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Resolve one tag's manifest digest, media type and size without pulling the image. */
export const registriesManifestContract = registryOps
    .list()
    .path('/registries/manifest')
    .input((b) => b.query(registryManifestQuerySchema))
    .output(registryManifestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registryContract = {
    list: registriesListContract,
    create: registriesCreateContract,
    update: registriesUpdateContract,
    delete: registriesDeleteContract,
    checkConnection: registriesCheckConnectionContract,
    repositories: registriesRepositoriesContract,
    tags: registriesTagsContract,
    manifest: registriesManifestContract,
}

export type RegistryContract = typeof registryContract
