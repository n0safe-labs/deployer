import { Context } from 'effect'

import type { S3Fetch } from '@deployer/capabilities'

/**
 * The HTTP/clock seam for the policy and credential product surface. The
 * policy service signs its own `?policy` requests with the operator's root
 * credentials, so it needs the same recording-fetch seam the bucket clients
 * use. Production leaves `fetch` unset (global `fetch`) and uses the real clock.
 */
export type StorageProductTransportShape = {
    readonly fetch?: S3Fetch
    readonly now: () => Date
}

export class StorageProductTransport extends Context.Service<
    StorageProductTransport,
    StorageProductTransportShape
>()('runtime/StorageProductTransport') {}
