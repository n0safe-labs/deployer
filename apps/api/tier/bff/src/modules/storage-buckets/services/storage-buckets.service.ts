import { Context, Effect } from 'effect'

import { servicesStorageContract } from '@deployer/bff-contracts'

import { StorageBucketClientsPort } from '../storage-buckets.clients.port'

import type { ContractRouterClient } from '@orpc/contract'

type StorageBucketClient = ContractRouterClient<typeof servicesStorageContract>
/** The flat procedures; `cors`/`lifecycle` are nested routers. */
type StorageBucketProcedure =
    | 'list'
    | 'create'
    | 'get'
    | 'delete'
    | 'rotateCredentials'
    | 'presignGet'
    | 'presignPut'
    | 'usage'
    | 'measure'
    | 'measureAll'
    | 'measureRuns'
    | 'health'
type StorageBucketInput<K extends StorageBucketProcedure> = Parameters<
    StorageBucketClient[K]
>[0]
type CorsClient = StorageBucketClient['cors']
type LifecycleClient = StorageBucketClient['lifecycle']
type ObjectsClient = StorageBucketClient['objects']

function storageBucketClient() {
    return Effect.gen(function* () {
        const clients = yield* StorageBucketClientsPort
        return clients.effectFor('runtime', servicesStorageContract)
    })
}

/**
 * The runtime's managed object-storage client, resolved once per method.
 *
 * The runtime owns every rule — project/operator access, bucket provisioning,
 * credential issuance and rotation, presigning, CORS/lifecycle validation, and
 * metering. This service forwards the caller's credentials and the exact input;
 * it never re-implements a check and never sees a bucket secret.
 */
class StorageBucketsServiceImpl {
    list(input: StorageBucketInput<'list'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.list(input)
        })
    }

    create(input: StorageBucketInput<'create'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.create(input)
        })
    }

    get(input: StorageBucketInput<'get'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.get(input)
        })
    }

    remove(input: StorageBucketInput<'delete'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.delete(input)
        })
    }

    rotateCredentials(input: StorageBucketInput<'rotateCredentials'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.rotateCredentials(input)
        })
    }

    presignGet(input: StorageBucketInput<'presignGet'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.presignGet(input)
        })
    }

    presignPut(input: StorageBucketInput<'presignPut'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.presignPut(input)
        })
    }

    corsGet(input: Parameters<CorsClient['get']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.cors.get(input)
        })
    }

    corsPut(input: Parameters<CorsClient['put']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.cors.put(input)
        })
    }

    corsDelete(input: Parameters<CorsClient['delete']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.cors.delete(input)
        })
    }

    lifecycleGet(input: Parameters<LifecycleClient['get']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.lifecycle.get(input)
        })
    }

    lifecyclePut(input: Parameters<LifecycleClient['put']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.lifecycle.put(input)
        })
    }

    lifecycleDelete(input: Parameters<LifecycleClient['delete']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.lifecycle.delete(input)
        })
    }

    usage(input: StorageBucketInput<'usage'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.usage(input)
        })
    }

    measure(input: StorageBucketInput<'measure'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.measure(input)
        })
    }

    measureAll(input: StorageBucketInput<'measureAll'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.measureAll(input)
        })
    }

    measureRuns(input: StorageBucketInput<'measureRuns'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.measureRuns(input)
        })
    }

    health(input: StorageBucketInput<'health'>) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.health(input)
        })
    }

    objectsList(input: Parameters<ObjectsClient['list']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.list(input)
        })
    }

    objectsStat(input: Parameters<ObjectsClient['stat']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.stat(input)
        })
    }

    objectsDownload(input: Parameters<ObjectsClient['download']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.download(input)
        })
    }

    objectsUpload(input: Parameters<ObjectsClient['upload']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.upload(input)
        })
    }

    objectsPresignGet(input: Parameters<ObjectsClient['presignGet']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.presignGet(input)
        })
    }

    objectsPresignPut(input: Parameters<ObjectsClient['presignPut']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.presignPut(input)
        })
    }

    objectsDelete(input: Parameters<ObjectsClient['delete']>[0]) {
        return Effect.gen(function* () {
            const runtime = yield* storageBucketClient()
            return yield* runtime.objects.delete(input)
        })
    }
}

export type StorageBucketsServiceShape = StorageBucketsServiceImpl

export class StorageBucketsService extends Context.Service<
    StorageBucketsService,
    StorageBucketsServiceShape
>()('bff/StorageBucketsService') {
    static readonly live = StorageBucketsServiceImpl
}
