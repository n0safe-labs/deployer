/**
 * G09 log-search index metadata.
 *
 * `runtime_logs` gained its structured columns in G02/G10 and is intentionally
 * not edited here. The log-search scaling index is a generated tsvector column
 * plus GIN/trigram indexes added by migration 0312; these constants keep the
 * migration, Drizzle assertions and repository query references in one place.
 */
export const LOG_SEARCH_TSV_COLUMN = 'message_tsv'
export const LOG_SEARCH_TSV_GIN_INDEX = 'runtime_logs_message_tsv_gin_idx'
export const LOG_SEARCH_TRGM_INDEX = 'runtime_logs_message_trgm_idx'
export const LOG_SEARCH_ORG_SCOPE_CURSOR_INDEX =
    'runtime_logs_org_scope_cursor_idx'
export const LOG_SEARCH_TRGM_EXTENSION = 'pg_trgm'
