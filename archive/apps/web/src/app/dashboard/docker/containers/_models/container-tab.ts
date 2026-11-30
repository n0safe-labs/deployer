import { z } from 'zod'

/**
 * Container detail tabs ↔ `?tab=`, so each panel is linkable and the browser's
 * back button walks the tabs a visitor opened. Five jobs: what it is, its
 * output, its shell, its filesystem, its full inspect record.
 */
export const CONTAINER_TABS = [
    'overview',
    'logs',
    'exec',
    'files',
    'inspect',
] as const

export type ContainerTab = (typeof CONTAINER_TABS)[number]

export const DEFAULT_CONTAINER_TAB: ContainerTab = 'overview'

export function isContainerTab(value: string): value is ContainerTab {
    return (CONTAINER_TABS as readonly string[]).includes(value)
}

export const containerTabSchema = z.enum(CONTAINER_TABS).default(
    DEFAULT_CONTAINER_TAB
)

export const containerDetailSearchSchema = z.object({
    tab: containerTabSchema,
})
