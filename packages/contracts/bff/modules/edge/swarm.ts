import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * SWARM DATA — the cluster's secrets and configs, as the Fleet screens manage them.
 *
 * ── WHY ONE KIND FIELD, NOT TWO NAMESPACES ──────────────────────────────────
 * A secret and a config have the same lifecycle (create, list, rotate, mount,
 * remove) and the same redacted read. `kind` is part of the input, so one screen
 * cannot drift from the other.
 *
 * ── WHY NO PROCEDURE EVER ANSWERS `data` ────────────────────────────────────
 * The runtime's contract has no read that returns the value, and this screen
 * contract adds none: a create or rotate sends the plaintext one way and gets a
 * summary (id, name, labels, timestamps) back. Redaction is structural, not a
 * filter applied at some call sites.
 */

/** Docker's own naming rule for secrets and configs. */
const networkSwarmDataNameSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9-_.]+$/u, 'Use letters, digits, dash, underscore or dot')

export const networkSwarmDataKindSchema = z.enum(['secret', 'config'])
export type NetworkSwarmDataKind = z.output<typeof networkSwarmDataKindSchema>

/**
 * One secret or config. Deliberately carries no value: the engine does not
 * return one, and no response here may invent a field that could.
 */
export const networkSwarmDataSchema = z.object({
    id: z.string(),
    kind: networkSwarmDataKindSchema,
    name: z.string(),
    labels: z.record(z.string(), z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type NetworkSwarmData = z.output<typeof networkSwarmDataSchema>

export const networkSwarmDataListSchema = z.object({
    secrets: z.array(networkSwarmDataSchema),
    configs: z.array(networkSwarmDataSchema),
    /** The runtime did not answer for one kind: its list is empty, not zero. */
    notChecked: z.array(z.enum(['secrets', 'configs'])),
    /** What the runtime said when a list could not be read; null otherwise. */
    detail: z.string().nullable(),
    generatedAt: z.string(),
})
export type NetworkSwarmDataList = z.output<typeof networkSwarmDataListSchema>

export const networkSwarmDataCreateInputSchema = z.object({
    kind: networkSwarmDataKindSchema,
    name: networkSwarmDataNameSchema,
    /** Plain text, sent once. It never comes back in this or any other answer. */
    data: z.string().min(1).max(500_000),
    labels: z.record(z.string(), z.string()).optional(),
})
export type NetworkSwarmDataCreateInput = z.output<
    typeof networkSwarmDataCreateInputSchema
>

export const networkSwarmDataRotateInputSchema = z.object({
    kind: networkSwarmDataKindSchema,
    name: networkSwarmDataNameSchema,
    /** The new plain text, sent once. The old value is never read back. */
    data: z.string().min(1).max(500_000),
})
export type NetworkSwarmDataRotateInput = z.output<
    typeof networkSwarmDataRotateInputSchema
>

export const networkSwarmDataRotateOutputSchema = z.object({
    /** The new object's name (`<base>-v<n>`). */
    name: z.string(),
    /** Services whose spec was repointed to the new object. */
    updatedServices: z.array(z.string()),
    /** False when a service still references the old object, so it was kept. */
    removedOld: z.boolean(),
})
export type NetworkSwarmDataRotateOutput = z.output<
    typeof networkSwarmDataRotateOutputSchema
>

export const networkSwarmDataRemoveInputSchema = z.object({
    kind: networkSwarmDataKindSchema,
    name: networkSwarmDataNameSchema,
})
export type NetworkSwarmDataRemoveInput = z.output<
    typeof networkSwarmDataRemoveInputSchema
>

export const networkSwarmDataMountInputSchema = z.object({
    kind: networkSwarmDataKindSchema,
    serviceName: z.string().min(1),
    /** The object's engine name. */
    name: networkSwarmDataNameSchema,
    /** Path in the container; omitted means the engine default (`/run/secrets/<name>`). */
    target: z.string().min(1).optional(),
    uid: z.string().optional(),
    gid: z.string().optional(),
    mode: z.number().int().min(0).max(0o777).optional(),
})
export type NetworkSwarmDataMountInput = z.output<
    typeof networkSwarmDataMountInputSchema
>

export const networkSwarmDataUnmountInputSchema = z.object({
    kind: networkSwarmDataKindSchema,
    serviceName: z.string().min(1),
    name: networkSwarmDataNameSchema,
})
export type NetworkSwarmDataUnmountInput = z.output<
    typeof networkSwarmDataUnmountInputSchema
>

export const networkSwarmDataMountOutputSchema = z.object({
    serviceName: z.string(),
    /** Object names mounted at this path after the change. */
    mounted: z.array(z.string()),
})
export type NetworkSwarmDataMountOutput = z.output<
    typeof networkSwarmDataMountOutputSchema
>

export const networkSwarmDataRemoveOutputSchema = z.object({
    ok: z.literal(true),
})
export type NetworkSwarmDataRemoveOutput = z.output<
    typeof networkSwarmDataRemoveOutputSchema
>

const dataOps = standard.zod(networkSwarmDataSchema, 'networkSwarmData')
const dataListOps = standard.zod(
    networkSwarmDataListSchema,
    'networkSwarmDataList'
)
const rotateOps = standard.zod(
    networkSwarmDataRotateOutputSchema,
    'networkSwarmDataRotate'
)
const mountOps = standard.zod(
    networkSwarmDataMountOutputSchema,
    'networkSwarmDataMount'
)
const removeOps = standard.zod(
    networkSwarmDataRemoveOutputSchema,
    'networkSwarmDataRemove'
)

/**
 * Every secret and config the runtime holds, redacted.
 *
 * One read for both kinds: the screen shows two tabs and needs both counts, and
 * a runtime that answers for one kind must not hide the other.
 */
export const networkSwarmDataListContract = dataListOps
    .list()
    .path('/network/swarm/data')
    .input(z.object({}).optional())
    .output(networkSwarmDataListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Store a new value. The answer is the redacted summary, never the value. */
export const networkSwarmDataCreateContract = dataOps
    .create()
    .path('/network/swarm/data/create')
    .input((b) => b.body(networkSwarmDataCreateInputSchema))
    .output(networkSwarmDataSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove one object. A value that is still mounted elsewhere is not this call's concern. */
export const networkSwarmDataRemoveContract = removeOps
    .create()
    .path('/network/swarm/data/remove')
    .input((b) => b.body(networkSwarmDataRemoveInputSchema))
    .output(networkSwarmDataRemoveOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Rotate: a new versioned object is created and every service that mounted the
 * old name is repointed. The old object is dropped only when nothing still
 * references it; the answer says which happened.
 */
export const networkSwarmDataRotateContract = rotateOps
    .create()
    .path('/network/swarm/data/rotate')
    .input((b) => b.body(networkSwarmDataRotateInputSchema))
    .output(networkSwarmDataRotateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Mount one object on one service; the answer lists every object at that path. */
export const networkSwarmDataMountContract = mountOps
    .create()
    .path('/network/swarm/data/mount')
    .input((b) => b.body(networkSwarmDataMountInputSchema))
    .output(networkSwarmDataMountOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const networkSwarmDataUnmountContract = mountOps
    .create()
    .path('/network/swarm/data/unmount')
    .input((b) => b.body(networkSwarmDataUnmountInputSchema))
    .output(networkSwarmDataMountOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The seven procedures, composed into the Network namespace.
 *
 * They live here and are spread into `networkContract` so the BFF barrel keeps
 * exporting one `network` namespace: a second top-level namespace would force
 * every consumer to learn a service-shaped word for the same Fleet screen.
 */
export const networkSwarmContracts = {
    swarmData: networkSwarmDataListContract,
    createSwarmData: networkSwarmDataCreateContract,
    removeSwarmData: networkSwarmDataRemoveContract,
    rotateSwarmData: networkSwarmDataRotateContract,
    mountSwarmData: networkSwarmDataMountContract,
    unmountSwarmData: networkSwarmDataUnmountContract,
} as const

/** The composed router fragment, kept for callers that mount it on its own. */
export const networkSwarmDataContract = oc.router(networkSwarmContracts)
