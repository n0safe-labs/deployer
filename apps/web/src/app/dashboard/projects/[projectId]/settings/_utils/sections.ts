/**
 * The four settings jobs, in nav order.
 *
 * One list: the route's `?section=` enum, the nav and the section switch all read
 * it, so a section that exists in the URL cannot be missing from the nav.
 */
export const SETTINGS_SECTION_IDS = [
    'general',
    'domains',
    'access',
    'danger',
] as const

export type SettingsSection = (typeof SETTINGS_SECTION_IDS)[number]

export const SETTINGS_SECTIONS = [
    { id: 'general', label: 'General' },
    { id: 'domains', label: 'Domains' },
    { id: 'access', label: 'Access' },
    { id: 'danger', label: 'Danger' },
] as const satisfies readonly { id: SettingsSection; label: string }[]
