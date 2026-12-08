import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '@deployer/contracts-entities'

/**
 * Copy-ready connection helpers (FEAT-007, phase 1).
 *
 * This is a READ: it never selects the sealed password. The URL and the `.env`
 * snippet carry `<password>`, and every command reads `$DATABASE_URL` or the
 * discrete `DATABASE_*` variables, so revealing the secret stays the separate
 * one-shot `connectionString` call. The helper cannot accidentally become a
 * second secret-reveal endpoint.
 */
export const databaseConnectionHelperCommandSchema = z.object({
    /** Stable id for the copy button: `psql`, `mysql`, `mongosh`, `redis-cli`, … */
    id: z.string().min(1),
    label: z.string().min(1),
    command: z.string().min(1),
})
export type DatabaseConnectionHelperCommand = z.output<
    typeof databaseConnectionHelperCommandSchema
>

export const databaseConnectionHelperSchema = z.object({
    engine: managedDatabaseEngineSchema,
    host: z.string().min(1),
    port: z.number().int(),
    database: z.string().min(1),
    username: z.string().min(1),
    /** The published port while its window is open; never a second host. */
    publicPort: z.number().int().nullable(),
    /** The engine URL with a literal `<password>` placeholder. */
    urlTemplate: z.string().min(1),
    /** A `.env` block using the same placeholder; safe to paste after replacement. */
    envSnippet: z.string().min(1),
    commands: z.array(databaseConnectionHelperCommandSchema).min(1),
    /** Why the snippet has a placeholder and how to fill it. */
    note: z.string().min(1),
})
export type DatabaseConnectionHelper = z.output<
    typeof databaseConnectionHelperSchema
>
