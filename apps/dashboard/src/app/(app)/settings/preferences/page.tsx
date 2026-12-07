'use client'

import {
    Button,
    DataTable,
    InlineAlert,
    Kbd,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    Section,
    Select,
    StatusBadge,
} from '@deployer/ui/dashboard'

import {
    DENSITIES,
    isDefaultPreferences,
    LANDING_LABEL,
    LANDING_PAGES,
    LOCALES,
    LOCALE_LABEL,
    MOTIONS,
    previewFormats,
    TIME_MODES,
    TIME_ZONES,
    type Preferences,
} from '@/domains/preferences/model'
import { usePreferences } from '@/domains/preferences/provider'
import { shortcutGroups } from '@/domains/preferences/shortcuts'

/**
 * Preferences: how the console presents itself, stored in this browser.
 *
 * They are per browser, not per account: no procedure carries them yet, so they are
 * written to `localStorage` (never throwing) and applied to the document as they
 * change. A screen that reads a preference uses the same module, so the settings here
 * and the rendering agree.
 */

const DENSITY_LABEL: Record<(typeof DENSITIES)[number], string> = {
    comfortable: 'Comfortable',
    compact: 'Compact',
}

const TIME_MODE_LABEL: Record<(typeof TIME_MODES)[number], string> = {
    relative: 'Relative (“3 minutes ago”)',
    absolute: 'Absolute (date and time)',
}

const TIME_ZONE_LABEL: Record<(typeof TIME_ZONES)[number], string> = {
    local: 'This browser',
    utc: 'UTC',
}

const MOTION_LABEL: Record<(typeof MOTIONS)[number], string> = {
    system: 'Follow the system',
    reduce: 'Reduce motion',
}

export default function PreferencesPage() {
    const prefs = usePreferences()
    const { preferences, booted, saved } = prefs
    const change = (patch: Partial<Preferences>) => {
        prefs.update(patch)
    }

    const preview = previewFormats(preferences, new Date())

    return (
        <PageFrame>
            <PageHeader
                title="Preferences"
                description="How this console looks and reads, in this browser."
                meta={
                    saved ? null : (
                        <StatusBadge
                            tone="fault"
                            word="Not saved — this browser refuses storage"
                        />
                    )
                }
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={isDefaultPreferences(preferences)}
                        onClick={() => {
                            prefs.reset()
                        }}
                    >
                        Reset to defaults
                    </Button>
                }
            />

            <div className="space-y-6">
                {saved ? null : (
                    <InlineAlert
                        tone="warn"
                        title="Storage is blocked in this browser"
                    >
                        The choices apply to this tab but are forgotten when it
                        closes. Allow site data for this host to keep them.
                    </InlineAlert>
                )}

                <Section
                    title="Presentation"
                    description="Layout and motion. Nothing here changes what an action does."
                >
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Density</span>
                            <Select
                                value={preferences.density}
                                onValueChange={(value) => {
                                    change({
                                        density:
                                            value as Preferences['density'],
                                    })
                                }}
                                options={DENSITIES.map((entry) => ({
                                    value: entry,
                                    label: DENSITY_LABEL[entry],
                                }))}
                            />
                            <span className="text-muted-foreground block text-xs">
                                Compact fits more rows on a screen; comfortable
                                adds air.
                            </span>
                        </label>

                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Motion</span>
                            <Select
                                value={preferences.motion}
                                onValueChange={(value) => {
                                    change({
                                        motion: value as Preferences['motion'],
                                    })
                                }}
                                options={MOTIONS.map((entry) => ({
                                    value: entry,
                                    label: MOTION_LABEL[entry],
                                }))}
                            />
                            <span className="text-muted-foreground block text-xs">
                                Reduce removes transitions and non-essential
                                animation.
                            </span>
                        </label>
                    </div>
                </Section>

                <Section
                    title="Time and numbers"
                    description="How timestamps, numbers and percentages are written."
                >
                    <div className="grid gap-3 sm:grid-cols-3">
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Timestamps</span>
                            <Select
                                value={preferences.timeMode}
                                onValueChange={(value) => {
                                    change({
                                        timeMode:
                                            value as Preferences['timeMode'],
                                    })
                                }}
                                options={TIME_MODES.map((entry) => ({
                                    value: entry,
                                    label: TIME_MODE_LABEL[entry],
                                }))}
                            />
                        </label>
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Time zone</span>
                            <Select
                                value={preferences.timeZone}
                                onValueChange={(value) => {
                                    change({
                                        timeZone:
                                            value as Preferences['timeZone'],
                                    })
                                }}
                                options={TIME_ZONES.map((entry) => ({
                                    value: entry,
                                    label: TIME_ZONE_LABEL[entry],
                                }))}
                            />
                        </label>
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Language</span>
                            <Select
                                value={preferences.locale}
                                onValueChange={(value) => {
                                    change({
                                        locale: value as Preferences['locale'],
                                    })
                                }}
                                options={LOCALES.map((entry) => ({
                                    value: entry,
                                    label: LOCALE_LABEL[entry],
                                }))}
                            />
                        </label>
                    </div>

                    <Panel title="Preview" className="mt-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Number',
                                    value: preview.number,
                                    mono: true,
                                },
                                {
                                    label: 'Percentage',
                                    value: preview.percent,
                                    mono: true,
                                },
                                {
                                    label: 'Timestamp',
                                    value: preview.date,
                                    mono: true,
                                },
                            ]}
                        />
                    </Panel>
                </Section>

                <Section
                    title="Where the console opens"
                    description="The section you land on after signing in."
                >
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1 text-sm">
                            <span className="font-medium">Landing page</span>
                            <Select
                                value={preferences.landing}
                                onValueChange={(value) => {
                                    change({
                                        landing:
                                            value as Preferences['landing'],
                                    })
                                }}
                                options={LANDING_PAGES.map((entry) => ({
                                    value: entry,
                                    label: LANDING_LABEL[entry],
                                }))}
                            />
                        </label>
                    </div>
                </Section>

                <Section
                    title="Keyboard shortcuts"
                    description="The same list the shortcuts dialog shows (press ? anywhere)."
                >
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
                </Section>

                <p className="text-muted-foreground text-xs">
                    {booted
                        ? 'Stored in this browser only — a different browser, or clearing site data, starts from the defaults.'
                        : 'Reading this browser’s saved preferences…'}
                </p>
            </div>
        </PageFrame>
    )
}
