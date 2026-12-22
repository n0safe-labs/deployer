import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * External database connectors and the read-only query console (H08 feature 2).
 *
 * ── SECRETS ARE WRITE-ONLY ───────────────────────────────────────────────────
 * `password` exists only on create/update inputs. Every read answers a boolean
 * `hasSecret`; no response schema has a credential field, and the server never
 * returns the sealed plaintext even on a failure. Query history stores bounded
 * redacted SQL only.
 *
 * ── TENANT SCOPING ───────────────────────────────────────────────────────────
 * There is no organizationId on any input. Every procedure resolves the tenant
 * from the request context server-side; a connector id from another organization
 * is a hidden 404. `projectId` is only a connector scope/filter inside the active
 * organization.
 *
 * ── READ-ONLY EXECUTION ─────────────────────────────────────────────────────
 * `query` accepts one read-only SQL statement (SELECT/SHOW/DESCRIBE/EXPLAIN
 * SELECT) capped at 16 KiB, 200 rows and 5 seconds with the row/timeout caps typed
 * on the schema as well as enforced by the server rules. An unsafe statement is
 * refused with a `query_not_read_only` validation error and still appends a
 * refused history row. A dialect the BFF driver cannot serve returns a typed
 * `connector_driver_unavailable` dependency refusal naming the manual path.
 */

export const connectorsDialectSchema = z.enum(['postgres', 'mysql', 'sqlite'])
export type ConnectorsDialect = z.output<typeof connectorsDialectSchema>

/** Input accepts the `postgresql` spelling; storage normalizes to `postgres`. */
export const connectorsDialectInputSchema = z.enum([
    'postgres',
    'postgresql',
    'mysql',
    'sqlite',
])
export type ConnectorsDialectInput = z.output<
    typeof connectorsDialectInputSchema
>

export const connectorsSslModeSchema = z.enum([
    'disable',
    'prefer',
    'require',
    'verify-ca',
    'verify-full',
])
export type ConnectorsSslMode = z.output<typeof connectorsSslModeSchema>

export const connectorsStatusSchema = z.enum(['untested', 'ok', 'failed'])
export type ConnectorsStatus = z.output<typeof connectorsStatusSchema>

export const connectorsTestResultStatusSchema = z.enum(['ok', 'failed'])
export type ConnectorsTestResultStatus = z.output<
    typeof connectorsTestResultStatusSchema
>

export const connectorsQueryStatusSchema = z.enum([
    'ok',
    'refused',
    'failed',
    'error',
])
export type ConnectorsQueryStatus = z.output<typeof connectorsQueryStatusSchema>

export const connectorsOptionsSchema = z.record(z.string(), z.unknown())
export type ConnectorsOptions = z.output<typeof connectorsOptionsSchema>

/** What a screen reads about one connector: no credential field exists. */
export const connectorsConnectorSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    name: z.string(),
    dialect: connectorsDialectSchema,
    host: z.string().nullable(),
    port: z.number().int().nullable(),
    database: z.string(),
    username: z.string().nullable(),
    sslMode: connectorsSslModeSchema,
    options: connectorsOptionsSchema,
    /** Whether a sealed password is stored; the value itself never leaves the server. */
    hasSecret: z.boolean(),
    status: connectorsStatusSchema,
    lastTestedAt: z.iso.datetime().nullable(),
    lastTestResult: z
        .object({
            status: connectorsTestResultStatusSchema,
            reason: z.string().nullable(),
        })
        .nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    rowVersion: z.number().int().positive(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type ConnectorsConnector = z.output<typeof connectorsConnectorSchema>

export const connectorsListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    dialect: connectorsDialectSchema.optional(),
    status: connectorsStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ConnectorsListQuery = z.output<typeof connectorsListQuerySchema>

export const connectorsListSchema = z.object({
    items: z.array(connectorsConnectorSchema),
})
export type ConnectorsList = z.output<typeof connectorsListSchema>

export const connectorsCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    projectId: z.uuid().nullable().optional(),
    dialect: connectorsDialectInputSchema,
    host: z.string().trim().max(255).nullable().optional(),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    database: z.string().trim().min(1).max(1024),
    username: z.string().trim().max(255).nullable().optional(),
    /** Write-only. Sealed at rest; never returned by a read. */
    password: z.string().min(1).max(4096).optional(),
    sslMode: connectorsSslModeSchema.optional(),
    options: connectorsOptionsSchema.default({}),
})
export type ConnectorsCreate = z.output<typeof connectorsCreateSchema>

export const connectorsUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    projectId: z.uuid().nullable().optional(),
    dialect: connectorsDialectInputSchema.optional(),
    host: z.string().trim().max(255).nullable().optional(),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    database: z.string().trim().min(1).max(1024).optional(),
    username: z.string().trim().max(255).nullable().optional(),
    /** Write-only. Absent keeps the stored sealed credential. */
    password: z.string().min(1).max(4096).optional(),
    sslMode: connectorsSslModeSchema.optional(),
    options: connectorsOptionsSchema.optional(),
    rowVersion: z.number().int().positive(),
})
export type ConnectorsUpdate = z.output<typeof connectorsUpdateSchema>

export const connectorsDeleteQuerySchema = z.object({
    rowVersion: z.number().int().positive().optional(),
})
export type ConnectorsDeleteQuery = z.output<typeof connectorsDeleteQuerySchema>

export const connectorsDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type ConnectorsDeleteResult = z.output<
    typeof connectorsDeleteResultSchema
>

export const connectorsTestResultSchema = z.object({
    status: connectorsTestResultStatusSchema,
    reason: z.string().nullable(),
    testedAt: z.iso.datetime(),
})
export type ConnectorsTestResult = z.output<typeof connectorsTestResultSchema>

export const connectorsTestSchema = z.object({
    connector: connectorsConnectorSchema,
    result: connectorsTestResultSchema,
})
export type ConnectorsTest = z.output<typeof connectorsTestSchema>

export const connectorsQueryInputSchema = z.object({
    sql: z.string().min(1).max(16_384),
    maxRows: z.number().int().min(1).max(200).optional(),
    timeoutMs: z.number().int().min(100).max(5000).optional(),
})
export type ConnectorsQueryInput = z.output<typeof connectorsQueryInputSchema>

export const connectorsQueryAuditSchema = z.object({
    historyId: z.uuid(),
    actorId: z.string(),
    createdAt: z.iso.datetime(),
})
export type ConnectorsQueryAudit = z.output<typeof connectorsQueryAuditSchema>

export const connectorsQueryResultSchema = z.object({
    columns: z.array(z.string()),
    rows: z.array(z.record(z.string(), z.unknown())),
    rowCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    durationMs: z.number().int().nonnegative(),
    audit: connectorsQueryAuditSchema,
})
export type ConnectorsQueryResult = z.output<typeof connectorsQueryResultSchema>

export const connectorsHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type ConnectorsHistoryQuery = z.output<
    typeof connectorsHistoryQuerySchema
>

export const connectorsHistoryItemSchema = z.object({
    id: z.uuid(),
    connectorId: z.uuid(),
    organizationId: z.string(),
    actorId: z.string(),
    /** Bounded, redacted SQL text stored for display and audit. */
    sql: z.string(),
    rowCount: z.number().int().nonnegative().nullable(),
    durationMs: z.number().int().nonnegative(),
    status: connectorsQueryStatusSchema,
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
})
export type ConnectorsHistoryItem = z.output<typeof connectorsHistoryItemSchema>

export const connectorsHistorySchema = z.object({
    items: z.array(connectorsHistoryItemSchema),
})
export type ConnectorsHistory = z.output<typeof connectorsHistorySchema>

const connectorOps = standard.zod(
    connectorsConnectorSchema,
    'databaseConnector'
)
const connectorListOps = standard.zod(
    connectorsListSchema,
    'databaseConnectorList'
)
const connectorDeleteOps = standard.zod(
    connectorsDeleteResultSchema,
    'databaseConnectorDelete'
)
const connectorTestOps = standard.zod(
    connectorsTestSchema,
    'databaseConnectorTest'
)
const connectorQueryOps = standard.zod(
    connectorsQueryResultSchema,
    'databaseConnectorQuery'
)
const connectorHistoryOps = standard.zod(
    connectorsHistorySchema,
    'databaseConnectorHistory'
)

/** GET /connectors — the current organization's connectors, secrets excluded. */
export const connectorsListContract = connectorListOps
    .list()
    .path('/connectors')
    .input((b) => b.query(connectorsListQuerySchema))
    .output(connectorsListSchema)
    .summary('List external database connectors (no credentials)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /connectors/{id} */
export const connectorsGetContract = connectorOps
    .read()
    .path('/connectors/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(connectorsConnectorSchema)
    .summary('Read one external database connector (no credentials)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /connectors */
export const connectorsCreateContract = connectorOps
    .create()
    .path('/connectors')
    .input((b) => b.body(connectorsCreateSchema))
    .output(connectorsConnectorSchema)
    .summary('Create an external database connector')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PATCH /connectors/{id} */
export const connectorsUpdateContract = connectorOps
    .patch()
    .path('/connectors/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(connectorsUpdateSchema)
    )
    .output(connectorsConnectorSchema)
    .summary('Update an external database connector')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /connectors/{id} */
export const connectorsDeleteContract = connectorDeleteOps
    .delete()
    .path('/connectors/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(connectorsDeleteQuerySchema)
    )
    .output(connectorsDeleteResultSchema)
    .summary('Delete an external database connector and cascade its history')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /connectors/{id}/test — real driver SELECT 1, persisted on the row. */
export const connectorsTestContract = connectorTestOps
    .create()
    .path('/connectors/{id}/test')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(connectorsTestSchema)
    .summary('Test connectivity with a real driver SELECT 1')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /connectors/{id}/query — one read-only statement, capped rows/timeout. */
export const connectorsQueryContract = connectorQueryOps
    .create()
    .path('/connectors/{id}/query')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(connectorsQueryInputSchema)
    )
    .output(connectorsQueryResultSchema)
    .summary('Run one read-only query statement with row/timeout caps')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /connectors/{id}/history — persisted query attempts, newest first. */
export const connectorsHistoryContract = connectorHistoryOps
    .read()
    .path('/connectors/{id}/history')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(connectorsHistoryQuerySchema)
    )
    .output(connectorsHistorySchema)
    .summary('Read persisted read-only query history and audit rows')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const connectorsContract = oc.router({
    list: connectorsListContract,
    get: connectorsGetContract,
    create: connectorsCreateContract,
    update: connectorsUpdateContract,
    delete: connectorsDeleteContract,
    test: connectorsTestContract,
    query: connectorsQueryContract,
    history: connectorsHistoryContract,
})
export type ConnectorsContract = typeof connectorsContract
