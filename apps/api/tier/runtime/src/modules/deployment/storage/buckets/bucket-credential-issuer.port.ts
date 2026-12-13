import { Context } from 'effect'

import type { BucketCredentialIssuer } from './minio-admin/minio-admin.client'

/** The per-bucket credential mint. The module binds the real MinIO client; a spec binds a fake. */
export class BucketCredentialIssuerPort extends Context.Service<
    BucketCredentialIssuerPort,
    BucketCredentialIssuer
>()('runtime/BucketCredentialIssuerPort') {}
