import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { recordDeployTrigger } from '../../platform-audit/services/platform-audit.recorded-events'
import { ReleaseInsightsService } from '../services/release-insights.service'
import { ReleasePreviewsService } from '../services/release-previews.service'
import { ReleasesService } from '../services/releases.service'

const RUNTIME_REASON =
    'svc-runtime decides what the caller may see and do with a release (project role, state machine, no self-approval); the BFF forwards the caller’s credentials and never re-implements the rule'

const QUEUE_REASON =
    'svc-runtime owns the deployment queue and decides what this caller may read or replay (the platform-wide queue is operator-only); the BFF forwards the caller’s credentials and never re-implements the rule'

const FLEET_REASON =
    'svc-fleet owns previews and decides what the caller may extend or destroy; the BFF forwards the caller’s credentials'

const SCALE_PREVIEW_REASON =
    'svc-runtime judges replica-scale guardrails and proves read access to the service inside the preview; the BFF forwards the caller’s credentials and never re-implements the rule'

const INSIGHTS_REASON =
    'svc-identity owns the analytics and decides what the caller may read; the BFF forwards the caller’s credentials'

const POLICY_REASON =
    'svc-project owns the stored release policy and decides what this caller may read or write; the BFF forwards the caller’s credentials'

/**
 * The Releases screens: the ledger, one release, its logs, its actions, previews and insights.
 *
 * Access is delegated everywhere: the services behind each read or write enforce what this
 * caller may do. The only identity the BFF adds is the caller's own id, taken from the session
 * (never the request), to say "you asked for this" on an approval the runtime would refuse.
 */
@Controller()
export class ReleasesController {
    @Implement(bffContract.releases.list)
    list() {
        return procedure(bffContract.releases.list)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.list(input.query)
            })
    }

    @Implement(bffContract.releases.get)
    get() {
        return procedure(bffContract.releases.get)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const releases = yield* ReleasesService
                return yield* releases.get(
                    input.params.id,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.releases.logs)
    logs() {
        return procedure(bffContract.releases.logs)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.logs(input.params.id, input.query)
            })
    }

    @Implement(bffContract.releases.logStream)
    logStream() {
        return procedure(bffContract.releases.logStream)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input, lastEventId }) {
                const releases = yield* ReleasesService
                return yield* releases.logStream(
                    input.params.id,
                    input.query ?? {},
                    { lastEventId: lastEventId ?? null }
                )
            })
    }

    @Implement(bffContract.releases.logsDownload)
    logsDownload() {
        return procedure(bffContract.releases.logsDownload)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.downloadLogs(input.params.id)
            })
    }

    @Implement(bffContract.releases.diagnose)
    diagnose() {
        return procedure(bffContract.releases.diagnose)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.diagnose(input.params.id)
            })
    }

    @Implement(bffContract.releases.trigger)
    trigger() {
        return procedure(bffContract.releases.trigger)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const releases = yield* ReleasesService
                const { user } = context.auth.requireAuth()
                const started = yield* releases.trigger(input)
                yield* recordDeployTrigger({
                    serviceId: input.serviceId,
                    releaseId: started.releaseId,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                    path: '/releases',
                })
                return started
            })
    }

    @Implement(bffContract.releases.dryRun)
    dryRun() {
        return procedure(bffContract.releases.dryRun)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.dryRun(input)
            })
    }

    @Implement(bffContract.releases.canary)
    canary() {
        return procedure(bffContract.releases.canary)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.canary(
                    input.params.id,
                    input.body.action,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.releases.cancel)
    cancel() {
        return procedure(bffContract.releases.cancel)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                const body = input.body ?? {}
                return yield* releases.cancel(input.params.id, body.reason)
            })
    }

    @Implement(bffContract.releases.retry)
    retry() {
        return procedure(bffContract.releases.retry)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.retry(input.params.id)
            })
    }

    @Implement(bffContract.releases.rollback)
    rollback() {
        return procedure(bffContract.releases.rollback)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.rollback(
                    input.params.id,
                    input.body.targetId,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.releases.actionCentre)
    actionCentre() {
        return procedure(bffContract.releases.actionCentre)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const releases = yield* ReleasesService
                return yield* releases.actionCentre(
                    input.params.id,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.releases.scalePreview)
    scalePreview() {
        return procedure(bffContract.releases.scalePreview)
            .use(requireAuth())
            .use(accessDelegated(SCALE_PREVIEW_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.scalePreview(
                    input.params.serviceId,
                    input.body.replicas
                )
            })
    }

    @Implement(bffContract.releases.scaleApply)
    scaleApply() {
        return procedure(bffContract.releases.scaleApply)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.scaleApply(
                    input.params.serviceId,
                    input.body.replicas
                )
            })
    }

    @Implement(bffContract.releases.replay)
    replay() {
        return procedure(bffContract.releases.replay)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                const body = input.body ?? {}
                return yield* releases.replay(input.params.id, body.reason)
            })
    }

    @Implement(bffContract.releases.rollbackFromManifest)
    rollbackFromManifest() {
        return procedure(bffContract.releases.rollbackFromManifest)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.rollbackFromManifest(
                    input.params.id,
                    input.body.manifestId,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.releases.passport)
    passport() {
        return procedure(bffContract.releases.passport)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const releases = yield* ReleasesService
                return yield* releases.getPassport(
                    input.params.id,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.releases.timeline)
    timeline() {
        return procedure(bffContract.releases.timeline)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.timeline(input.params.id)
            })
    }

    @Implement(bffContract.releases.timelineCompare)
    timelineCompare() {
        return procedure(bffContract.releases.timelineCompare)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.compare(
                    input.params.id,
                    input.params.otherId
                )
            })
    }

    @Implement(bffContract.releases.redeployPlan)
    redeployPlan() {
        return procedure(bffContract.releases.redeployPlan)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.redeployPlan(input.params.id)
            })
    }

    @Implement(bffContract.releases.redeploy)
    redeploy() {
        return procedure(bffContract.releases.redeploy)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                const body = input.body ?? {}
                return yield* releases.redeploy(input.params.id, body.reason)
            })
    }

    @Implement(bffContract.releases.promote)
    promote() {
        return procedure(bffContract.releases.promote)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.promote(
                    input.params.id,
                    input.body.environmentId,
                    input.body.note
                )
            })
    }

    @Implement(bffContract.releases.approve)
    approve() {
        return procedure(bffContract.releases.approve)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                const body = input.body ?? {}
                return yield* releases.approve(input.params.id, body.comment)
            })
    }

    @Implement(bffContract.releases.reject)
    reject() {
        return procedure(bffContract.releases.reject)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.reject(
                    input.params.id,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.releases.breakGlass)
    breakGlass() {
        return procedure(bffContract.releases.breakGlass)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.breakGlass(
                    input.params.id,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.releases.probe)
    probe() {
        return procedure(bffContract.releases.probe)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.probe(input.params.id)
            })
    }

    @Implement(bffContract.releases.approvals)
    approvals() {
        return procedure(bffContract.releases.approvals)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context }) {
                const releases = yield* ReleasesService
                return yield* releases.approvals(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.releases.queueSnapshot)
    queueSnapshot() {
        return procedure(bffContract.releases.queueSnapshot)
            .use(requireAuth())
            .use(accessDelegated(QUEUE_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.queueSnapshot(input.query)
            })
    }

    @Implement(bffContract.releases.queueUpdateRetryPolicy)
    queueUpdateRetryPolicy() {
        return procedure(bffContract.releases.queueUpdateRetryPolicy)
            .use(requireAuth())
            .use(accessDelegated(QUEUE_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.queueUpdateRetryPolicy(
                    input.params.policyId,
                    input.body
                )
            })
    }

    @Implement(bffContract.releases.queueDeadLetters)
    queueDeadLetters() {
        return procedure(bffContract.releases.queueDeadLetters)
            .use(requireAuth())
            .use(accessDelegated(QUEUE_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.queueDeadLetters(input.query)
            })
    }

    @Implement(bffContract.releases.queueReplayDeadLetter)
    queueReplayDeadLetter() {
        return procedure(bffContract.releases.queueReplayDeadLetter)
            .use(requireAuth())
            .use(accessDelegated(QUEUE_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                const body = input.body ?? {}
                return yield* releases.queueReplayDeadLetter(
                    input.params.deadLetterJobId,
                    body.reason
                )
            })
    }

    @Implement(bffContract.releases.previews)
    previews() {
        return procedure(bffContract.releases.previews)
            .use(requireAuth())
            .use(accessDelegated(FLEET_REASON))
            .effect(function* ({ input }) {
                const previews = yield* ReleasePreviewsService
                const query = input.query ?? {}
                return yield* previews.list(query.projectId)
            })
    }

    @Implement(bffContract.releases.previewExtend)
    previewExtend() {
        return procedure(bffContract.releases.previewExtend)
            .use(requireAuth())
            .use(accessDelegated(FLEET_REASON))
            .effect(function* ({ input }) {
                const previews = yield* ReleasePreviewsService
                return yield* previews.extend(
                    input.params.id,
                    input.body?.hours ?? 24
                )
            })
    }

    @Implement(bffContract.releases.previewDestroy)
    previewDestroy() {
        return procedure(bffContract.releases.previewDestroy)
            .use(requireAuth())
            .use(accessDelegated(FLEET_REASON))
            .effect(function* ({ input }) {
                const previews = yield* ReleasePreviewsService
                const body = input.body ?? {}
                return yield* previews.destroy(input.params.id, body.reason)
            })
    }

    @Implement(bffContract.releases.insights)
    insights() {
        return procedure(bffContract.releases.insights)
            .use(requireAuth())
            .use(accessDelegated(INSIGHTS_REASON))
            .effect(function* ({ input }) {
                const insights = yield* ReleaseInsightsService
                return yield* insights.get(
                    input.query.range,
                    input.query.groupBy
                )
            })
    }

    @Implement(bffContract.releases.insightsCsv)
    insightsCsv() {
        return procedure(bffContract.releases.insightsCsv)
            .use(requireAuth())
            .use(accessDelegated(INSIGHTS_REASON))
            .effect(function* ({ input }) {
                const insights = yield* ReleaseInsightsService
                return yield* insights.insightsCsv(input.query.range)
            })
    }

    @Implement(bffContract.releases.policy.read)
    policyRead() {
        return procedure(bffContract.releases.policy.read)
            .use(requireAuth())
            .use(accessDelegated(POLICY_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.readReleasePolicy(
                    input.params.projectId,
                    input.params.serviceId
                )
            })
    }

    @Implement(bffContract.releases.policy.write)
    policyWrite() {
        return procedure(bffContract.releases.policy.write)
            .use(requireAuth())
            .use(accessDelegated(POLICY_REASON))
            .effect(function* ({ input }) {
                const releases = yield* ReleasesService
                return yield* releases.writeReleasePolicy(
                    input.params.projectId,
                    input.params.serviceId,
                    input.body
                )
            })
    }
}
