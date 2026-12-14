import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    embeddedRegistryConnectionResultSchema,
    embeddedRegistryRotationResultSchema,
    embeddedRegistryStatusSchema,
} from '@deployer/runtime-contracts'

/**
 * Registries — screen-shaped procedures for the dashboard's `/settings/registries` screen.
 *
 * ── WHAT THE SCREEN READS ───────────────────────────────────────────────────
 * Fleet's registry credential inventory: the accounts deployments pull from and push to.
 * The credential itself is write-only (fleet's read model has no password field), so nothing
 * here can carry a secret.
 *
 * ── WHY `kind` IS DERIVED HERE AND NOT STORED ───────────────────────────────
 * Fleet stores one fact: the image host a credential serves (`ghcr.io`, `registry.example:5000`,
 * `docker.io`). The screen groups the well-known hosts into a type for its picker and its Type
 * column; mapping the host once here keeps the browser from restating the taxonomy.
 *
 * ── WHAT THE SCREEN DOES NOT GET ────────────────────────────────────────────
 * There is no stored "last used" and no persisted connectivity verdict: fleet records neither.
 * The screen says "not reported" for those and asks `check` for a live probe of one saved
 * credential, which is the only connectivity answer the API can actually give.
 *
 * Every exported symbol is prefixed `registry…` so `index.ts` can `export *` without collisions.
 */

/** The well-known hosts the picker offers, plus `custom` for any other image host. */
export const registryKindSchema = z.enum([
    'dockerhub',
    'ghcr',
    'gitlab',
    'quay',
    'custom',
])
export type RegistryKind = z.output<typeof registryKindSchema>

/** One saved credential as the screen renders it. Never the token. */
export const registryRowSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    /** The image host the credential serves, already normalized (`docker.io`, `ghcr.io`). */
    host: z.string().min(1),
    username: z.string(),
    isActive: z.boolean(),
    /**
     * Whether a token/password is stored. Optional because fleet's read model
     * does not expose the credential column yet: `undefined` means "the read
     * cannot confirm it", never "none".
     */
    hasPassword: z.boolean().optional(),
    /** Derived from `host`; see the module note. */
    kind: registryKindSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type RegistryRow = z.output<typeof registryRowSchema>

export const registryListSchema = z.object({
    registries: z.array(registryRowSchema),
})
export type RegistryList = z.output<typeof registryListSchema>

export const registryCreateBodySchema = z.object({
    name: z.string().min(1, 'Name is required'),
    /** A host or an address; fleet normalizes it before storing. */
    host: z.string().min(1, 'Registry host is required'),
    username: z.string().min(1, 'Username is required'),
    /** Token or password. Encrypted at rest; never returned. */
    password: z.string().min(1, 'Password or token is required'),
    isActive: z.boolean().optional(),
})
export type RegistryCreateBody = z.input<typeof registryCreateBodySchema>

/** Omitting `password` keeps the stored credential; sending one rotates it. */
export const registryUpdateBodySchema = registryCreateBodySchema.partial()
export type RegistryUpdateBody = z.input<typeof registryUpdateBodySchema>

/** One live `GET /v2/` probe with the stored credential, stamped when it ran. */
export const registryCheckSchema = z.object({
    reachable: z.boolean(),
    /** The registry's HTTP status; null when the request itself did not complete. */
    status: z.number().int().nullable(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
})
export type RegistryCheck = z.output<typeof registryCheckSchema>

export const registryRemovedSchema = z.object({ removed: z.literal(true) })
export type RegistryRemoved = z.output<typeof registryRemovedSchema>

/**
 * Services that pull an image from one saved registry host.
 *
 * The scan runs server-side over the project service rows; the dialog names
 * the dependants and the delete is refused while one exists.
 */
export const registryDependantsSchema = z.object({
    id: z.string().min(1),
    host: z.string().min(1),
    services: z.array(
        z.object({
            id: z.string().min(1),
            name: z.string(),
            image: z.string(),
        })
    ),
    /** True when the scan stopped early; `services` is what it could see. */
    truncated: z.boolean(),
})
export type RegistryDependants = z.output<typeof registryDependantsSchema>

/**
 * FEAT-042 — the read-only image browser.
 *
 * The screen never sees a credential: fleet resolves the stored token itself, and these answers
 * carry only the registry's public facts. `supported: false` is the honest catalog answer (Docker
 * Hub and GHCR do not expose `_catalog`); the sheet then asks for a repository by name instead of
 * drawing an empty list.
 */
export const registryBrowseRefSchema = z.object({
    id: z.string().min(1),
    host: z.string().min(1),
    kind: registryKindSchema,
})
export type RegistryBrowseRef = z.output<typeof registryBrowseRefSchema>

export const registryRepositoriesSchema = z.object({
    registry: registryBrowseRefSchema,
    supported: z.boolean(),
    /** Why the catalog is unavailable; null when it is supported. */
    reason: z.string().nullable(),
    repositories: z.array(z.string()),
    nextCursor: z.string().nullable(),
    /** Names the local search examined; may exceed the returned page. */
    scanned: z.number().int().nonnegative(),
    truncated: z.boolean(),
})
export type RegistryRepositories = z.output<typeof registryRepositoriesSchema>

export const registryTagSchema = z.object({
    name: z.string().min(1),
    digest: z.string().nullable(),
    mediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    /** False when the tag exists but its manifest could not be read. */
    resolved: z.boolean(),
})
export type RegistryTag = z.output<typeof registryTagSchema>

export const registryTagsSchema = z.object({
    registry: registryBrowseRefSchema,
    repository: z.string().min(1),
    tags: z.array(registryTagSchema),
    nextCursor: z.string().nullable(),
})
export type RegistryTags = z.output<typeof registryTagsSchema>

export const registryManifestSchema = z.object({
    registry: registryBrowseRefSchema,
    repository: z.string().min(1),
    reference: z.string().min(1),
    digest: z.string().min(1),
    mediaType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    /** A tag-pinned reference ready to prefill a service source. */
    image: z.string().min(1),
})
export type RegistryManifestResult = z.output<typeof registryManifestSchema>

const registryEntityOps = standard.zod(registryRowSchema, 'registry')
const embeddedRegistryOps = standard.zod(
    embeddedRegistryStatusSchema,
    'embeddedRegistry'
)
const embeddedRegistryRotationOps = standard.zod(
    embeddedRegistryRotationResultSchema,
    'embeddedRegistryRotation'
)
const embeddedRegistryConnectionOps = standard.zod(
    embeddedRegistryConnectionResultSchema,
    'embeddedRegistryConnection'
)
const registryIdOps = standard.zod(
    z.object({ id: z.string().min(1) }),
    'registryRow'
)
const registryListOps = standard.zod(registryListSchema, 'registryList')
const registryCheckOps = standard.zod(registryCheckSchema, 'registryCheck')
const registryRemoveOps = standard.zod(registryRemovedSchema, 'registryRemove')
const registryDependantsOps = standard.zod(
    registryDependantsSchema,
    'registryDependants'
)
const registryRepositoriesOps = standard.zod(
    registryRepositoriesSchema,
    'registryRepositories'
)
const registryTagsOps = standard.zod(registryTagsSchema, 'registryTags')
const registryManifestOps = standard.zod(
    registryManifestSchema,
    'registryManifest'
)

const idParams = z.object({ id: z.string().min(1) })

const repositoryQuery = z.object({
    id: z.string().min(1),
    q: z.string().max(200).optional(),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})

const tagsQuery = z.object({
    id: z.string().min(1),
    repository: z.string().min(1).max(1000),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
})

const manifestQuery = z.object({
    id: z.string().min(1),
    repository: z.string().min(1).max(1000),
    reference: z.string().min(1).max(500),
})

/** Every saved credential, with the type derived from its host. */
export const registryListContract = registryListOps
    .list()
    .path('/settings/registries')
    .input(z.object({}).optional())
    .output(registryListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Save a new credential. A host that already has one is refused by fleet. */
export const registryCreateContract = registryEntityOps
    .create()
    .path('/settings/registries')
    .input((b) => b.body(registryCreateBodySchema))
    .output(registryRowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Patch a saved credential. The row comes back so the table can redraw without a refetch. */
export const registryUpdateContract = registryIdOps
    .patch()
    .path('/settings/registries/{id}')
    .input((b) => b.params(idParams).body(registryUpdateBodySchema))
    .output(registryRowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete a credential. Refused while a service still pulls from its host. */
export const registryRemoveContract = registryRemoveOps
    .delete()
    .path('/settings/registries/{id}')
    .input((b) => b.params(idParams))
    .output(registryRemovedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Which services pull from this registry's host, named for the delete dialog. */
export const registryDependantsContract = registryDependantsOps
    .read()
    .path('/settings/registries/{id}/dependants')
    .input((b) => b.params(idParams))
    .output(registryDependantsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Probe one saved credential against the registry's API. Reports, never raises an upstream failure. */
export const registryCheckContract = registryCheckOps
    .read()
    .path('/settings/registries/{id}/check')
    .input((b) => b.params(idParams))
    .output(registryCheckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * FEAT-043 — the optional embedded OCI registry.
 *
 * These are the screen's view of runtime's `registry` namespace; the shapes are runtime's (no
 * screen-only fields are invented), so the phase, URL, volume and daemon-trust facts cannot drift
 * from the service that owns them. `rotate` answers identity and time only: the generated password
 * is sealed and never readable through this API.
 */
const registryEmbeddedStatusContract = embeddedRegistryOps
    .read()
    .path('/settings/registries/embedded')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const registryEmbeddedEnableContract = embeddedRegistryOps
    .create()
    .path('/settings/registries/embedded/enable')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const registryEmbeddedDisableContract = embeddedRegistryOps
    .create()
    .path('/settings/registries/embedded/disable')
    .input(z.object({}))
    .output(embeddedRegistryStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const registryEmbeddedRotateContract = embeddedRegistryRotationOps
    .create()
    .path('/settings/registries/embedded/rotate')
    .input(z.object({}))
    .output(embeddedRegistryRotationResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const registryEmbeddedTestContract = embeddedRegistryConnectionOps
    .create()
    .path('/settings/registries/embedded/test')
    .input(z.object({}))
    .output(embeddedRegistryConnectionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** List repositories; `supported: false` carries the registry's reason rather than an empty page. */
export const registryRepositoriesContract = registryRepositoriesOps
    .list()
    .path('/settings/registries/repositories')
    .input((b) => b.query(repositoryQuery))
    .output(registryRepositoriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One bounded tag page for a repository typed or picked in the browser. */
export const registryTagsContract = registryTagsOps
    .list()
    .path('/settings/registries/tags')
    .input((b) => b.query(tagsQuery))
    .output(registryTagsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Resolve a tag's manifest digest, media type and size without pulling it. */
export const registryManifestContract = registryManifestOps
    .list()
    .path('/settings/registries/manifest')
    .input((b) => b.query(manifestQuery))
    .output(registryManifestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registriesContract = oc.router({
    list: registryListContract,
    create: registryCreateContract,
    update: registryUpdateContract,
    remove: registryRemoveContract,
    dependants: registryDependantsContract,
    check: registryCheckContract,
    embeddedStatus: registryEmbeddedStatusContract,
    embeddedEnable: registryEmbeddedEnableContract,
    embeddedDisable: registryEmbeddedDisableContract,
    embeddedRotate: registryEmbeddedRotateContract,
    embeddedTest: registryEmbeddedTestContract,
    repositories: registryRepositoriesContract,
    tags: registryTagsContract,
    manifest: registryManifestContract,
})
