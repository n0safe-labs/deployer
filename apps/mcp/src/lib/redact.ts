/**
 * Credential redaction now lives in `@deployer/orpc-utils/client/redact` as the
 * additive merge of the SDK core and the patterns that used to be defined here
 * (kept verbatim there). This module stays as the MCP-local spelling —
 * `redactSecrets` (plural) and `safeMessage` — so existing imports are
 * untouched; the file itself is grouping debt for a later step.
 */
export {
    redactSecret as redactSecrets,
    safeMessage,
} from '@deployer/orpc-utils/client/redact'
