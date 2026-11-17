import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Registry-less image distribution (NET-079): peers serve the content-addressed blobs their node already holds.
 *
 * The digest IS the address and the integrity check. A blob is only stored after its bytes hash to the digest, and
 * only loaded into the engine after the same check, so a corrupted transfer is refused rather than run. Base64 keeps
 * the transport one JSON envelope; large layers are the reason to move to a chunk/stream procedure (a `ponytail`
 * ceiling worth naming, not a hidden assumption).
 */

export const imageDigestSchema = z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/, 'a digest is sha256:<64 lowercase hex>')

/** 64 MiB decoded: one blob per call, bounded so a peer cannot make this agent buffer an unbounded body. */
export const MAX_IMAGE_BLOB_BYTES = 64 * 1024 * 1024
const MAX_BLOB_BASE64 = Math.ceil((MAX_IMAGE_BLOB_BYTES * 4) / 3) + 4

export const meshImagesHaveSchema = z.object({
    /** Digests this node holds, in digest order. Never bytes. */
    digests: z.array(imageDigestSchema).max(4096),
})

export type MeshImagesHave = z.infer<typeof meshImagesHaveSchema>

const haveOps = standard.zod(meshImagesHaveSchema, 'meshImagesHave')

/** Which images this node can serve. Read-only, on the peer door. */
export const meshImagesHaveContract = haveOps
    .list()
    .path('/images/have')
    .input(z.object({}))
    .output(meshImagesHaveSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshImageBlobSchema = z.object({
    digest: imageDigestSchema,
    /** The blob, base64. The receiver MUST hash it and refuse a mismatch. */
    data: z.string().max(MAX_BLOB_BASE64),
})

export type MeshImageBlob = z.infer<typeof meshImageBlobSchema>

const blobOps = standard.zod(meshImageBlobSchema, 'meshImageBlob')

/** One blob by digest. Null-typed failure when this peer does not have it. */
export const meshImagesBlobContract = blobOps
    .list()
    .path('/images/blob')
    .input(z.object({ digest: imageDigestSchema }))
    .output(meshImageBlobSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshImagesPutInput = z.object({
    digest: imageDigestSchema,
    data: z.string().max(MAX_BLOB_BASE64),
})

export type MeshImagesPutInput = z.infer<typeof meshImagesPutInput>

export const meshImagesPutResultSchema = z.object({
    digest: imageDigestSchema,
    size: z.number().int().nonnegative(),
    /** False when this node already held the same digest. */
    stored: z.boolean(),
})

export type MeshImagesPutResult = z.infer<typeof meshImagesPutResultSchema>

const putOps = standard.zod(meshImagesPutResultSchema, 'meshImagesPut')

/**
 * Stores a blob the node's runner built. Served on the ADMIN door: it writes to the node, so a peer may not call
 * it. The bytes are hashed before anything is written.
 */
export const meshImagesPutContract = putOps
    .create()
    .path('/images/put')
    .input((b) => b.body(meshImagesPutInput))
    .output(meshImagesPutResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The images group the peer door serves: `have` (what this node holds) and `blob` (one by digest). */
export const meshImagesContract = oc
    .meta(openapi({ tags: ['Mesh images'], prefix: '/mesh/images' }))
    .router({
        blob: meshImagesBlobContract,
        have: meshImagesHaveContract,
    })

export const meshImagesPullInput = z.object({ digest: imageDigestSchema })

export const meshImagesPullResultSchema = z.object({
    digest: imageDigestSchema,
    /** The node the blob came from, or 'local' when it was already here. */
    source: z.string().min(1),
})

export type MeshImagesPullResult = z.infer<typeof meshImagesPullResultSchema>

const pullOps = standard.zod(meshImagesPullResultSchema, 'meshImagesPull')

/**
 * Fetches a digest this node does not hold from a peer and stores it after verification. Served on the ADMIN door:
 * the runner (or an operator) asks for it before scheduling a task that needs the image.
 */
export const meshImagesPullContract = pullOps
    .create()
    .path('/images/pull')
    .input((b) => b.body(meshImagesPullInput))
    .output(meshImagesPullResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
