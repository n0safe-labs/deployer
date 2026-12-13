/**
 * The assistant's contract types, re-exported in one place.
 *
 * The module is written concurrently with this screen; the dashboard consumes it
 * exactly as the barrel will export it. Keeping the import in one file means the
 * integration point is one line, not one per component.
 */
export type {
    AiSuggestion,
    AiSuggestionList,
    AiStatus,
    AiUsage,
} from '@deployer/bff-contracts/modules/ai'
