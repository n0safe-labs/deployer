import type { MeshRouterBuildOptions } from '@deployer/mesh-router'

/**
 * What a service on this node may ask its agent, as `group.key` ids.
 *
 * The service door is an allowlist, not the peer router minus a few: a procedure is reachable from a service container
 * only by being named here. That is the difference F-06 turns on — `roster.credential`, `roster.rotate`,
 * `roster.token`, `roster.join`, `roster.block`/`unblock` and `node.configure` are absent, so a compromised service
 * cannot read the swarm secret, rotate or retire the platform secret (`node.rotatePlatformSecret`, `node.retirePlatformSecret`), rotate it, join a swarm, issue itself a token, cut a member off or reconfigure the node.
 *
 * The admin door serves everything, so adding a procedure here is a decision about exposure, and the resolver fails the
 * boot if an id here names nothing (`serviceProcedures` typo guard).
 *
 * Every id carries a structural `secretFree: true` declaration. The boot assertion in
 * `service-door.security.ts` refuses to start when a declared id lacks that declaration or when its
 * contract output schema exposes a secret-like field. Keeping the metadata beside the allowlist is
 * deliberate: a new service-door id cannot be added without a security classification.
 */
export type ServiceDoorProcedureMetadata = {
    readonly secretFree: true
    readonly purpose: string
}

const SERVICE_DOOR_METADATA = {
    // What a service asks about the replicas of its peers: announce itself, look one up, see the table.
    'directory.register': {
        secretFree: true,
        purpose: 'announce a local replica (no hidden fields)',
    },
    'directory.unregister': {
        secretFree: true,
        purpose: 'withdraw a local replica',
    },
    'directory.resolve': {
        secretFree: true,
        purpose: 'resolve a replica by routing facts only',
    },
    'directory.snapshot': {
        secretFree: true,
        purpose: 'list replica routing facts only',
    },
    // The broker every service-to-service call goes through.
    'relay.call': {
        secretFree: true,
        purpose: 'carry a service call, never an agent control-plane call',
    },
    // One node's container output, read from its Docker engine (forwarded to the named node's agent when `node` is set).
    'logs.stream': {
        secretFree: true,
        purpose: 'stream container log lines',
    },
    // One service's in-container probe: Docker health, an HTTP probe or the declared command.
    'probe.exec': {
        secretFree: true,
        purpose: 'bounded probe verdict without command output',
    },
    // Whether a caller's credential is this swarm's: no secret is returned.
    'access.verify': {
        secretFree: true,
        purpose: 'boolean peer-credential check',
    },
    // The cluster's replicated settings: read them, see the roster.
    'roster.check': {
        secretFree: true,
        purpose: 'boolean join-token check, never the token',
    },
    'roster.view': {
        secretFree: true,
        purpose: 'public roster view without credentials or setting values',
    },
    // This node's own facts: status, labels, statePublic. Read-only except labels.
    // The secrets every node holds, by fingerprint and generation: a read, and never a value.
    'node.fleetSecrets': {
        secretFree: true,
        purpose: 'secret inventory by fingerprint and generation only',
    },
    'node.labels': {
        secretFree: true,
        purpose: 'node labels (routing hints)',
    },
    'node.statePublic': {
        secretFree: true,
        purpose: 'redacted public node projection',
    },
    'node.status': {
        secretFree: true,
        purpose: 'public node mesh status',
    },
    // C10/B03: the local host executor. The runtime asks its agent to install and verify a
    // workload's egress chain; the nested router is allowlisted as one id.
    'node.egress': {
        secretFree: true,
        purpose: 'workload egress chain apply/status/remove',
    },
} as const satisfies Record<string, ServiceDoorProcedureMetadata>

const frozenMetadata: Record<string, ServiceDoorProcedureMetadata> = {}
for (const [id, metadata] of Object.entries(SERVICE_DOOR_METADATA)) {
    frozenMetadata[id] = Object.freeze({ ...metadata })
}

/** The frozen security classification of every service-door procedure id. */
export const SERVICE_DOOR_PROCEDURE_METADATA: Readonly<
    Record<string, ServiceDoorProcedureMetadata>
> = Object.freeze(frozenMetadata)

/** The allowlist, frozen and derived from the metadata so the two cannot drift. */
export const SERVICE_DOOR_PROCEDURES: NonNullable<
    MeshRouterBuildOptions['serviceProcedures']
> = Object.freeze(Object.keys(SERVICE_DOOR_PROCEDURE_METADATA))
