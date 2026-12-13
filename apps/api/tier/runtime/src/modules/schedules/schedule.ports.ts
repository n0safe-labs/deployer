/* eslint-disable @typescript-eslint/no-unnecessary-type-arguments -- Effect's type defaults differ between the local and CI Bun linter; the explicit arguments are the contract. */
import { Context } from 'effect'

import type { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import type { DeploymentServiceShape } from '../deployment/services/deployment/deployment.service'
import type { Effect } from 'effect'

/**
 * What the schedule executor needs from the deployment core.
 *
 * The SAVED service is resolved by the same two reads the deploy path uses, so a schedule
 * runs the image, environment and command the service actually deploys with — not a
 * second, drifting copy of the configuration.
 */
export type ScheduleDeploymentShape = Pick<
    DeploymentRepository,
    'getRuntimeConfigurationSeed' | 'resolveEnvironment'
>

export class ScheduleDeploymentPort extends Context.Service<
    ScheduleDeploymentPort,
    ScheduleDeploymentShape
>()('runtime/ScheduleDeploymentPort') {}

/**
 * Where a claimed run is handed to the app's fiber owner.
 *
 * The clock must not block on a job: a tick claims, records and dispatches, and the run
 * itself lives on the Effect host so a shutdown interrupts it cleanly. A spec replaces
 * this with a recorder instead of running containers.
 */
export type ScheduleDispatchShape = {
    readonly dispatch: (label: string, work: Effect.Effect<void>) => void
}

export class ScheduleDispatchPort extends Context.Service<
    ScheduleDispatchPort,
    ScheduleDispatchShape
>()('runtime/ScheduleDispatchPort') {}

/**
 * Where the release-policy schedule hands one due occurrence.
 *
 * First cut uses the exported system path (`triggerDeploymentAsSystem`), because
 * `DeploymentEventTriggerService` is not exported from the deployment module yet. The
 * scheduler still builds the input through `ScheduleDeploymentTriggerSource`, so the
 * source is the mapper on this path; switching to `dispatchAs` is a port/provider change,
 * reported in the feature hand-off.
 */
export type ScheduleDeploymentDispatchShape = Pick<
    DeploymentServiceShape,
    'triggerDeploymentAsSystem'
>

export class ScheduleDeploymentDispatchPort extends Context.Service<
    ScheduleDeploymentDispatchPort,
    ScheduleDeploymentDispatchShape
>()('runtime/ScheduleDeploymentDispatchPort') {}
