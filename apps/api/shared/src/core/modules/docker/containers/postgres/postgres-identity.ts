import { MANAGED_POSTGRES_IMAGE } from '@deployer/docker'
import type { PostgresIdentity } from '@deployer/docker'
import { splitManagedEnv } from '@deployer/env'

import type { EnvService } from '../../../../../config/env/env.module'

/**
 * Resolve the Postgres identity from THE API'S environment.
 *
 * This lives in the app, not in `@deployer/nest-docker`, because it decides WHERE
 * the values come from — the managed-service block of this app's env schema.
 * The package declares the SHAPE it needs (`PostgresIdentity`) and takes
 * the resulting data; it never reads an env var.
 *
 * `MANAGED_POSTGRES_IMAGE` is the package's own constant: which Postgres image
 * to provision is part of how the package provisions, not a per-app decision.
 *
 * Background: a previous volume could be initialised with a different
 * `POSTGRES_USER`, and Postgres only applies `POSTGRES_*` on FIRST init — so a
 * mismatch surfaced as `password authentication failed for user "postgres"`
 * against a healthy database. The identity must therefore match whatever the
 * existing volume was created with.
 */
export function resolvePostgresIdentity(env: EnvService): PostgresIdentity {
    const managed = splitManagedEnv(env).globalDb
    // SEC-020: never provision a database with a known password.
    if (managed.password === undefined || managed.password === '') {
        throw new Error(
            'MANAGED_GLOBAL_DB_PASSWORD is required to provision the platform database (or set MANAGED_GLOBAL_DB_PASSWORD_FILE for a Docker secret)'
        )
    }
    return {
        databaseName: managed.name,
        username: managed.user,
        password: managed.password,
        image: MANAGED_POSTGRES_IMAGE,
    }
}
