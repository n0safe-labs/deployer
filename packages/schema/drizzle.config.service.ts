import { defineConfig } from 'drizzle-kit'

/**
 * Per-service Postgres schema (database-per-service).
 *
 * `DB_SERVICE=health bun run db:service:generate` generates that service's migrations from
 * `src/service/<service>/index.ts` into `migrations/services/<service>/`. One config, parameterised,
 * so adding a service is a barrel plus a folder, never a second config to keep in sync.
 *
 * The URL is read from `SERVICE_DB_<SERVICE>_URL` (same name `resolveServiceDbUrl` honours).
 */
const service = process.env.DB_SERVICE
if (service === undefined || service === '') {
    throw new Error(
        'DB_SERVICE is required (identity | project | runtime | fleet | health; platform has its own mandatory baseline/provisioning in platform_db and is not selected via DB_SERVICE)'
    )
}

export default defineConfig({
    schema: `./src/service/${service}/index.ts`,
    out: `./migrations/services/${service}`,
    dialect: 'postgresql',
    dbCredentials: {
        url: process.env[`SERVICE_DB_${service.toUpperCase()}_URL`] ?? '',
    },
})
