import { Context } from 'effect'

import type { ObjectStorageConfig } from './object-storage/object-storage.config'

/** The resolved environment, provided once by the buckets module. */
export class ObjectStorageConfigPort extends Context.Service<
    ObjectStorageConfigPort,
    ObjectStorageConfig
>()('runtime/ObjectStorageConfigPort') {}
