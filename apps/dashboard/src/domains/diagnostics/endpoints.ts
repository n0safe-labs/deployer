'use client'

import { orpc } from '@/lib/orpc'

/**
 * The diagnostics domain's oRPC endpoints, flat-aliased.
 *
 * `collect` and `get` both answer `{ bundle, summary }`; `download` returns
 * the gzip archive base64-encoded. The BFF owns collection, storage and every
 * refusal — these aliases only name the procedures.
 */
export const diagnosticsEndpoints = {
    list: orpc.diagnostics.list,
    collect: orpc.diagnostics.collect,
    get: orpc.diagnostics.get,
    download: orpc.diagnostics.download,
    upload: orpc.diagnostics.upload,
} as const

export type DiagnosticsEndpoints = typeof diagnosticsEndpoints
