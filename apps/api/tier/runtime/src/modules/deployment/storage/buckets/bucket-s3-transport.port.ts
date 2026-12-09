import { Context } from 'effect'

import type { S3Fetch } from '@deployer/capabilities'

/**
 * The HTTP/clock seam for the S3 and admin clients. Production leaves `fetch`
 * unset (global `fetch`) and uses the real clock; a spec supplies a recording
 * fetch and a fixed clock without touching either client's implementation.
 */
export type BucketS3TransportShape = {
    readonly fetch?: S3Fetch
    readonly now: () => Date
}

export class BucketS3Transport extends Context.Service<
    BucketS3Transport,
    BucketS3TransportShape
>()('runtime/BucketS3Transport') {}
