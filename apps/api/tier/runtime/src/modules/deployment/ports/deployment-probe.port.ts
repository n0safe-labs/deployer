import { Context } from 'effect'

import type { DeploymentRepository } from '../repositories/deployment.repository'

/**
 * The two rows a health probe reads and writes (`36 §4.5`).
 *
 * Narrow on purpose: the probe must not reach `updateStatus` or the outbox, and a spec
 * can supply the two methods without casting the whole repository.
 */
export class DeploymentProbePort extends Context.Service<
    DeploymentProbePort,
    Pick<DeploymentRepository, 'findById' | 'recordHealthProbe'>
>()('runtime/DeploymentProbePort') {}
