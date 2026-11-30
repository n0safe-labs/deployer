/**
 * Deep imports are required while the legacy `components/dashboard/status.tsx`
 * still exists: `@/components/dashboard/status` resolves to that file first.
 * Import `@/components/dashboard/status/Status` (or `./Status`) until the old
 * file is deleted in the call-site migration.
 */
export { Status, type StatusProps } from './Status'
export {
    lookupStatus,
    resolveStatus,
    STATUS_VOCABULARY,
    type ResolvedStatus,
    type StatusModel,
    type StatusTone,
    type StatusValue,
    type StatusWord,
} from './vocabulary'
