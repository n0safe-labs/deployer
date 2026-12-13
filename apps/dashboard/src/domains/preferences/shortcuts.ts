import { en } from '@/i18n/messages/en'
import { ADMIN, INBOX, WORK } from '@/lib/nav/nav'

/**
 * The keyboard shortcuts the dashboard has, as data. The shortcuts dialog and the reference
 * table in Settings both render this, so they cannot disagree with each other; the go-to keys
 * are read from `nav.ts`, the same list `use-go-to-keys.ts` listens to.
 */
export interface ShortcutEntry {
    /** One cap per element: `['g', 'p']` is "g, then p". */
    keys: readonly string[]
    /** True when the keys are pressed one after the other, not together. */
    sequence?: boolean
    label: string
}

export interface ShortcutGroup {
    id: string
    title: string
    items: readonly ShortcutEntry[]
}

export function shortcutGroups(): readonly ShortcutGroup[] {
    const goTo = [...WORK, ...ADMIN, INBOX].flatMap((item) =>
        item.key === undefined
            ? []
            : [
                  {
                      keys: ['g', item.key],
                      sequence: true,
                      label: `Go to ${en[item.labelKey]}`,
                  } satisfies ShortcutEntry,
              ]
    )
    return [
        {
            id: 'general',
            title: 'Anywhere',
            items: [
                {
                    keys: ['⌘', 'K'],
                    label: 'Open the command palette (Ctrl K on Windows and Linux)',
                },
                { keys: ['?'], label: 'Show keyboard shortcuts' },
                {
                    keys: ['Esc'],
                    label: 'Close a dialog, menu or sheet; clear a search box',
                },
            ],
        },
        { id: 'navigation', title: 'Go to a section', items: goTo },
        {
            id: 'lists',
            title: 'In lists and forms',
            items: [
                { keys: ['Tab'], label: 'Move to the next control' },
                {
                    keys: ['Shift', 'Tab'],
                    label: 'Move to the previous control',
                },
                {
                    keys: ['↑', '↓'],
                    label: 'Move between options in a menu, tab bar or segmented control',
                },
                {
                    keys: ['Enter'],
                    label: 'Activate the focused link or button',
                },
                {
                    keys: ['Space'],
                    label: 'Toggle the focused switch or checkbox',
                },
            ],
        },
    ]
}
