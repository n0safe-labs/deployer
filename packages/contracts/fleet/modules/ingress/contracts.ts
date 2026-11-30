import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import z from 'zod/v4'

import {
    createIngressRouteSchema,
    createMiddlewareChainSchema,
    createMiddlewareDefinitionSchema,
    ingressCompiledSchema,
    ingressPublishResultSchema,
    ingressRouteSchema,
    ingressSnapshotSchema,
    middlewareChainPreviewSchema,
    middlewareChainSchema,
    middlewareDefinitionSchema,
    middlewareKindInfoSchema,
    middlewarePreviewSchema,
    middlewareValueSchema,
    upsertMiddlewareValueSchema,
    updateIngressRouteSchema,
    updateMiddlewareChainSchema,
    updateMiddlewareDefinitionSchema,
} from './schemas'

/**
 * Ingress middleware as an API: the kind catalogue, typed definitions, scoped value deltas and a
 * preview that runs the SAME resolution the compiler will (`capabilities/previewMiddleware`).
 *
 * Nothing here publishes. Preview + publish are separate on purpose: an operator can see the exact
 * Traefik objects, with provenance and refusals, before any lane document changes.
 */

const kindOps = standard.zod(middlewareKindInfoSchema, 'middlewareKind')

export const listMiddlewareKindsContract = kindOps
    .list()
    .path('/ingress/kinds')
    .input(z.object({}))
    .output(z.object({ kinds: z.array(middlewareKindInfoSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const definitionOps = standard.zod(
    middlewareDefinitionSchema,
    'middlewareDefinition'
)

export const listMiddlewareDefinitionsContract = definitionOps
    .list()
    .path('/ingress/middlewares')
    .input(z.object({}))
    .output(z.object({ items: z.array(middlewareDefinitionSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getMiddlewareDefinitionContract = definitionOps
    .read()
    .input((b) => b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`))
    .output(middlewareDefinitionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const createMiddlewareDefinitionContract = definitionOps
    .create()
    .path('/ingress/middlewares')
    .input((b) => b.body(createMiddlewareDefinitionSchema))
    .output(middlewareDefinitionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateMiddlewareDefinitionContract = definitionOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`)
            .body(updateMiddlewareDefinitionSchema)
    )
    .output(middlewareDefinitionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deleteMiddlewareDefinitionContract = definitionOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const valueOps = standard.zod(middlewareValueSchema, 'middlewareValue')

export const listMiddlewareValuesContract = valueOps
    .list()
    .input((b) =>
        b.params((p) => p`/ingress/middlewares/${p('id', z.uuid())}/values`)
    )
    .output(z.object({ items: z.array(middlewareValueSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Upsert by identity `(definition, scope, env)`: the same identity replaces its config, so a client
 * never has to know a value id to change it.
 */
export const upsertMiddlewareValueContract = valueOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/ingress/middlewares/${p('id', z.uuid())}/values`)
            .body(upsertMiddlewareValueSchema)
    )
    .output(middlewareValueSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deleteMiddlewareValueContract = valueOps
    .delete()
    .input((b) =>
        b.params(
            (p) =>
                p`/ingress/middlewares/${p('id', z.uuid())}/values/${p(
                    'valueId',
                    z.uuid()
                )}`
        )
    )
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const previewOps = standard.zod(middlewarePreviewSchema, 'middlewarePreview')

/** The effective config for one scope and environment, with provenance and refusals. */
export const previewIngressContract = previewOps
    .create()
    .path('/ingress/preview')
    .input((b) =>
        b.body(
            z.object({
                envKind: z.string().min(1),
                groupId: z.uuid().nullable().optional(),
                serviceId: z.uuid().nullable().optional(),
                definitionIds: z.array(z.uuid()).optional(),
            })
        )
    )
    .output(middlewarePreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()


export * from './schemas'

const chainOps = standard.zod(middlewareChainSchema, 'middlewareChain')

export const listMiddlewareChainsContract = chainOps
    .list()
    .path('/ingress/chains')
    .input(z.object({}))
    .output(z.object({ items: z.array(middlewareChainSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getMiddlewareChainContract = chainOps
    .read()
    .input((b) => b.params((p) => p`/ingress/chains/${p('id', z.uuid())}`))
    .output(middlewareChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const createMiddlewareChainContract = chainOps
    .create()
    .path('/ingress/chains')
    .input((b) => b.body(createMiddlewareChainSchema))
    .output(middlewareChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateMiddlewareChainContract = chainOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/chains/${p('id', z.uuid())}`)
            .body(updateMiddlewareChainSchema)
    )
    .output(middlewareChainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deleteMiddlewareChainContract = chainOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/chains/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const chainPreviewOps = standard.zod(
    middlewareChainPreviewSchema,
    'middlewareChainPreview'
)

/** The ordered objects one chain produces for an environment and scope. */
export const previewMiddlewareChainContract = chainPreviewOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/ingress/chains/${p('id', z.uuid())}/preview`)
            .body(
                z.object({
                    envKind: z.string().min(1),
                    groupId: z.uuid().nullable().optional(),
                    serviceId: z.uuid().nullable().optional(),
                })
            )
    )
    .output(middlewareChainPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressChainContract = {
    list: listMiddlewareChainsContract,
    get: getMiddlewareChainContract,
    create: createMiddlewareChainContract,
    update: updateMiddlewareChainContract,
    remove: deleteMiddlewareChainContract,
    preview: previewMiddlewareChainContract,
}

export type IngressChainContract = typeof ingressChainContract


const routeOps = standard.zod(ingressRouteSchema, 'ingressRoute')

export const listIngressRoutesContract = routeOps
    .list()
    .path('/ingress/routes')
    .input(z.object({}))
    .output(z.object({ items: z.array(ingressRouteSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getIngressRouteContract = routeOps
    .read()
    .input((b) => b.params((p) => p`/ingress/routes/${p('id', z.uuid())}`))
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const createIngressRouteContract = routeOps
    .create()
    .path('/ingress/routes')
    .input((b) => b.body(createIngressRouteSchema))
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateIngressRouteContract = routeOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/ingress/routes/${p('id', z.uuid())}`)
            .body(updateIngressRouteSchema)
    )
    .output(ingressRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deleteIngressRouteContract = routeOps
    .delete()
    .input((b) => b.params((p) => p`/ingress/routes/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const compiledOps = standard.zod(ingressCompiledSchema, 'ingressCompiled')

/** The document a lane currently serves, by environment. */
export const getIngressCompiledContract = compiledOps
    .list()
    .path('/ingress/compiled')
    .input((b) =>
        b.query(z.object({ envKind: z.string().min(1) }))
    )
    .output(ingressCompiledSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishOps = standard.zod(
    ingressPublishResultSchema,
    'ingressPublishResult'
)

/** Compile every enabled route/chain/definition for an environment and make the result active. */
export const publishIngressContract = publishOps
    .create()
    .path('/ingress/publish')
    .input((b) =>
        b.body(
            z.object({
                envKind: z.string().min(1),
                lane: z.string().min(1).optional(),
                reason: z.string().min(1).max(500),
            })
        )
    )
    .output(ingressPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const snapshotOps = standard.zod(ingressSnapshotSchema, 'ingressSnapshot')

export const listIngressSnapshotsContract = snapshotOps
    .list()
    .path('/ingress/snapshots')
    .input((b) =>
        b.query(
            z.object({
                envKind: z.string().min(1).optional(),
                limit: z.number().int().min(1).max(200).optional(),
            })
        )
    )
    .output(z.object({ items: z.array(ingressSnapshotSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rollbackOps = standard.zod(
    ingressPublishResultSchema,
    'ingressRollbackResult'
)

/** Make an earlier snapshot active again. */
export const rollbackIngressContract = rollbackOps
    .create()
    .path('/ingress/rollback')
    .input((b) =>
        b.body(
            z.object({
                snapshotId: z.uuid(),
                reason: z.string().min(1).max(500),
            })
        )
    )
    .output(ingressPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ingressContract = {
    kinds: listMiddlewareKindsContract,
    listMiddleware: listMiddlewareDefinitionsContract,
    getMiddleware: getMiddlewareDefinitionContract,
    createMiddleware: createMiddlewareDefinitionContract,
    updateMiddleware: updateMiddlewareDefinitionContract,
    deleteMiddleware: deleteMiddlewareDefinitionContract,
    listValues: listMiddlewareValuesContract,
    upsertValue: upsertMiddlewareValueContract,
    deleteValue: deleteMiddlewareValueContract,
    preview: previewIngressContract,
    chains: ingressChainContract,
    routes: {
        list: listIngressRoutesContract,
        get: getIngressRouteContract,
        create: createIngressRouteContract,
        update: updateIngressRouteContract,
        remove: deleteIngressRouteContract,
    },
    compiled: getIngressCompiledContract,
    publish: publishIngressContract,
    snapshots: listIngressSnapshotsContract,
    rollback: rollbackIngressContract,
}

export type IngressContract = typeof ingressContract
