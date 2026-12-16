import { domainError } from '@n0safe-labs/effect-core'

/**
 * The local managed-database backup directory is not configured. Backups are
 * encrypted artifacts written under `DATABASE_BACKUP_DIR` (a mounted durable
 * directory); this runtime never falls back to the container's writable layer.
 *
 * `code` is the typed refusal a caller switches on; `reason` names the env
 * variable and the manual export/restore path.
 */
export class DatabaseBackupDestinationNotConfigured extends domainError(
    'DatabaseBackupDestinationNotConfigured',
    'dependency_missing'
)<{
    readonly code: 'backup_destination_not_configured'
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
