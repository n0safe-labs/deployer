import { Effect } from 'effect'

import {
    probeDevSessionCapability,
    probeDockerDevSessionCapability,
    type DevSessionCapabilityProbeResult,
    type DockerDevSessionProbeEngine,
} from '../runners/dev-session-capability'

import type {
    DevSessionRunnerProbeShape,
    DevSessionWorkloadProvisionerShape,
} from './dev-sessions.ports'
import type { DeploymentRuntimeRunner } from '../runners/runtime-runner.interface'


/**
 * Production binding for `DevSessionRunnerProbePort` (D04, lane 2): derives
 * the probe answer from the SELECTED runner's measured `capabilities`
 * member (added to `DeploymentRuntimeRunner` in
 * `runtime-runner.interface.ts`) and feeds it to the existing
 * `probeDevSessionCapability`.
 *
 * Measured facts only: a runner that reports no `capabilities` — every
 * runner today, since none sets the member — probes `supported: false`
 * naming the missing `execSupported` / `isolationSupported` facts, and the
 * dev-session service refuses `dev_sessions_unsupported`. A runner type
 * string alone (`'docker'`) proves nothing.
 */
export function probeRunnerDevSessionCapability(
    runner: DeploymentRuntimeRunner | null | undefined
): DevSessionCapabilityProbeResult {
    if (runner === null || runner === undefined) {
        return probeDevSessionCapability(undefined)
    }
    return probeDevSessionCapability({
        runnerType: runner.runnerType,
        ...(runner.capabilities === undefined
            ? {}
            : { capabilities: runner.capabilities }),
    })
}

/** Probe shape over one already-selected runner. */
export function createDevSessionRunnerProbeShape(
    runner: DeploymentRuntimeRunner | null | undefined
): DevSessionRunnerProbeShape {
    return {
        probe: () => Effect.succeed(probeRunnerDevSessionCapability(runner)),
    }
}

/**
 * Probe shape over a runner selector: the runner is resolved on every
 * probe, so wiring can select by the service's runner kind (or the
 * platform default) at module level. A selector returning
 * `null`/`undefined` probes unsupported — never an assumed Docker.
 */
export function createSelectedDevSessionRunnerProbeShape(
    selectRunner: () => DeploymentRuntimeRunner | null | undefined
): DevSessionRunnerProbeShape {
    return {
        probe: () =>
            Effect.succeed(probeRunnerDevSessionCapability(selectRunner())),
    }
}

/**
 * Production probe: measures the Docker engine (ping/info, a real exec on a
 * running container when one exists) and the bound isolated-provisioner
 * capability. Missing/unmeasurable facts refuse `dev_sessions_unsupported`
 * with the reason instead of assuming support.
 */
export function createDockerDevSessionProbeShape(
    engine: DockerDevSessionProbeEngine,
    provisioner?: Pick<DevSessionWorkloadProvisionerShape, 'probeCapability'>
): DevSessionRunnerProbeShape {
    return {
        probe: () =>
            probeDockerDevSessionCapability(
                engine,
                provisioner?.probeCapability
            ),
    }
}
