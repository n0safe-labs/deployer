/**
 * Moved here from `core/modules/swarm` because it translates OUR swarm-spec
 * contract into a dockerode `ServiceSpec` — a docker concern, not a swarm-policy
 * one. It imports nothing but dockerode's TYPES and the contracts, so it has no
 * app or feature dependency and both `docker` and `swarm` can consume it.
 *
 * Swarm spec mapper — pure, side-effect-free translations between the
 * platform's canonical `SwarmServiceSpecInput` (Zod-owned, see
 * `packages/contracts/entities/src/entities/swarm/service.spec.schema.ts`)
 * and dockerode's native `ServiceSpec` shape.
 *
 * Boundary rule: this file is the ONLY place that builds dockerode service
 * specs. Business code (queue, workflow, reconciliation) imports only the
 * Zod types; dockerode types never leak past `DockerService` + this mapper.
 */

import type {
    SwarmConfigRef,
    SwarmHealthcheckConfig,
    SwarmSecretRef,
    SwarmServiceSpecInput,
    SwarmUpdateConfig,
} from '@deployer/contracts-entities'

import type Docker from 'dockerode'
/** dockerode health/update/rollback intervals are expressed in nanoseconds. */
const NANOS_PER_MS = 1_000_000

export function toDockerServiceSpec(
    input: SwarmServiceSpecInput
): Docker.ServiceSpec {
    const containerSpec: Docker.ContainerSpec = {
        Image: input.image,
        ...(input.env.length > 0 ? { Env: input.env } : {}),
        ...(input.command.length > 0 ? { Command: input.command } : {}),
        ...(input.args.length > 0 ? { Args: input.args } : {}),
        ...(Object.keys(input.containerLabels).length > 0
            ? { Labels: input.containerLabels }
            : {}),
        // Sandboxing: the task identity, the rootfs immutability and the capability set. `CapabilityDrop` is applied
        // before `CapabilityAdd` by the engine, so `['ALL']` + an explicit add is a default-deny task.
        ...(input.user === undefined ? {} : { User: input.user }),
        ...(input.groups === undefined ? {} : { Groups: input.groups }),
        ...(input.readOnlyRootfs === undefined
            ? {}
            : { ReadOnly: input.readOnlyRootfs }),
        ...((input.capabilitiesDrop?.length ?? 0) > 0
            ? { CapabilityDrop: input.capabilitiesDrop }
            : {}),
        ...((input.capabilitiesAdd?.length ?? 0) > 0
            ? { CapabilityAdd: input.capabilitiesAdd }
            : {}),
        ...(input.mounts.length > 0
            ? {
                  Mounts: input.mounts.map((m) => ({
                      Type: m.type,
                      // A tmpfs has no source; the engine ignores it, and the empty string is what the Docker CLI
                      // sends for `--mount type=tmpfs`.
                      Source: m.source,
                      Target: m.target,
                      ReadOnly: m.readOnly,
                      ...(m.tmpfs === undefined
                          ? {}
                          : {
                                TmpfsOptions: {
                                    SizeBytes: m.tmpfs.sizeBytes,
                                    Mode: m.tmpfs.mode,
                                },
                            }),
                  })),
              }
            : {}),
        ...(input.secrets && input.secrets.length > 0
            ? { Secrets: input.secrets.map(toSecretReference) }
            : {}),
        ...(input.configs && input.configs.length > 0
            ? { Configs: input.configs.map(toConfigReference) }
            : {}),
        ...(input.healthcheck
            ? { HealthCheck: toHealthConfig(input.healthcheck) }
            : {}),
    }

    const resources: Docker.ResourceRequirements = {}
    if (
        input.resourcesLimits.nanoCpus !== undefined ||
        input.resourcesLimits.memoryBytes !== undefined ||
        input.resourcesLimits.pids !== undefined
    ) {
        resources.Limits = {
            ...(input.resourcesLimits.nanoCpus !== undefined
                ? { NanoCPUs: input.resourcesLimits.nanoCpus }
                : {}),
            ...(input.resourcesLimits.memoryBytes !== undefined
                ? { MemoryBytes: input.resourcesLimits.memoryBytes }
                : {}),
            ...(input.resourcesLimits.pids !== undefined
                ? { Pids: input.resourcesLimits.pids }
                : {}),
        }
    }
    if (
        input.resourcesReservations.nanoCpus !== undefined ||
        input.resourcesReservations.memoryBytes !== undefined
    ) {
        resources.Reservations = {
            ...(input.resourcesReservations.nanoCpus !== undefined
                ? { NanoCPUs: input.resourcesReservations.nanoCpus }
                : {}),
            ...(input.resourcesReservations.memoryBytes !== undefined
                ? { MemoryBytes: input.resourcesReservations.memoryBytes }
                : {}),
        }
    }

    const taskTemplate: Docker.ContainerTaskSpec = {
        ContainerSpec: containerSpec,
        // Stateful services get a longer grace window so the database/queue can
        // shut down cleanly instead of being SIGKILLed (which corrupts data).
        ...(input.stopGracePeriodSeconds > 0
            ? { StopGracePeriod: input.stopGracePeriodSeconds * 1_000_000_000 }
            : {}),
        ...(input.restartPolicy
            ? { RestartPolicy: toRestartPolicy(input.restartPolicy) }
            : {}),
        ...(resources.Limits !== undefined ||
        resources.Reservations !== undefined
            ? { Resources: resources }
            : {}),
        ...(input.placementPreferences.length > 0 ||
        input.placementConstraints.length > 0 ||
        input.placementMaxReplicasPerNode !== undefined
            ? {
                  Placement: {
                      ...(input.placementPreferences.length > 0
                          ? {
                                Preferences: input.placementPreferences.map(
                                    (p) => ({
                                        Spread: {
                                            SpreadDescriptor:
                                                p.spreadDescriptor,
                                        },
                                    })
                                ),
                            }
                          : {}),
                      ...(input.placementConstraints.length > 0
                          ? { Constraints: input.placementConstraints }
                          : {}),
                      // `MaxReplicas` is a HARD cap on tasks per node, unlike the
                      // spread preferences above, which only bias the scheduler.
                      ...(input.placementMaxReplicasPerNode !== undefined
                          ? { MaxReplicas: input.placementMaxReplicasPerNode }
                          : {}),
                  },
              }
            : {}),
        ...(input.networks.length > 0
            ? {
                  Networks: input.networks.map((network) => ({
                      Target: network.target,
                      ...(network.aliases.length > 0
                          ? { Aliases: network.aliases }
                          : {}),
                  })),
              }
            : {}),
    }

    return {
        Name: input.name,
        Labels: input.labels,
        TaskTemplate: taskTemplate,
        // Global mode = one task on every node (platform node-local infra);
        // replicated = the requested replica count (user workloads).
        Mode:
            input.mode === 'global'
                ? { Global: {} }
                : { Replicated: { Replicas: input.replicas } },
        UpdateConfig: toUpdateConfig(input.updateConfig),
        ...(input.rollbackConfig
            ? { RollbackConfig: toUpdateConfig(input.rollbackConfig) }
            : {}),
        // The endpoint spec is ALWAYS emitted: `Mode` (vip vs dnsrr) is a
        // property of the endpoint, not of the published ports, so a service
        // with no published ports still needs it to opt out of the VIP.
        EndpointSpec: {
            Mode: input.endpointMode,
            ...(input.endpointPorts.length > 0
                ? {
                      Ports: input.endpointPorts.map((port) => ({
                          TargetPort: port.targetPort,
                          ...(port.publishedPort !== undefined
                              ? { PublishedPort: port.publishedPort }
                              : {}),
                          Protocol: port.protocol,
                          ...(port.publishMode !== undefined
                              ? { PublishMode: port.publishMode }
                              : {}),
                      })),
                  }
                : {}),
        },
    }
}

/**
 * Docker mounts a secret at `/run/secrets/<File.Name>` unless the name is an
 * absolute path. Emitting the default name explicitly keeps the mount point the
 * documented one instead of an engine default we do not control.
 */
function toSecretReference(ref: SwarmSecretRef): Docker.SecretReference {
    return {
        SecretName: ref.source,
        File: {
            Name: ref.target ?? ref.source,
            ...(ref.uid !== undefined ? { UID: ref.uid } : {}),
            ...(ref.gid !== undefined ? { GID: ref.gid } : {}),
            ...(ref.mode !== undefined ? { Mode: ref.mode } : {}),
        },
    }
}

function toConfigReference(ref: SwarmConfigRef): Docker.ConfigReference {
    return {
        ConfigName: ref.source,
        File: {
            Name: ref.target ?? ref.source,
            Mode: ref.mode,
        },
    }
}

/** Swarm task restart policy — the ms-based fields become the engine's nanoseconds. */
function toRestartPolicy(
    policy: NonNullable<SwarmServiceSpecInput['restartPolicy']>
): Docker.TaskRestartPolicy {
    return {
        Condition: policy.condition,
        ...(policy.delayMs !== undefined
            ? { Delay: policy.delayMs * NANOS_PER_MS }
            : {}),
        ...(policy.maxAttempts !== undefined
            ? { MaxAttempts: policy.maxAttempts }
            : {}),
        ...(policy.windowMs !== undefined
            ? { Window: policy.windowMs * NANOS_PER_MS }
            : {}),
    }
}

function toHealthConfig(
    config: NonNullable<SwarmHealthcheckConfig>
): Docker.HealthConfig {
    return {
        ...(config.test && config.test.length > 0 ? { Test: config.test } : {}),
        ...(config.intervalMs !== undefined
            ? { Interval: config.intervalMs * NANOS_PER_MS }
            : {}),
        ...(config.timeoutMs !== undefined
            ? { Timeout: config.timeoutMs * NANOS_PER_MS }
            : {}),
        ...(config.retries !== undefined ? { Retries: config.retries } : {}),
        ...(config.startPeriodMs !== undefined
            ? { StartPeriod: config.startPeriodMs * NANOS_PER_MS }
            : {}),
    }
}

function toUpdateConfig(config: SwarmUpdateConfig): Docker.UpdateConfig {
    return {
        Parallelism: config.parallelism,
        Delay: config.delayMs * NANOS_PER_MS,
        Order: config.order,
        FailureAction: config.failureAction,
    }
}
