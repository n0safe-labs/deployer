import type { TemplateBrowseCatalogueInput } from '@deployer/bff-contracts'

export const TEMPLATE_PAGE_SIZE = 12

export interface TemplateBrowseState {
    q: string
    category: string
    kind: 'all' | 'app' | 'database'
    provider: string
    runtime: string
    sort: 'popular' | 'newest' | 'name'
    verifiedOnly: 'all' | 'verified'
    page: number
}

/** URL state to the marketplace query: defaults are omitted and `q` is trimmed. */
export function templateBrowseInput(
    state: TemplateBrowseState
): TemplateBrowseCatalogueInput {
    const q = state.q.trim()
    return {
        ...(q === '' ? {} : { q }),
        ...(state.category === 'all' ? {} : { category: state.category }),
        ...(state.kind === 'all' ? {} : { kind: state.kind }),
        ...(state.provider === 'all'
            ? {}
            : {
                  provider: state.provider as NonNullable<
                      TemplateBrowseCatalogueInput['provider']
                  >,
              }),
        ...(state.runtime === 'all' ? {} : { runtime: state.runtime }),
        ...(state.verifiedOnly === 'verified' ? { verifiedOnly: true } : {}),
        sort: state.sort,
        page: state.page,
        pageSize: TEMPLATE_PAGE_SIZE,
    }
}

/** Clamp a 1-based page into the server's answer; an unknown/zero page count reads as 1. */
export function clampTemplatePage(page: number, totalPages: number): number {
    if (!Number.isFinite(page) || page < 1) return 1
    const pages = Number.isFinite(totalPages)
        ? Math.max(1, Math.floor(totalPages))
        : 1
    return Math.min(Math.floor(page), pages)
}

/** True when the server answered a non-empty catalogue but the URL page is past the end. */
export function isTemplateBrowsePageOutOfRange(
    page: number,
    total: number,
    totalPages: number
): boolean {
    return total > 0 && page > Math.max(1, Math.floor(totalPages))
}

/** "Page 2 of 3 · 25 templates" — the server's total, never a client count. */
export function templateBrowseTotalsLabel(
    page: number,
    totalPages: number,
    total: number
): string {
    const pages = Math.max(1, Math.floor(totalPages))
    const current = clampTemplatePage(page, pages)
    return `Page ${String(current)} of ${String(pages)} · ${String(total)} ${total === 1 ? 'template' : 'templates'}`
}
