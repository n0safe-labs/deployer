import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    configApplyResultSchema,
    configDriftSchema,
    configManagedSchema,
    configPlanSchema,
    configPublishPreviewSchema,
    configPublishResultSchema,
    configRepoApplyInputSchema,
    configRepoConnectionConnectResultSchema,
    configRepoConnectionConnectSchema,
    configRepoConnectionDisconnectResultSchema,
    configRepoConnectionDisconnectSchema,
    configRepoConnectionsSchema,
    configRepoDriftInputSchema,
    configRepoHistoryInputSchema,
    configRepoHistorySchema,
    configRepoManagedInputSchema,
    configRepoPlanInputSchema,
    configRepoPublishInputSchema,
    configRepoPublishPreviewInputSchema,
    configRepoRollbackInputSchema,
    configRollbackResultSchema,
    configRepoStatusSchema,
    configRepoSyncInputSchema,
    configSyncResultSchema,
} from '@deployer/project-contracts/modules/config-repo/index'

export type {
    ConfigApplyResult as BffConfigRepoApplyResult,
    ConfigDrift as BffConfigRepoDrift,
    ConfigManaged as BffConfigRepoManaged,
    ConfigPlan as BffConfigRepoPlan,
    ConfigPublishPreview as BffConfigRepoPublishPreview,
    ConfigPublishResult as BffConfigRepoPublishResult,
    ConfigRepoConnection as BffConfigRepoConnection,
    ConfigRepoConnectionConnect as BffConfigRepoConnectionConnect,
    ConfigRepoConnectionConnectResult as BffConfigRepoConnectionConnectResult,
    ConfigRepoConnections as BffConfigRepoConnections,
    ConfigRepoConnectionDisconnect as BffConfigRepoConnectionDisconnect,
    ConfigRepoConnectionDisconnectResult as BffConfigRepoConnectionDisconnectResult,
    ConfigRepoHistory as BffConfigRepoHistory,
    ConfigRepoStatus as BffConfigRepoStatus,
    ConfigRollbackResult as BffConfigRepoRollbackResult,
    ConfigSyncResult as BffConfigRepoSyncResult,
} from '@deployer/project-contracts/modules/config-repo/index'

/**
 * Configuration repository — the dashboard screen's slice of `svc-project`.
 *
 * Every body and output is the project contract's own schema (`@deployer/project-contracts`),
 * so the screen can only send and render what the owner validates. The BFF adds
 * the `/config-repo` prefix, the screen-shaped grouping and the operator gate on
 * writes; it never re-implements trust, plan hashes, idempotency or redaction.
 *
 * ── GET WITH ZERO INPUT ────────────────────────────────────────────────────
 * `status` and `connections` are GETs with `.input(z.object({}).optional())`:
 * the OpenAPI codec sends `{}` and the schema accepts it. `drift` is POST,
 * matching the project contract, so every layer uses one method.
 *
 * Every exported symbol is prefixed `bffConfigRepo…`: the BFF barrel re-exports
 * modules with `export *` and the project contract already owns `ConfigApply` /
 * `configApply…` names.
 */

const connectionsOps = standard.zod(
    configRepoConnectionsSchema,
    'bffConfigRepoConnections'
)

/** GET /config-repo/connections */
export const bffConfigRepoConnectionsContract = connectionsOps
    .list()
    .path('/connections')
    .summary('List active configuration repository connections for this tenant')
    .input(z.object({}).optional())
    .output(configRepoConnectionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const connectOps = standard.zod(
    configRepoConnectionConnectResultSchema,
    'bffConfigRepoConnect'
)

/** POST /config-repo/connections/connect */
export const bffConfigRepoConnectContract = connectOps
    .create()
    .path('/connections/connect')
    .summary('Connect and prove a configuration repository (platform admin)')
    .input((b) => b.body(configRepoConnectionConnectSchema))
    .output(configRepoConnectionConnectResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const disconnectOps = standard.zod(
    configRepoConnectionDisconnectResultSchema,
    'bffConfigRepoDisconnect'
)

/** POST /config-repo/connections/disconnect */
export const bffConfigRepoDisconnectContract = disconnectOps
    .create()
    .path('/connections/disconnect')
    .summary('Disconnect a configuration repository (platform admin)')
    .input((b) => b.body(configRepoConnectionDisconnectSchema))
    .output(configRepoConnectionDisconnectResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const statusOps = standard.zod(configRepoStatusSchema, 'bffConfigRepoStatus')

/** GET /config-repo/status */
export const bffConfigRepoStatusContract = statusOps
    .list()
    .path('/status')
    .summary('Repository head, redacted remote, dirty state and trust policy')
    .input(z.object({}).optional())
    .output(configRepoStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const driftOps = standard.zod(configDriftSchema, 'bffConfigRepoDrift')

/** POST /config-repo/drift */
export const bffConfigRepoDriftContract = driftOps
    .create()
    .path('/drift')
    .summary('Compare the repository with live state (field names only)')
    .input((b) => b.body(configRepoDriftInputSchema))
    .output(configDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const planOps = standard.zod(configPlanSchema, 'bffConfigRepoPlan')

/** POST /config-repo/plan */
export const bffConfigRepoPlanContract = planOps
    .create()
    .path('/plan')
    .summary('Diff a repository commit against live state (no effects)')
    .input((b) => b.body(configRepoPlanInputSchema))
    .output(configPlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const applyOps = standard.zod(configApplyResultSchema, 'bffConfigRepoApply')

/** POST /config-repo/apply — idempotent commit+plan, operator only. */
export const bffConfigRepoApplyContract = applyOps
    .create()
    .path('/apply')
    .summary('Apply an approved repository plan (operator, idempotent)')
    .input((b) => b.body(configRepoApplyInputSchema))
    .output(configApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rollbackOps = standard.zod(
    configRollbackResultSchema,
    'bffConfigRepoRollback'
)

/** POST /config-repo/rollback */
export const bffConfigRepoRollbackContract = rollbackOps
    .create()
    .path('/rollback')
    .summary('Roll back by re-applying a prior commit (operator)')
    .input((b) => b.body(configRepoRollbackInputSchema))
    .output(configRollbackResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const historyOps = standard.zod(configRepoHistorySchema, 'bffConfigRepoHistory')

/** POST /config-repo/history */
export const bffConfigRepoHistoryContract = historyOps
    .create()
    .path('/history')
    .summary('The config revision ledger')
    .input((b) => b.body(configRepoHistoryInputSchema))
    .output(configRepoHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const managedOps = standard.zod(configManagedSchema, 'bffConfigRepoManaged')

/** POST /config-repo/managed */
export const bffConfigRepoManagedContract = managedOps
    .create()
    .path('/managed')
    .summary('Fields the applied files own (the UI write lock)')
    .input((b) => b.body(configRepoManagedInputSchema))
    .output(configManagedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const syncOps = standard.zod(configSyncResultSchema, 'bffConfigRepoSync')

/** POST /config-repo/sync */
export const bffConfigRepoSyncContract = syncOps
    .create()
    .path('/sync')
    .summary('Fast-forward the local repository from its remote (operator)')
    .input((b) => b.body(configRepoSyncInputSchema))
    .output(configSyncResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishPreviewOps = standard.zod(
    configPublishPreviewSchema,
    'bffConfigRepoPublishPreview'
)

/** POST /config-repo/publish/preview */
export const bffConfigRepoPublishPreviewContract = publishPreviewOps
    .create()
    .path('/publish/preview')
    .summary('Preview the files a publish would write (no effects)')
    .input((b) => b.body(configRepoPublishPreviewInputSchema))
    .output(configPublishPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishOps = standard.zod(
    configPublishResultSchema,
    'bffConfigRepoPublish'
)

/** POST /config-repo/publish — operator gate; push or pull-request mode. */
export const bffConfigRepoPublishContract = publishOps
    .create()
    .path('/publish')
    .summary('Commit and push approved config files (operator)')
    .input((b) => b.body(configRepoPublishInputSchema))
    .output(configPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffConfigRepoContract = oc
    .meta(
        openapi({
            tags: ['Config repo'],
            prefix: '/config-repo',
        })
    )
    .router({
        connections: bffConfigRepoConnectionsContract,
        connect: bffConfigRepoConnectContract,
        disconnect: bffConfigRepoDisconnectContract,
        status: bffConfigRepoStatusContract,
        drift: bffConfigRepoDriftContract,
        plan: bffConfigRepoPlanContract,
        apply: bffConfigRepoApplyContract,
        rollback: bffConfigRepoRollbackContract,
        history: bffConfigRepoHistoryContract,
        managed: bffConfigRepoManagedContract,
        sync: bffConfigRepoSyncContract,
        publishPreview: bffConfigRepoPublishPreviewContract,
        publish: bffConfigRepoPublishContract,
    })

export type BffConfigRepoContract = typeof bffConfigRepoContract
