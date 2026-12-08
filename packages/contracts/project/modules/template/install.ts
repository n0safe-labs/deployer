import z from 'zod/v4'

import {
    templateInstallInputSchema as storedInstallInputSchema,
    templateInstallationSchema,
    templateVersionSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const templateInstallOps = standard.zod(
    templateInstallationSchema,
    'templateInstallation'
)

/**
 * What `template.install` accepts.
 *
 * ── WHY `target` IS GONE ────────────────────────────────────────────────────
 * Node facts typed by the caller are a WHAT-IF preview, never an install gate: a
 * caller can claim `arm64` for an `amd64` host, and the server cannot verify it.
 * The install evaluates only facts the platform itself reports (none are exposed
 * for architecture/engine/images today), so a declared requirement is `unknown`
 * and the install warns instead of trusting the caller. The screen's detail read
 * still accepts `target` for the preview.
 *
 * ── WHY `idempotencyKey` EXISTS ─────────────────────────────────────────────
 * A retried install (a timeout, a dropped connection, a double submit) must not
 * create a second project/service/database. The caller sends one key for the
 * whole attempt; a second request with the key returns the first installation.
 * The managed database itself is keyed by the service row, whose id is unique.
 */
export const templateInstallInputSchema = storedInstallInputSchema
    .omit({ target: true })
    .extend({
        /**
         * The version the caller picked. The service resolves it against the
         * stored rows and refuses a mismatch, so an install never records a
         * version the operator did not choose.
         */
        version: templateVersionSchema.optional(),
        /** Stable for one install attempt; a retry reuses it. */
        idempotencyKey: z.string().min(1).max(200).optional(),
    })

export type TemplateInstallInput = z.infer<typeof templateInstallInputSchema>

/** POST /templates/install — create the REAL rows a template describes, then provision. */
export const templateInstallContract = templateInstallOps
    .create()
    .path('/install')
    .input((b) => b.body(templateInstallInputSchema))
    .output(templateInstallationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /templates/installations — install history for a project or template. */
export const templateListInstallationsContract = templateInstallOps
    .list()
    .path('/installations')
    .input((b) =>
        b.query(
            z.object({
                projectId: z.uuid().optional(),
                templateId: z.uuid().optional(),
            })
        )
    )
    .output(z.object({ data: z.array(templateInstallationSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
