import { Context, Effect } from 'effect'

import type { ConfigRepoConnectionConnect } from '@deployer/project-contracts/modules/config-repo/index'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

/**
 * Config repository at the edge — forwards to svc-project and changes nothing.
 *
 * Every rule (trust, plan hashes, idempotency, operator check, tenant scoping
 * and output redaction) lives in the project service; this module only forwards
 * the caller's credentials and exact input through `ProjectReadsPort`, so typed
 * refusals (`ConfigRepoInvalid`/`Conflict`/`Forbidden`/`Unavailable`) arrive
 * untouched and a drifted/unavailable answer is never reshaped into "clean".
 */
class ConfigRepoServiceImpl {
    private repo() {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return projects.effect.configRepo
        })
    }

    connections() {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.connections({})
        })
    }

    connect(input: ConfigRepoConnectionConnect) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.connect(input)
        })
    }

    disconnect(input: { readonly connectionId: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.disconnect(input)
        })
    }

    status() {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.status({})
        })
    }

    drift(input: { readonly commit?: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.drift(input)
        })
    }

    plan(input: { readonly commit?: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.plan(input)
        })
    }

    apply(input: { readonly commit: string; readonly planHash: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.apply(input)
        })
    }

    rollback(input: { readonly toCommit: string; readonly planHash?: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.rollback(input)
        })
    }

    history(input: { readonly limit: number }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.history(input)
        })
    }

    managed(input: { readonly project?: string; readonly service?: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.managed(input)
        })
    }

    sync(input: { readonly branch?: string }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.sync(input)
        })
    }

    publishPreview(input: {
        readonly files: readonly {
            readonly path: string
            readonly content: string
        }[]
        readonly mode: 'push' | 'pull-request'
        readonly branch?: string
        readonly message?: string
    }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.publishPreview({
                ...input,
                files: input.files.map((file) => ({
                    path: file.path,
                    content: file.content,
                })),
            })
        })
    }

    publish(input: {
        readonly files: readonly {
            readonly path: string
            readonly content: string
        }[]
        readonly mode: 'push' | 'pull-request'
        readonly branch?: string
        readonly message: string
        readonly previewHash: string
        readonly baseCommit?: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* this.repo()
            return yield* repo.publish({
                ...input,
                files: input.files.map((file) => ({
                    path: file.path,
                    content: file.content,
                })),
            })
        })
    }
}

export type ConfigRepoServiceShape = ConfigRepoServiceImpl

export class ConfigRepoService extends Context.Service<
    ConfigRepoService,
    ConfigRepoServiceShape
>()('bff/ConfigRepoService') {
    static readonly live = ConfigRepoServiceImpl
}
