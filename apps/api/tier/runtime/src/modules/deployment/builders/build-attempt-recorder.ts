import { Context, Effect } from 'effect'

import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import type { BuildStage as ContractBuildStage } from '@deployer/runtime-contracts/modules/builds'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    appendBuildLogChunk,
    finishBuildAttempt,
    findRecordedDigestForImage,
    insertBuildArtifact,
    markBuildAttemptLogTruncated,
    openBuildAttempt,
    recordBuildDetection,
    recordBuildImage,
    recordBuildRunner,
    recordBuildSourceRef,
    type BuildArtifactInsert,
    type BuildAttemptTerminalState,
} from '../../builds/attempt-ledger/attempt-ledger'
import { buildLogHub } from '../../builds/build-log-hub/build-log-hub'
import {
    BuildLogPipeline,
    type BuildLogChunkPayload,
} from '../../builds/build-log-pipeline/build-log-pipeline'

type RuntimeDbHandle = Context.Service.Shape<typeof RuntimeDb>

export type OpenBuildAttemptRecorderInput = {
    readonly deploymentId: string
    readonly serviceId: string
    readonly builderRequested: string | null
    readonly sourceRef: string | null
    readonly secrets: readonly string[]
    /** Persisted beside the attempt (e.g. the resolved build limits). */
    readonly metadata?: Record<string, unknown> | null
}

export type BuildAttemptFailure = {
    readonly stage: ContractBuildStage
    readonly exitCode: number | null
    readonly reason: string
    readonly logTail: string
}

/**
 * C05 — the artifact builder's handle on its attempt row, its log pipeline and
 * the live hub.
 *
 * Every method is best-effort EXCEPT `persistArtifact`: bookkeeping must never
 * fail a build that succeeded, but a build that cannot record its digest and
 * artifact has not actually produced a deployable release, so that one write
 * fails the pipeline at `finalize`.
 */
export class BuildAttemptRecorder {
    readonly log: BuildLogPipeline

    private constructor(
        readonly attemptId: string | null,
        readonly projectId: string | null,
        readonly buildServerLabel: string | null,
        readonly startedAt: string | null,
        private readonly database: RuntimeDbHandle,
        private readonly port: Context.Service.Shape<
            typeof RuntimeDatabasePort
        >,
        input: OpenBuildAttemptRecorderInput
    ) {
        const id = this.attemptId
        this.log = new BuildLogPipeline({
            attemptId: id,
            secrets: input.secrets,
            writeChunk:
                id === null ? undefined : (chunk) => this.writeChunk(id, chunk),
            onLine:
                id === null
                    ? undefined
                    : (line) => {
                          buildLogHub.publish(id, line)
                      },
            onTruncated:
                id === null
                    ? undefined
                    : () => {
                          buildLogHub.markTruncated(id)
                          void Effect.runPromise(
                              this.attemptEffect((db) =>
                                  markBuildAttemptLogTruncated(db, id)
                              ).pipe(Effect.ignore)
                          )
                      },
            onWriteError: (cause) => {
                void Effect.runPromise(
                    Effect.logWarning(
                        `Build log chunk for attempt '${String(id)}' could not be persisted: ${String(cause)}`
                    )
                )
            },
        })
    }

    /**
     * Opens a row, or returns a tail-only recorder when the ledger is
     * unreachable (existing specs provide a bare handle; a database blip must
     * not stop a build).
     */
    static open(
        input: OpenBuildAttemptRecorderInput
    ): Effect.Effect<
        BuildAttemptRecorder,
        never,
        RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const port = yield* RuntimeDatabasePort
            const serviceId = input.serviceId
            const opened =
                typeof (database as { use?: unknown } | null)?.use ===
                'function'
                    ? yield* database
                          .use((db) =>
                              openBuildAttempt(db, {
                                  deploymentId: input.deploymentId,
                                  serviceId:
                                      serviceId.trim() === ''
                                          ? null
                                          : serviceId,
                                  builderRequested: input.builderRequested,
                                  sourceRef: input.sourceRef,
                                  ...(input.metadata === undefined
                                      ? {}
                                      : { metadata: input.metadata }),
                              })
                          )
                          .pipe(
                              Effect.provideService(RuntimeDatabasePort, port),
                              Effect.catchCause((cause) =>
                                  Effect.logWarning(
                                      `The build attempt could not be opened; continuing without attempt bookkeeping (${String(cause)})`
                                  ).pipe(Effect.as(null))
                              )
                          )
                    : null
            return new BuildAttemptRecorder(
                opened?.attempt.id ?? null,
                opened?.projectId ?? null,
                opened?.buildServerLabel ?? null,
                opened?.attempt.startedAt?.toISOString() ?? null,
                database,
                port,
                input
            )
        })
    }

    recordDetection(input: {
        readonly builder: string
        readonly builderRequested: string | null
        readonly builderReason: string | null
    }): Effect.Effect<void> {
        return this.bestEffort((db) =>
            recordBuildDetection(db, this.attemptId ?? '', input)
        )
    }

    recordRunner(input: {
        readonly executionMode: 'local' | 'remote'
        readonly runnerName: string | null
    }): Effect.Effect<void> {
        return this.bestEffort((db) =>
            recordBuildRunner(db, this.attemptId ?? '', input)
        )
    }

    recordSourceRef(sourceRef: string | null): Effect.Effect<void> {
        if (sourceRef === null) return Effect.void
        return this.bestEffort((db) =>
            recordBuildSourceRef(db, this.attemptId ?? '', sourceRef)
        )
    }

    /** Records the image + digest as soon as the publisher knows them (best effort). */
    recordImage(image: string, digest: string | null): Effect.Effect<void> {
        return this.bestEffort((db) =>
            recordBuildImage(db, this.attemptId ?? '', { image, digest })
        )
    }

    /**
     * The digest an earlier artifact recorded for this exact image (cache reuse).
     * Best effort: null when the ledger has no row, and the caller records a
     * typed `missing` digest instead of guessing the tag.
     */
    findRecordedDigest(image: string): Effect.Effect<string | null> {
        if (this.attemptId === null) return Effect.succeed(null)
        return this.attemptEffect((db) =>
            findRecordedDigestForImage(db, image)
        ).pipe(Effect.catchCause(() => Effect.succeed(null)))
    }

    /**
     * Persists the artifact row. This is the ONE bookkeeping write allowed to
     * fail the build: a release without its digest/evidence is not deployable.
     */
    persistArtifact(
        input: Omit<BuildArtifactInsert, 'attemptId'>
    ): Effect.Effect<void, RuntimeInvalid> {
        if (this.attemptId === null) return Effect.void
        const attemptId = this.attemptId
        return this.attemptEffect((db) =>
            insertBuildArtifact(db, { ...input, attemptId })
        ).pipe(
            Effect.asVoid,
            Effect.mapError(
                (cause) =>
                    new RuntimeInvalid({
                        reason: `The build produced ${input.image}, but its artifact record could not be written: ${describe(cause)}`,
                    })
            )
        )
    }

    finish(input: {
        readonly state: BuildAttemptTerminalState
        readonly image: string | null
        readonly digest: string | null
        readonly failure: BuildAttemptFailure | null
        readonly metadata?: Record<string, unknown> | null
    }): Effect.Effect<void> {
        const attemptId = this.attemptId
        return Effect.gen({ self: this }, function* () {
            yield* Effect.promise(() => this.log.close())
            if (attemptId === null) return
            const failure =
                input.failure === null
                    ? null
                    : {
                          stage: input.failure.stage,
                          exitCode: input.failure.exitCode,
                          reason: input.failure.reason,
                          logTail: input.failure.logTail,
                      }
            yield* this.bestEffort((db) =>
                finishBuildAttempt(db, attemptId, {
                    state: input.state,
                    image: input.image,
                    imageDigest: input.digest,
                    failure,
                    startedAt: this.startedAt,
                    ...(input.metadata === undefined || input.metadata === null
                        ? {}
                        : { metadata: input.metadata }),
                })
            )
            buildLogHub.close(attemptId)
        }).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `The terminal build attempt write failed for '${attemptId ?? 'unknown'}': ${String(cause)}`
                )
            )
        )
    }

    private attemptEffect<A>(
        fn: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, unknown> {
        return this.database
            .use(fn)
            .pipe(Effect.provideService(RuntimeDatabasePort, this.port))
    }

    private bestEffort(
        fn: (db: GlobalDatabase) => Promise<unknown>
    ): Effect.Effect<void> {
        if (this.attemptId === null) return Effect.void
        return this.attemptEffect(fn).pipe(
            Effect.asVoid,
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `Build attempt bookkeeping for '${String(this.attemptId)}' failed (the build is unaffected): ${String(cause)}`
                )
            )
        )
    }

    private writeChunk(
        attemptId: string,
        chunk: BuildLogChunkPayload
    ): Promise<void> {
        return Effect.runPromise(
            this.attemptEffect((db) =>
                appendBuildLogChunk(db, { attemptId, ...chunk })
            )
        ).then(
            () => undefined,
            () => undefined
        )
    }
}

function describe(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null) {
        if ('reason' in cause && typeof cause.reason === 'string') {
            return cause.reason
        }
        if ('message' in cause && typeof cause.message === 'string') {
            return cause.message
        }
    }
    return String(cause)
}
