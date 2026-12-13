'use client'

/**
 * Thin shim: `useUrlState` moved to `./query/use-search-param`. Re-exported here (with the
 * same names and signature) so every existing `from '@/lib/use-url-state'` import keeps
 * working unchanged. New code should import from `@/lib/query` directly.
 */
export { useUrlState } from './query/use-search-param'
export type { UrlStateApi, UseUrlStateOptions } from './query/use-search-param'
