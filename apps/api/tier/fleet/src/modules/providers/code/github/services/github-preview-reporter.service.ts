/**
 * DEPLOY-099: report a preview outcome back to GitHub — a commit status on the PR's
 * head commit and one comment carrying the preview URL / gate result.
 *
 * The controller calls this AFTER it has an answer, and recovers its failure: a
 * GitHub hiccup must never turn a dispatched webhook into an error.
 */
import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { GitHub } from '@/core/ports/github.port'

import {
    GithubAppsStore,
    type GithubAppsStoreShape,
} from '../repositories/github-apps.repository'

/** The comment body marker: the one comment the bot edits in place. */
const COMMENT_MARKER = '<!-- deployer-preview -->'

/** The check name GitHub shows for the preview gate. */
const STATUS_CONTEXT = 'deployer/preview'

export type PreviewReportState = 'pending' | 'success' | 'failure'

export type PreviewReport = {
    owner: string
    repo: string
    commitSha: string
    prNumber: number
    state: PreviewReportState
    /** One line: what happened (`Preview ready`, `Skipped: rule:x`, …). */
    description: string
    previewUrl?: string | null
}

const ICON: Record<PreviewReportState, string> = {
    pending: '⏳',
    success: '✅',
    failure: '❌',
}

function commentBody(input: PreviewReport): string {
    const lines = [
        COMMENT_MARKER,
        `### ${ICON[input.state]} Preview ${input.state === 'pending' ? 'deploying' : input.state}`,
        '',
        `- **Result:** ${input.description}`,
        `- **Commit:** \`${input.commitSha.slice(0, 7)}\``,
    ]
    if (input.previewUrl) lines.push(`- **Preview:** ${input.previewUrl}`)
    return lines.join('\n')
}

export type GithubPreviewReporterShape = {
    readonly report: (
        input: PreviewReport
    ) => Effect.Effect<
        { reported: boolean },
        unknown,
        GitHub | GithubAppsStore | RequirementsOf<GithubAppsStoreShape>
    >
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GithubPreviewReporter extends Context.Service<
    GithubPreviewReporter,
    GithubPreviewReporterShape
>()('fleet/GithubPreviewReporter') {
    static readonly live = class GithubPreviewReporterImpl implements GithubPreviewReporterShape {
        report(
            input: PreviewReport
        ): ReturnType<GithubPreviewReporterShape['report']> {
            return Effect.gen(function* () {
                const store = yield* GithubAppsStore
                const apps = yield* store.findProviderApps()
                const app = apps.find(
                    (row) => row.installationId && row.appId !== 'pat'
                )
                if (!app?.installationId) {
                    yield* Effect.logWarning(
                        `Preview report skipped: no GitHub App with an installation is configured`
                    )
                    return { reported: false }
                }

                const gitHub = yield* GitHub
                yield* gitHub.registerInstallation(app.id, {
                    appId: app.appId,
                    privateKey: app.privateKey,
                    ...(app.clientId ? { clientId: app.clientId } : {}),
                    ...(app.clientSecret
                        ? { clientSecret: app.clientSecret }
                        : {}),
                    ...(app.webhookSecret
                        ? { webhookSecret: app.webhookSecret }
                        : {}),
                })

                const installationId = Number(app.installationId)
                yield* gitHub.createCommitStatus(
                    input.owner,
                    input.repo,
                    input.commitSha,
                    input.state,
                    STATUS_CONTEXT,
                    input.description,
                    input.previewUrl ?? null,
                    app.id,
                    installationId
                )
                yield* gitHub.upsertPullRequestComment(
                    input.owner,
                    input.repo,
                    input.prNumber,
                    COMMENT_MARKER,
                    commentBody(input),
                    app.id,
                    installationId
                )
                return { reported: true }
            })
        }
    }
}
