'use client'

import {
    DataTable,
    Kbd,
    PageFrame,
    PageHeader,
    Panel,
} from '@deployer/ui/dashboard'

import { shortcutGroups } from '@/domains/preferences/shortcuts'

/**
 * Preferences: the honest version.
 *
 * The former density, motion, time/number format and landing-page controls had no
 * consumer, so they are gone rather than pretending. What remains is reference
 * material: the keyboard shortcuts and a pointer to the header theme toggle. Both
 * are local to the browser; no account preference is stored.
 */
export default function PreferencesPage() {
    return (
        <PageFrame>
            <PageHeader
                title="Preferences"
                description="Keyboard shortcuts and where the theme lives. These are local to this browser; no account preference is stored."
            />

            <Panel
                title="Appearance"
                description="The console's theme is a browser-local choice, not an account setting."
                padded
            >
                <p className="text-muted-foreground">
                    Use the theme toggle in the header to switch between the
                    system theme, light and dark. The console has no density,
                    motion, timestamp, number-format or landing-page preference
                    yet; those controls were removed because they did not change
                    what you saw.
                </p>
            </Panel>

            <p className="text-muted-foreground text-sm">
                Shortcuts work anywhere in the console. Press ? to open this
                same list in a dialog.
            </p>

            <DataTable
                caption="Keyboard shortcuts"
                rows={shortcutGroups().flatMap((group) =>
                    group.items.map((entry) => ({
                        group: group.title,
                        ...entry,
                    }))
                )}
                getRowId={(entry) => `${entry.group}:${entry.label}`}
                columns={[
                    {
                        id: 'keys',
                        header: 'Keys',
                        primary: true,
                        width: '8rem',
                        cell: (entry) => (
                            <span className="flex flex-wrap items-center gap-1">
                                {entry.keys.map((key) => (
                                    <Kbd key={key}>{key}</Kbd>
                                ))}
                                {entry.sequence === true ? (
                                    <span className="text-muted-foreground text-xs">
                                        then
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'label',
                        header: 'Does',
                        cell: (entry) => entry.label,
                    },
                    {
                        id: 'group',
                        header: 'Where',
                        width: '9rem',
                        hideBelow: 'md',
                        cell: (entry) => (
                            <span className="text-muted-foreground text-xs">
                                {entry.group}
                            </span>
                        ),
                    },
                ]}
            />

            <p className="text-muted-foreground text-xs">
                There is no account-level preference to save. The theme is
                remembered by this browser; the shortcut list is the same for
                everyone.
            </p>
        </PageFrame>
    )
}
