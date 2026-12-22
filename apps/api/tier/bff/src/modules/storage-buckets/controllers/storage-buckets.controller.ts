import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StorageBucketsService } from '../services/storage-buckets.service'

/**
 * Managed object-storage buckets, CORS, lifecycle, presigning and metering.
 *
 * The runtime owns every rule: project/operator access, provisioning, the
 * bucket-scoped credential (never returned), presign expiry, CORS/lifecycle
 * validation and metering. The BFF forwards the caller's credentials and the
 * runtime's own shapes; a refusal reaches the person unchanged.
 */
const DELEGATED =
    'the runtime owns project/operator access and every object-storage bucket rule; the BFF forwards the caller credentials'

const contract = bffContract.storageBuckets

@Controller()
export class StorageBucketsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.list(input)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.create(input)
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.get(input)
            })
    }

    @Implement(contract.delete)
    remove() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.remove(input)
            })
    }

    @Implement(contract.rotateCredentials)
    rotateCredentials() {
        return procedure(contract.rotateCredentials)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.rotateCredentials(input)
            })
    }

    @Implement(contract.presignGet)
    presignGet() {
        return procedure(contract.presignGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.presignGet(input)
            })
    }

    @Implement(contract.presignPut)
    presignPut() {
        return procedure(contract.presignPut)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.presignPut(input)
            })
    }

    @Implement(contract.cors.get)
    corsGet() {
        return procedure(contract.cors.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.corsGet(input)
            })
    }

    @Implement(contract.cors.put)
    corsPut() {
        return procedure(contract.cors.put)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.corsPut(input)
            })
    }

    @Implement(contract.cors.delete)
    corsDelete() {
        return procedure(contract.cors.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.corsDelete(input)
            })
    }

    @Implement(contract.lifecycle.get)
    lifecycleGet() {
        return procedure(contract.lifecycle.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.lifecycleGet(input)
            })
    }

    @Implement(contract.lifecycle.put)
    lifecyclePut() {
        return procedure(contract.lifecycle.put)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.lifecyclePut(input)
            })
    }

    @Implement(contract.lifecycle.delete)
    lifecycleDelete() {
        return procedure(contract.lifecycle.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.lifecycleDelete(input)
            })
    }

    @Implement(contract.usage)
    usage() {
        return procedure(contract.usage)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.usage(input)
            })
    }

    @Implement(contract.measure)
    measure() {
        return procedure(contract.measure)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.measure(input)
            })
    }

    @Implement(contract.measureAll)
    measureAll() {
        return procedure(contract.measureAll)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.measureAll(input)
            })
    }

    @Implement(contract.health)
    health() {
        return procedure(contract.health)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.health(input)
            })
    }

    @Implement(contract.measureRuns)
    measureRuns() {
        return procedure(contract.measureRuns)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.measureRuns(input)
            })
    }

    @Implement(contract.objects.list)
    objectsList() {
        return procedure(contract.objects.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsList(input)
            })
    }

    @Implement(contract.objects.stat)
    objectsStat() {
        return procedure(contract.objects.stat)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsStat(input)
            })
    }

    @Implement(contract.objects.download)
    objectsDownload() {
        return procedure(contract.objects.download)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsDownload(input)
            })
    }

    @Implement(contract.objects.upload)
    objectsUpload() {
        return procedure(contract.objects.upload)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsUpload(input)
            })
    }

    @Implement(contract.objects.presignGet)
    objectsPresignGet() {
        return procedure(contract.objects.presignGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsPresignGet(input)
            })
    }

    @Implement(contract.objects.presignPut)
    objectsPresignPut() {
        return procedure(contract.objects.presignPut)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsPresignPut(input)
            })
    }

    @Implement(contract.objects.delete)
    objectsDelete() {
        return procedure(contract.objects.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const buckets = yield* StorageBucketsService
                return yield* buckets.objectsDelete(input)
            })
    }
}
