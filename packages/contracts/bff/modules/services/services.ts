import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { createPaginationMetaSchema } from '@deployer/orpc-utils/standard'
import {
    envImportApplyBodySchema,
    envImportApplyOutputSchema,
    envImportDeleteBodySchema,
    envImportDeleteOutputSchema,
    envImportDeletePreviewOutputSchema,
    envImportPreviewOutputSchema,
    envImportTextSchema,
    composeReviewApplyInputSchema,
    composeReviewPlanInputSchema,
    manifestChangeSchema,
    manifestIssueSchema,
    manifestPlanSummarySchema,
    serviceCatalogEntrySchema,
    serviceCatalogQuerySchema,
    serviceComposeReviewViewSchema,
    serviceDependenciesListOutputSchema,
    serviceDependencyAddBodySchema,
    serviceDependencyAddOutputSchema,
    serviceDependencyGraphOutputSchema,
    serviceDependencyUpdateBodySchema,
    serviceDependencyUpdateOutputSchema,
    serviceListConfigSchemas,
    serviceSettingsExplainSchema,
    serviceSettingsImpactSchema,
    serviceSettingsViewSchema,
} from '@deployer/project-contracts'

import {
    projectAckSchema,
    projectCreatedSchema,
    projectEnvironmentRowSchema,
    projectServiceDomainAttachInputSchema,
    projectServiceDomainAttachedSchema,
    projectServiceCreateInputSchema,
    projectServiceRowSchema,
    projectServiceUpdateInputSchema,
    projectServiceViewSchema,
    projectVariableCreateInputSchema,
    projectVariableRotateInputSchema,
    projectVariableUpdateInputSchema,
    projectVariablesViewSchema,
} from '../projects/service-schemas'
import { serviceSchedulesContract } from '../schedules/schedules'

import { bffServiceDraftsContract } from './drafts'
import { importConfigContract } from './services-import'

/**
 * Services, addressed by their own id.
 *
 * The groups tree is the navigation, so a service page never needs the legacy project id in its
 * address. The BFF resolves the project behind the service's group when it calls the owning
 * service. Project-level screens that still exist during the migration keep their own namespace
 * until they move here or into the tree.
 */

export const serviceIdSchema = z.uuid()

export const serviceCreateInputSchema = projectServiceCreateInputSchema.extend({
    /** The group the service lives in; the BFF resolves the project behind it. */
    groupId: z.uuid(),
})

const serviceOps = standard.zod(projectServiceViewSchema, 'services')

export const serviceGetContract = serviceOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}`)
    )
    .output(projectServiceViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceListMetaSchema = createPaginationMetaSchema(
    serviceListConfigSchemas.pagination
)

/** The page of service rows the CLI's `services list` and the services table read. */
export const serviceListSchema = z.object({
    data: z.array(projectServiceRowSchema),
    meta: serviceListMetaSchema,
})
export type ServiceList = z.output<typeof serviceListSchema>

const serviceListOps = standard.zod(projectServiceRowSchema, 'serviceList')

/**
 * Services, paginated and filtered by the project service's own list grammar.
 *
 * The project service owns the filter language, the caller's project scope and the
 * sort order. The BFF maps each entity to the screen-safe row the screens render and
 * forwards the page metadata unchanged, so `total` is the filtered total rather than
 * the size of one page.
 */
export const bffServiceListContract = serviceListOps
    .list(serviceListConfigSchemas)
    .path('/services')
    .output(serviceListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceCreateOps = standard.zod(projectCreatedSchema, 'servicesCreate')
export const bffServiceCreateContract = serviceCreateOps
    .create()
    .path('/services')
    .input((b) => b.body(serviceCreateInputSchema))
    .output(projectCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceUpdateOps = standard.zod(projectAckSchema, 'servicesUpdate')
export const bffServiceUpdateContract = serviceUpdateOps
    .patch({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', serviceIdSchema)}`)
            .body(projectServiceUpdateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceRemoveContract = serviceUpdateOps
    .delete({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}`)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceEnvironmentsSchema = z.object({
    environments: z.array(projectEnvironmentRowSchema),
})

const serviceEnvironmentsOps = standard.zod(
    serviceEnvironmentsSchema,
    'servicesEnvironments'
)
export const serviceEnvironmentsContract = serviceEnvironmentsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/environments`
        )
    )
    .output(serviceEnvironmentsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariablesOps = standard.zod(
    projectVariablesViewSchema,
    'servicesVariables'
)
export const serviceVariablesContract = serviceVariablesOps
    .read({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables`
        )
    )
    .output(projectVariablesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariableWriteOps = standard.zod(
    projectAckSchema,
    'servicesVariableWrite'
)

/** Add, change or remove one environment variable of a service, through the service's project. */
export const serviceVariableCreateContract = serviceVariableWriteOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables`
            )
            .body(projectVariableCreateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVariableUpdateContract = serviceVariableWriteOps
    .patch({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
            )
            .body(projectVariableUpdateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVariableRemoveContract = serviceVariableWriteOps
    .delete({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Store a new generation of a service secret. Nothing auto-rotates and no
 * deploy is triggered: the previous generation remains valid until the
 * service's next successful redeploy.
 */
export const serviceVariableRotateContract = serviceVariableWriteOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}/rotate`
            )
            .body(projectVariableRotateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * `.env` dry-run import + bulk delete (E07 feature 3). The project service
 * owns the grammar, the comparison and the one transaction; the BFF only
 * forwards. The preview outputs carry no value anywhere.
 */
const serviceVariablesImportPreviewOps = standard.zod(
    envImportPreviewOutputSchema,
    'servicesVariablesImportPreview'
)
export const bffPreviewVariablesImportContract =
    serviceVariablesImportPreviewOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/import/preview`
                )
                .body(z.object({ text: envImportTextSchema }))
        )
        .output(envImportPreviewOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const serviceVariablesImportApplyOps = standard.zod(
    envImportApplyOutputSchema,
    'servicesVariablesImportApply'
)
export const bffApplyVariablesImportContract = serviceVariablesImportApplyOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/import/apply`
            )
            .body(envImportApplyBodySchema)
    )
    .output(envImportApplyOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariablesDeletePreviewOps = standard.zod(
    envImportDeletePreviewOutputSchema,
    'servicesVariablesDeletePreview'
)
export const bffPreviewVariableDeleteContract = serviceVariablesDeletePreviewOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/delete/preview`
            )
            .body(envImportDeleteBodySchema)
    )
    .output(envImportDeletePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariablesDeleteOps = standard.zod(
    envImportDeleteOutputSchema,
    'servicesVariablesDelete'
)
export const bffDeleteVariablesContract = serviceVariablesDeleteOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/delete`
            )
            .body(envImportDeleteBodySchema)
    )
    .output(envImportDeleteOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDomainOps = standard.zod(
    projectServiceDomainAttachedSchema,
    'servicesDomainAttach'
)
export const serviceAttachDomainContract = serviceDomainOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/services/${p('serviceId', serviceIdSchema)}/domains`
            )
            .body(projectServiceDomainAttachInputSchema)
    )
    .output(projectServiceDomainAttachedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceDetachDomainContract = serviceUpdateOps
    .delete({ idFieldName: 'mappingId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/domains/${p('mappingId', z.uuid())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffServiceSettingsContract = standard
    .zod(serviceSettingsViewSchema, 'serviceSettings')
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Read a service settings with provenance')
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', z.uuid())}/settings`)
            .query(z.object({ environmentKind: z.string().optional() }))
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffServiceSettingsPatchContract = standard
    .zod(serviceSettingsViewSchema, 'serviceSettingsPatch')
    .patch({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Change service settings (validated, etag-guarded)')
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', z.uuid())}/settings`)
            .body(
                z.object({
                    set: z.record(z.string(), z.unknown()).default({}),
                    unset: z.array(z.string()).default([]),
                    environmentKind: z.string().optional(),
                    expectedEtag: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffServiceSettingsExplainContract = standard
    .zod(serviceSettingsExplainSchema, 'serviceSettingsExplain')
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Explain why a setting has its value')
    .input((b) =>
        b
            .params(
                (p) => p`/services/${p('serviceId', z.uuid())}/settings/explain`
            )
            .query(
                z.object({
                    key: z.string().min(1),
                    environmentKind: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsExplainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type ServiceSettingsImpactView = z.output<
    typeof serviceSettingsImpactSchema
>

export const serviceSettingsImpactBffContract = standard
    .zod(serviceSettingsImpactSchema, 'serviceSettingsImpact')
    .create()
    .summary('Predict a settings change before saving')
    .input((b) =>
        b
            .params((p) => p`/services/${p('id', z.uuid())}/settings/impact`)
            .body(
                z.object({
                    set: z.record(z.string(), z.unknown()).default({}),
                    unset: z.array(z.string()).default([]),
                    environmentKind: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsImpactSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── ports: what the service declares, and what its containers report ────────
//
// Two sources answer this screen, and neither can answer alone:
//
//   - the service row declares a primary `port` and extra `portMappings`
//     (`@deployer/project-contracts`);
//   - the runtime reports, per running container, the port bindings the engine
//     has for it (`docker.containers.list`).
//
// The runtime's process list has no port column, so a row is `detected` only
// when a CONTAINER reports it. Calling that "the process listening on the port"
// would invent an attribution the platform does not record.

export const servicePortProvenanceSchema = z.enum(['declared', 'detected'])
export type ServicePortProvenance = z.output<typeof servicePortProvenanceSchema>

export const servicePortProtocolSchema = z.enum(['tcp', 'udp'])
export type ServicePortProtocol = z.output<typeof servicePortProtocolSchema>

export const servicePortRowSchema = z.object({
    /** Stable within the answer: declared rows by number/protocol, detected rows by container. */
    id: z.string().min(1),
    containerPort: z.number().int().min(1).max(65535),
    /** The node port a mapping publishes; null when the port stays on the container network. */
    hostPort: z.number().int().min(1).max(65535).nullable(),
    protocol: servicePortProtocolSchema,
    provenance: servicePortProvenanceSchema,
    /** Where the row came from, in the screen's words. */
    source: z.string().min(1),
    /** The name recorded on a declared mapping; null otherwise. */
    name: z.string().nullable(),
    /** Set only on a `detected` row: the container that reports the port. */
    containerId: z.string().nullable(),
    containerName: z.string().nullable(),
})
export type ServicePortRow = z.output<typeof servicePortRowSchema>

export const serviceDeclaredProcessSchema = z.object({
    name: z.string().min(1),
    role: z.enum(['web', 'worker']),
    command: z.string().nullable(),
    replicas: z.number().int().positive(),
})
export type ServiceDeclaredProcess = z.output<
    typeof serviceDeclaredProcessSchema
>

export const serviceContainerRowSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    status: z.string().min(1),
})
export type ServiceContainerRow = z.output<typeof serviceContainerRowSchema>

export const servicePortsViewSchema = z.object({
    serviceId: z.uuid(),
    ports: z.array(servicePortRowSchema),
    /** The `processes` list the service row records; empty when it records none. */
    declaredProcesses: z.array(serviceDeclaredProcessSchema),
    /**
     * False when the row records no process list: the runner starts the image's
     * own command as one implicit process, so there is no name to show.
     */
    processesDeclared: z.boolean(),
    /** Containers of this service that the runtime reported. */
    containers: z.array(serviceContainerRowSchema),
    /** `containers` did not answer: the answer holds the declared rows only. */
    notChecked: z.array(z.enum(['containers'])),
    /** The caller may not read this service's containers. */
    denied: z.array(z.enum(['containers'])),
    generatedAt: z.string(),
})
export type ServicePortsView = z.output<typeof servicePortsViewSchema>

export const servicePortProcessQuerySchema = z.object({
    containerPort: z.coerce.number().int().min(1).max(65535),
    protocol: servicePortProtocolSchema.default('tcp'),
})

export const servicePortProcessRowSchema = z.object({
    containerId: z.string().min(1),
    containerName: z.string().min(1),
    pid: z.number().int().nonnegative(),
    user: z.string().min(1),
    command: z.string().min(1),
    state: z.string().min(1),
    cpuPercent: z.number().min(0).max(100),
    memoryPercent: z.number().min(0).max(100),
    startedAt: z.string(),
})
export type ServicePortProcessRow = z.output<typeof servicePortProcessRowSchema>

export const servicePortProcessesViewSchema = z.object({
    serviceId: z.uuid(),
    containerPort: z.number().int().min(1).max(65535),
    protocol: servicePortProtocolSchema,
    /**
     * What the runtime can say: these are the processes of the containers that
     * report the port, not the one process bound to it.
     */
    association: z.literal('container'),
    containers: z.array(serviceContainerRowSchema),
    processes: z.array(servicePortProcessRowSchema),
    declaredProcesses: z.array(serviceDeclaredProcessSchema),
    notChecked: z.array(z.enum(['containers', 'processes'])),
    denied: z.array(z.enum(['containers', 'processes'])),
    generatedAt: z.string(),
})
export type ServicePortProcessesView = z.output<
    typeof servicePortProcessesViewSchema
>

const servicePortsOps = standard.zod(servicePortsViewSchema, 'servicePorts')
export const servicePortsContract = servicePortsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary(
        'Ports of a service: declared on its row, detected on its containers'
    )
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}/ports`)
    )
    .output(servicePortsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const servicePortProcessesOps = standard.zod(
    servicePortProcessesViewSchema,
    'servicePortProcesses'
)
export const servicePortProcessesContract = servicePortProcessesOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Processes of the containers that report a port')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/ports/processes`
            )
            .query(servicePortProcessQuerySchema)
    )
    .output(servicePortProcessesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── history: revisions, drift, manifest and the deploy hook ──────────────────
//
// The project service owns all four (config-repo revisions/diff/restore, manifest
// plan/apply/generate and the per-service hook). These procedures are SERVICE
// scoped because the screen is: the BFF resolves the project behind the service
// and forwards the caller's credentials.

export const serviceHistoryRevisionSchema = z.object({
    id: z.uuid(),
    /** ISO instant the revision was appended. */
    at: z.string(),
    /** The account that made the write; null for a system write. */
    author: z.string().nullable(),
    operation: z.enum(['apply', 'rollback']),
    /** One sentence the screen can show without reading the diff. */
    summary: z.string(),
    parentRevisionId: z.uuid().nullable(),
    rollbackOf: z.string().nullable(),
})
export type ServiceHistoryRevision = z.output<
    typeof serviceHistoryRevisionSchema
>

export const serviceHistoryRevisionsSchema = z.object({
    revisions: z.array(serviceHistoryRevisionSchema),
})
export type ServiceHistoryRevisions = z.output<
    typeof serviceHistoryRevisionsSchema
>

export const serviceHistoryChangeSchema = z.object({
    /** Dotted/indexed path inside the resource snapshot. */
    path: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
    /** True for a credential: `before`/`after` are withheld on purpose. */
    redacted: z.boolean(),
    before: z.unknown(),
    after: z.unknown(),
})
export type ServiceHistoryChange = z.output<typeof serviceHistoryChangeSchema>

export const serviceHistoryDiffSchema = z.object({
    /** Null when the revision has no parent (the first one). */
    from: z.uuid().nullable(),
    to: z.uuid(),
    changes: z.array(serviceHistoryChangeSchema),
})
export type ServiceHistoryDiff = z.output<typeof serviceHistoryDiffSchema>

/** One configuration path a restore changes, with how it changes. */
export const serviceHistoryRestoreKeySchema = z.object({
    key: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
})
export type ServiceHistoryRestoreKey = z.output<
    typeof serviceHistoryRestoreKeySchema
>

export const serviceHistoryRestoreSchema = z.object({
    /** The NEW revision the restore appended. */
    revisionId: z.uuid(),
    restoredRevisionId: z.uuid(),
    /** Paths left alone because the stored value is a secret. */
    skippedSecrets: z.array(z.string()),
    appliedAt: z.string(),
    /** Field-level changes the restore made (additive, E07). */
    changes: z.array(serviceHistoryChangeSchema),
    /** The exact configuration keys that changed (additive, E07). */
    keys: z.array(serviceHistoryRestoreKeySchema),
})
export type ServiceHistoryRestore = z.output<typeof serviceHistoryRestoreSchema>

/**
 * E07 restore preview: what restoring a revision WOULD change — the diff
 * from the CURRENT revision, the exact keys, and the secrets that will be
 * skipped. Computed before applying; the dashboard shows this first.
 */
export const serviceHistoryRestorePreviewSchema = z.object({
    targetRevisionId: z.uuid(),
    /** The current (latest) dashboard revision; null only if none exists. */
    currentRevisionId: z.uuid().nullable(),
    resourceType: z.enum(['project', 'service', 'environment']),
    resourceId: z.uuid(),
    changes: z.array(serviceHistoryChangeSchema),
    keys: z.array(serviceHistoryRestoreKeySchema),
    skippedSecrets: z.array(z.string()),
})
export type ServiceHistoryRestorePreview = z.output<
    typeof serviceHistoryRestorePreviewSchema
>

/**
 * One repository drift row: the repository's declared config against the
 * running service (a service plan change with action `update`).
 */
export const serviceHistoryDriftItemSchema = z.object({
    id: z.string(),
    setting: z.string(),
    declared: z.string(),
    running: z.string(),
    note: z.string(),
    detectedAt: z.string(),
})
export type ServiceHistoryDriftItem = z.output<
    typeof serviceHistoryDriftItemSchema
>

/** Which comparison a drift row (or an unread source) belongs to. */
export const serviceHistoryDriftSourceSchema = z.enum(['repository', 'runtime'])
export type ServiceHistoryDriftSource = z.output<
    typeof serviceHistoryDriftSourceSchema
>

export const serviceRuntimeDriftKindSchema = z.enum([
    'image',
    'config',
    'environment',
])
export type ServiceRuntimeDriftKind = z.output<
    typeof serviceRuntimeDriftKindSchema
>

/**
 * One runtime drift row: the release in force against the saved desired config
 * for the selected environment.
 *
 * `declared` is the saved value (or, for an image, the configured image);
 * `running` is what the deployment in force received. Env values are compared
 * as hashes, so neither side is ever a secret.
 */
export const serviceRuntimeDriftItemSchema = z.object({
    id: z.string(),
    kind: serviceRuntimeDriftKindSchema,
    setting: z.string(),
    declared: z.string(),
    running: z.string(),
    note: z.string(),
    detectedAt: z.string(),
})
export type ServiceRuntimeDriftItem = z.output<
    typeof serviceRuntimeDriftItemSchema
>

/**
 * One stored environment key compared against what the deployment in force
 * actually runs (E07). Values and hashes are NEVER included — the state is
 * the answer: `added` (saved, absent from the sealed release), `removed`
 * (in the sealed release, absent from the saved service keys, and reported
 * changed by the runtime), `changed` (in both, reported changed),
 * `unchanged` (in both, not reported changed), or `unknown` (the runtime
 * does not report this key's state — no sealed manifest, `needed: null`, a
 * truncated change list, or a failed lookup; never drawn as equal).
 *
 * Keys present only in the sealed release that the runtime does NOT report
 * as changed are excluded: they belong to the environment layer, not to
 * the keys stored on this service.
 */
export const serviceRuntimeDriftKeySchema = z.object({
    key: z.string(),
    state: z.enum(['added', 'removed', 'changed', 'unchanged', 'unknown']),
    /** Why the state is `unknown`; null for a known state. */
    reason: z.string().nullable(),
})
export type ServiceRuntimeDriftKey = z.output<
    typeof serviceRuntimeDriftKeySchema
>

export const serviceRuntimeDriftSchema = z.object({
    items: z.array(serviceRuntimeDriftItemSchema),
    /** The environment the comparison used; null when none was selected. */
    environment: z.object({ id: z.string(), name: z.string() }).nullable(),
    /** `null` is a real answer: the comparison could not be made. */
    needed: z.boolean().nullable(),
    /** True when more differences exist than `items` reports. */
    truncated: z.boolean(),
    /** Why `needed` is what it is, or why there was nothing to compare. */
    reason: z.string().nullable(),
    /** Per-key saved-vs-running states (E07); values/hashes never included. */
    keys: z.array(serviceRuntimeDriftKeySchema),
    /**
     * Why any key (or the completeness of the list) is unknown: no sealed
     * manifest, `needed: null`, lookup failure, or a truncated change list.
     * Null only when every reported key's state is known and complete.
     */
    unknownReason: z.string().nullable(),
})
export type ServiceRuntimeDrift = z.output<typeof serviceRuntimeDriftSchema>

/**
 * Drift, in the two comparisons the screen needs:
 *
 *   - `repository` — the repository's declared config against the running
 *     service (the project plan's `update` changes);
 *   - `runtime` — the live/saved release against the SAVED desired config for
 *     the selected environment (the runtime's PROJ-030 `redeployStatus`).
 *
 * A source that did not answer is named in `notChecked`/`denied`, and its leg is
 * empty rather than drawn as "no drift". When no `environmentId` is supplied,
 * the runtime leg makes no call: `needed: null` plus a reason telling the caller
 * to select an environment.
 */
export const serviceHistoryDriftSchema = z.object({
    repository: z.array(serviceHistoryDriftItemSchema),
    runtime: serviceRuntimeDriftSchema,
    notChecked: z.array(serviceHistoryDriftSourceSchema),
    denied: z.array(serviceHistoryDriftSourceSchema),
    generatedAt: z.string(),
})
export type ServiceHistoryDrift = z.output<typeof serviceHistoryDriftSchema>

export const serviceHistoryManifestSchema = z.object({
    /** The project manifest as YAML, generated from live state. */
    text: z.string(),
    manifestHash: z.string(),
})
export type ServiceHistoryManifest = z.output<
    typeof serviceHistoryManifestSchema
>

export const serviceHistoryManifestApplySchema = z.object({
    appliedAt: z.string(),
    /** How many entities the apply created or updated. */
    applied: z.number().int().nonnegative(),
    /** Changes deliberately not performed (removal never deletes). */
    skipped: z.number().int().nonnegative(),
})
export type ServiceHistoryManifestApply = z.output<
    typeof serviceHistoryManifestApplySchema
>

/**
 * The diff a manifest would cause, as the approval screen reads it.
 *
 * Deliberately a DIFF, not a full plan: `resolvedConfig`,
 * `dynamicEnvironment` and `preview` are omitted because they carry literal
 * configuration values the manifest screen has no need to show. `planHash` is
 * returned so `applyManifest` can refuse a plan that changed underneath the
 * operator.
 */
export const serviceHistoryManifestPreviewSchema = z.object({
    manifestHash: z.string(),
    planHash: z.string(),
    /** True when applying would write nothing. */
    noop: z.boolean(),
    summary: manifestPlanSummarySchema,
    changes: z.array(manifestChangeSchema),
    issues: z.array(manifestIssueSchema),
})
export type ServiceHistoryManifestPreview = z.output<
    typeof serviceHistoryManifestPreviewSchema
>

export const serviceDeployHookViewSchema = z.object({
    enabled: z.boolean(),
    /** Leading characters of the live token, for telling hooks apart. Never the token. */
    prefix: z.string().nullable(),
    rotatedAt: z.string().nullable(),
})
export type ServiceDeployHookView = z.output<typeof serviceDeployHookViewSchema>

export const serviceDeployHookCreatedSchema =
    serviceDeployHookViewSchema.extend({
        /** The raw token. Returned exactly once; creating again rotates it. */
        token: z.string().min(1),
    })
export type ServiceDeployHookCreated = z.output<
    typeof serviceDeployHookCreatedSchema
>

const serviceRevisionsOps = standard.zod(
    serviceHistoryRevisionsSchema,
    'serviceHistoryRevisions'
)
export const serviceHistoryRevisionsContract = serviceRevisionsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Dashboard config revisions of a service (newest first)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/revisions`
            )
            .query(
                z.object({
                    limit: z.number().int().min(1).max(200).default(50),
                })
            )
    )
    .output(serviceHistoryRevisionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRevisionDiffOps = standard.zod(
    serviceHistoryDiffSchema,
    'serviceHistoryRevisionDiff'
)
export const serviceHistoryRevisionDiffContract = serviceRevisionDiffOps
    .read({ idFieldName: 'revisionId', idSchema: z.uuid() })
    .summary('Field-level diff between a revision and its parent')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/history/revisions/${p('revisionId', z.uuid())}/diff`
        )
    )
    .output(serviceHistoryDiffSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRevisionRestoreOps = standard.zod(
    serviceHistoryRestoreSchema,
    'serviceHistoryRestore'
)
export const serviceHistoryRestoreContract = serviceRevisionRestoreOps
    .create()
    .summary('Restore a config revision (appends a new revision)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/revisions/${p('revisionId', z.uuid())}/restore`
            )
            // A restore takes no body; the explicit empty body keeps `.create()`
            // from asking clients for the output entity.
            .body(z.object({}))
    )
    .output(serviceHistoryRestoreSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRevisionRestorePreviewOps = standard.zod(
    serviceHistoryRestorePreviewSchema,
    'serviceHistoryRestorePreview'
)
export const serviceHistoryRestorePreviewContract =
    serviceRevisionRestorePreviewOps
        .read({ idFieldName: 'revisionId', idSchema: z.uuid() })
        .summary(
            'Preview a revision restore: exact keys, field diff and skipped secrets (no effects)'
        )
        .input((b) =>
            b.params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/revisions/${p('revisionId', z.uuid())}/restore-preview`
            )
        )
        .output(serviceHistoryRestorePreviewSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const serviceDriftOps = standard.zod(
    serviceHistoryDriftSchema,
    'serviceHistoryDrift'
)
export const serviceHistoryDriftContract = serviceDriftOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary(
        'Drift: repository config vs the running service, and the release in force vs the saved environment config'
    )
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/drift`
            )
            .query(z.object({ environmentId: z.string().min(1).optional() }))
    )
    .output(serviceHistoryDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceManifestOps = standard.zod(
    serviceHistoryManifestSchema,
    'serviceHistoryManifest'
)
export const serviceHistoryManifestContract = serviceManifestOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Read the project manifest as YAML')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/history/manifest`
        )
    )
    .output(serviceHistoryManifestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceManifestApplyOps = standard.zod(
    serviceHistoryManifestApplySchema,
    'serviceHistoryManifestApply'
)
export const serviceHistoryManifestApplyContract = serviceManifestApplyOps
    .create()
    .summary('Apply an edited manifest (idempotent, ordered)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/manifest`
            )
            .body(
                z.object({
                    text: z.string().min(1),
                    /**
                     * The `planHash` the operator approved. When present, the
                     * project service refuses a diff that no longer hashes to
                     * it instead of applying a plan nobody reviewed.
                     */
                    expectedPlanHash: z.string().min(1).optional(),
                })
            )
    )
    .output(serviceHistoryManifestApplySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceManifestPreviewOps = standard.zod(
    serviceHistoryManifestPreviewSchema,
    'serviceHistoryManifestPreview'
)
export const serviceHistoryManifestPreviewContract = serviceManifestPreviewOps
    .create()
    .summary('Diff an edited manifest (no effects)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/history/manifest/plan`
            )
            .body(z.object({ text: z.string().min(1) }))
    )
    .output(serviceHistoryManifestPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDeployHookOps = standard.zod(
    serviceDeployHookViewSchema,
    'serviceDeployHookStatus'
)
export const serviceDeployHookStatusContract = serviceDeployHookOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Read a service deploy hook (never returns the token)')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/deploy-hook`
        )
    )
    .output(serviceDeployHookViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDeployHookCreateOps = standard.zod(
    serviceDeployHookCreatedSchema,
    'serviceDeployHookCreate'
)
export const serviceDeployHookCreateContract = serviceDeployHookCreateOps
    .create()
    .summary('Create or rotate a service deploy hook')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/deploy-hook`
            )
            // Creating or rotating takes no body; see the project contract.
            .body(z.object({}))
    )
    .output(serviceDeployHookCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDeployHookRevokeOps = standard.zod(
    serviceDeployHookViewSchema,
    'serviceDeployHookRevoke'
)
export const serviceDeployHookRevokeContract = serviceDeployHookRevokeOps
    .delete({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Revoke a service deploy hook')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/deploy-hook`
        )
    )
    .output(serviceDeployHookViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── compose review: a screen read over the project-owned block plan ──────────
//
// The server owns the review row (svc-project) and the runtime enforces it at
// deployment execution. The BFF returns the SCREEN state: the caller reads a
// status, not the project service's table. The service id is the address; the
// BFF resolves the project behind it and forwards the caller's credentials.

const serviceComposeReviewOps = standard.zod(
    serviceComposeReviewViewSchema,
    'servicesComposeReview'
)

export const serviceComposeReviewGetContract = serviceComposeReviewOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Compose review of a service: status, baseline and pending diff')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/compose-review`
        )
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffServiceComposeReviewPlanContract = serviceComposeReviewOps
    .create()
    .summary('Record a compose read for review (never moves the baseline)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/compose-review/plan`
            )
            .body(composeReviewPlanInputSchema)
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffServiceComposeReviewApplyContract = serviceComposeReviewOps
    .create()
    .summary('Accept a compose read as the reviewed baseline')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/compose-review/apply`
            )
            .body(composeReviewApplyInputSchema)
    )
    .output(serviceComposeReviewViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── catalog ──────────────────────────────────────────────────────────────────

/**
 * The catalog adds the one fact the project tier must not read: probe health.
 *
 * `health` is the newest stored probe (`health_checks`), not a live container
 * status; a screen that needs the running container reads the Health tab. Null
 * means no probe was ever stored for the service, never "healthy".
 */
export const serviceCatalogHealthSchema = z
    .object({
        status: z.enum(['healthy', 'unhealthy', 'unknown', 'starting']),
        checkedAt: z.iso.datetime(),
    })
    .nullable()

export const serviceCatalogRowSchema = serviceCatalogEntrySchema.extend({
    health: serviceCatalogHealthSchema,
    /**
     * False when the probe store could not be read. `health: null` then means
     * "unknown", not "never probed"; the screen says which.
     */
    healthChecked: z.boolean(),
})
export type ServiceCatalogRow = z.output<typeof serviceCatalogRowSchema>

export const serviceCatalogSchema = z.object({
    items: z.array(serviceCatalogRowSchema),
    total: z.number().int().nonnegative(),
})
export type ServiceCatalog = z.output<typeof serviceCatalogSchema>

const serviceCatalogOps = standard.zod(
    serviceCatalogRowSchema,
    'servicesCatalog'
)
export const bffServiceCatalogContract = serviceCatalogOps
    .list()
    .path('/services/catalog')
    .summary('Service catalog rows: owner, health and declared dependencies')
    .input((b) => b.query(serviceCatalogQuerySchema))
    .output(serviceCatalogSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── declared dependencies ────────────────────────────────────────────────────

const serviceDependenciesOps = standard.zod(
    serviceDependenciesListOutputSchema,
    'servicesDependencies'
)
export const bffServiceDependenciesContract = serviceDependenciesOps
    .list()
    .summary('Declared service dependencies (namespace-aware)')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/dependencies`
        )
    )
    .output(serviceDependenciesListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDependencyGraphOps = standard.zod(
    serviceDependencyGraphOutputSchema,
    'servicesDependencyGraph'
)
export const bffServiceDependencyGraphContract = serviceDependencyGraphOps
    .list()
    .summary('Resolved dependency graph (order, waves, gating)')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/dependencies/graph`
        )
    )
    .output(serviceDependencyGraphOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDependencyAddOps = standard.zod(
    serviceDependencyAddOutputSchema,
    'servicesDependencyAdd'
)
export const bffServiceDependencyAddContract = serviceDependencyAddOps
    .create()
    .summary('Add a declared service dependency')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/dependencies`
            )
            .body(serviceDependencyAddBodySchema)
    )
    .output(serviceDependencyAddOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDependencyUpdateOps = standard.zod(
    serviceDependencyUpdateOutputSchema,
    'servicesDependencyUpdate'
)
export const bffServiceDependencyUpdateContract = serviceDependencyUpdateOps
    .patch({ idFieldName: 'dependencyId', idSchema: z.uuid() })
    .summary('Update a declared service dependency')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/dependencies/${p('dependencyId', z.uuid())}`
            )
            .body(serviceDependencyUpdateBodySchema)
    )
    .output(serviceDependencyUpdateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDependencyRemoveOps = standard.zod(
    z.object({ success: z.boolean() }),
    'servicesDependencyRemove'
)
export const bffServiceDependencyRemoveContract = serviceDependencyRemoveOps
    .delete({ idFieldName: 'dependencyId', idSchema: z.uuid() })
    .summary('Remove a declared service dependency')
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/dependencies/${p('dependencyId', z.uuid())}`
        )
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const servicesContract = oc.router({
    list: bffServiceListContract,
    catalog: bffServiceCatalogContract,
    importConfig: importConfigContract,
    get: serviceGetContract,
    create: bffServiceCreateContract,
    update: bffServiceUpdateContract,
    remove: serviceRemoveContract,
    environments: serviceEnvironmentsContract,
    dependencies: bffServiceDependenciesContract,
    dependencyGraph: bffServiceDependencyGraphContract,
    addDependency: bffServiceDependencyAddContract,
    updateDependency: bffServiceDependencyUpdateContract,
    removeDependency: bffServiceDependencyRemoveContract,
    variables: serviceVariablesContract,
    createVariable: serviceVariableCreateContract,
    updateVariable: serviceVariableUpdateContract,
    removeVariable: serviceVariableRemoveContract,
    rotateVariable: serviceVariableRotateContract,
    previewVariablesImport: bffPreviewVariablesImportContract,
    applyVariablesImport: bffApplyVariablesImportContract,
    previewVariableDelete: bffPreviewVariableDeleteContract,
    deleteVariables: bffDeleteVariablesContract,
    attachDomain: serviceAttachDomainContract,
    detachDomain: serviceDetachDomainContract,
    settings: bffServiceSettingsContract,
    patchSettings: bffServiceSettingsPatchContract,
    explainSetting: bffServiceSettingsExplainContract,
    settingsImpact: serviceSettingsImpactBffContract,
    schedules: serviceSchedulesContract,
    // Ports: declared on the service row, detected on its running containers.
    servicePorts: servicePortsContract,
    servicePortProcesses: servicePortProcessesContract,
    // History: config-repo revisions + manifest, and the deploy hook, all service scoped.
    historyRevisions: serviceHistoryRevisionsContract,
    revisionDiff: serviceHistoryRevisionDiffContract,
    restoreRevision: serviceHistoryRestoreContract,
    restoreRevisionPreview: serviceHistoryRestorePreviewContract,
    historyDrift: serviceHistoryDriftContract,
    manifest: serviceHistoryManifestContract,
    previewManifest: serviceHistoryManifestPreviewContract,
    applyManifest: serviceHistoryManifestApplyContract,
    deployHook: serviceDeployHookStatusContract,
    createDeployHook: serviceDeployHookCreateContract,
    revokeDeployHook: serviceDeployHookRevokeContract,
    // Compose review: the screen's status/plan/apply over the project-owned gate.
    composeReview: oc.router({
        get: serviceComposeReviewGetContract,
        plan: bffServiceComposeReviewPlanContract,
        apply: bffServiceComposeReviewApplyContract,
    }),
    // H07: server-persisted service drafts.
    drafts: bffServiceDraftsContract,
})

export type ServicesContract = typeof servicesContract

export * from './services-import'
export * from './drafts'
