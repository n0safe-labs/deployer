/**
 * Standard Operations - Unified Entry Point
 *
 * Provides a single `standard` object with methods for different validation libraries.
 * Currently supports Zod-based standard operations.
 *
 * @example
 * ```typescript
 * import { standard } from '@deployer/orpc-utils';
 * import z from 'zod/v4';
 *
 * const userSchema = z.object({
 *   id: z.uuid(),
 *   name: z.string(),
 *   email: z.string().email(),
 * });
 *
 * // Create Zod-based standard operations
 * const userOps = standard.zod(userSchema, 'user');
 *
 * // Use the operations
 * const readContract = userOps.read().build();
 * const listContract = userOps.list().build();
 * ```
 */

// Re-export all Zod standard operations from canonical location
export * from '@deployer/orpc-utils/operations/zod/standard-operations'
export {
    type ZodEntitySchema,
    type ZodEntityOperationOptions,
} from '@deployer/orpc-utils/operations/zod/standard-operations'

// Re-export list builder
export {
    ListOperationBuilder,
    createListConfig,
    createFilterConfig,
    type BuilderFilterField,
    type ListQuerySpec,
} from '@deployer/orpc-utils/operations/zod/list-builder'

// Re-export query config factories (pagination + sorting) used by list/search ops.
// The ZOD variants (not the base standard-schema ones) — they produce
// ZodSchemaWithConfig, which is what ZodStandardOperations consumes.
export {
    createPaginationConfigSchema,
    createSortingConfigSchema,
    type PaginationConfig,
    type SortingConfig,
} from '@deployer/orpc-utils/operations/zod/utils/index'

// Re-export base standard operations types
export {
    BaseStandardOperations,
    type EntityOperationOptions,
    type ListOperationOptions,
    type ListPlainOptions,
} from '@deployer/orpc-utils/operations/base/standard-operations'

// Re-export utilities
export * from '@deployer/orpc-utils/operations/zod/utils/index'

// Create the standard operations factory for convenience
import { zodStandard } from '@deployer/orpc-utils/operations/zod/standard-operations'

export const standard = {
    zod: zodStandard,
}
