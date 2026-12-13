import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    declarativeSecretBindingSchema,
    declarativeSecretCreateInputSchema,
    declarativeSecretListSchema,
    declarativeSecretNameSchema,
    declarativeSecretRemoveResultSchema,
} from './schemas'

const declarativeSecretsOps = standard.zod(
    declarativeSecretBindingSchema,
    'declarativeSecret'
)

/**
 * GET /projects/{projectId}/declarative/secrets
 *
 * The registry the manifest's `secret://<name>` values resolve through. A row
 * is a NAME and a pointer to a sealed variable — no value is ever returned.
 */
export const declarativeSecretListContract = declarativeSecretsOps
    .list()
    .summary('List the declarative secret registry')
    .path('/declarative/secrets')
    .input((b) =>
        b.params((p) => p`/${p('projectId', z.uuid())}/declarative/secrets`)
    )
    .output(declarativeSecretListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /projects/{projectId}/declarative/secrets
 *
 * Bind a NAME to an EXISTING environment variable. The value is written through
 * the variables surface (sealed by the codec); this procedure only records the
 * pointer, so it can never create a second copy of a credential.
 */
export const declarativeSecretCreateContract = declarativeSecretsOps
    .create()
    .summary('Bind a secret name to an existing environment variable')
    .path('/declarative/secrets')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/declarative/secrets`)
            .body(declarativeSecretCreateInputSchema)
    )
    .output(declarativeSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * DELETE /projects/{projectId}/declarative/secrets/{name}
 *
 * Remove the BINDING. The underlying variable is untouched: deleting a name
 * must not delete a credential another consumer may still use.
 */
export const declarativeSecretRemoveContract = declarativeSecretsOps
    .delete()
    .summary('Remove a declarative secret binding (the value is kept)')
    .path('/declarative/secrets/{name}')
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('projectId', z.uuid())}/declarative/secrets/${p('name', declarativeSecretNameSchema)}`
        )
    )
    .output(declarativeSecretRemoveResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
