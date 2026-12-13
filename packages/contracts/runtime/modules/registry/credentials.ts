import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * C05 / FEAT-041 — per-project registry push/pull credentials.
 *
 * ── WHY THESE LIVE IN THE REGISTRY GROUP ────────────────────────────────────
 * A project credential is a registry fact, not a build fact: the build path and
 * the pull path both resolve it through `RegistryCredential`/`imageRegistryHost`,
 * and the retention surface lists images in the same registry. Keeping one group
 * means one place decides which credential an image uses.
 *
 * ── THE SECRET IS WRITE-ONLY ────────────────────────────────────────────────
 * `password` is accepted on save and never returned. The read model carries
 * `hasPassword`; the column is sealed at rest. Omit `password` on an update to
 * keep the stored value.
 *
 * Every exported symbol is prefixed `projectRegistry…` so the package barrel can
 * `export *` without colliding with `embeddedRegistry…`.
 */

export const projectRegistryCredentialSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    /** The registry host the credential serves (`ghcr.io`, `registry.example:5000`). */
    host: z.string(),
    username: z.string(),
    /** The password/token is sealed and write-only. */
    hasPassword: z.boolean(),
    isActive: z.boolean(),
    /** Whether a registry call used it; null when nothing recorded a use. */
    lastUsedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ProjectRegistryCredential = z.output<
    typeof projectRegistryCredentialSchema
>

export const projectRegistryCredentialListSchema = z.object({
    credentials: z.array(projectRegistryCredentialSchema),
})
export type ProjectRegistryCredentialList = z.output<
    typeof projectRegistryCredentialListSchema
>

/** A host is unique per project; it is normalized before storage. */
export const projectRegistryCredentialSaveSchema = z.object({
    projectId: z.uuid(),
    name: z.string().trim().min(1).max(120),
    host: z.string().trim().min(1).max(255),
    username: z.string().trim().min(1).max(255),
    /** Omit to keep the stored secret on update; required on create. */
    password: z.string().min(1).max(4_096).optional(),
    isActive: z.boolean().optional(),
})
export type ProjectRegistryCredentialSave = z.input<
    typeof projectRegistryCredentialSaveSchema
>

export const projectRegistryCredentialRemoveSchema = z.object({
    removed: z.literal(true),
})
export type ProjectRegistryCredentialRemove = z.output<
    typeof projectRegistryCredentialRemoveSchema
>

const credentialOps = standard.zod(
    projectRegistryCredentialSchema,
    'projectRegistryCredential'
)
const credentialListOps = standard.zod(
    projectRegistryCredentialListSchema,
    'projectRegistryCredentialList'
)
const credentialRemoveOps = standard.zod(
    projectRegistryCredentialRemoveSchema,
    'projectRegistryCredentialRemove'
)

/** GET /builds/registry/credentials?projectId=… */
export const projectRegistryCredentialListContract = credentialListOps
    .list()
    .path('/builds/registry/credentials')
    .input((b) => b.query(z.object({ projectId: z.uuid() })))
    .output(projectRegistryCredentialListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /builds/registry/credentials — create (no `id`) or update (with `id`). */
export const projectRegistryCredentialSaveContract = credentialOps
    .create()
    .path('/builds/registry/credentials')
    .input((b) =>
        b.body(
            projectRegistryCredentialSaveSchema.extend({
                id: z.uuid().optional(),
            })
        )
    )
    .output(projectRegistryCredentialSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /builds/registry/credentials/{id}?projectId=… */
export const projectRegistryCredentialRemoveContract = credentialRemoveOps
    .delete()
    .path('/builds/registry/credentials/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .query(z.object({ projectId: z.uuid() }))
    )
    .output(projectRegistryCredentialRemoveSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectRegistryCredentialContract = oc.router({
    list: projectRegistryCredentialListContract,
    save: projectRegistryCredentialSaveContract,
    remove: projectRegistryCredentialRemoveContract,
})

export type ProjectRegistryCredentialContract =
    typeof projectRegistryCredentialContract
