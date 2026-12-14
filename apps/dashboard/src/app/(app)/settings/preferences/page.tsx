'use client'

import {
    DataTable,
    Kbd,
    PageFrame,
    PageHeader,
    Panel,
} from '@deployer/ui/dashboard'

import { shortcutGroups } from '@/domains/preferences/shortcuts'
import { LocaleSwitcher } from '@/i18n/components/locale-switcher'
import { useT } from '@/i18n/core/provider'

/**
 * Preferences: the honest version.
 *
 * The former density, motion, time/number format and landing-page controls had no
 * consumer, so they are gone rather than pretending. What remains is the one real
 * account preference (language) plus reference material: the keyboard shortcuts and
 * a pointer to the header theme toggle. The theme and shortcuts are local to the
 * browser; only the language is stored on the account.
 */
export default function PreferencesPage() {
    const t = useT()
    return (
        <PageFrame>
            <PageHeader
                title={t('preferences.title')}
                description={t('preferences.description')}
            />

            <Panel
                title={t('preferences.languageTitle')}
                description={t('preferences.languageDescription')}
                padded
            >
                <div className="space-y-3">
                    <LocaleSwitcher />
                    <p className="text-muted-foreground text-sm">
                        {t('preferences.languageHint')}
                    </p>
                </div>
            </Panel>

            <Panel
                title={t('preferences.appearanceTitle')}
                description={t('preferences.appearanceDescription')}
                padded
            >
                <p className="text-muted-foreground">
                    {t('preferences.appearanceBody')}
                </p>
            </Panel>

            <p className="text-muted-foreground text-sm">
                {t('preferences.shortcutsNote')}
            </p>

            <DataTable
                caption={t('preferences.tableCaption')}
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
                        header: t('preferences.columnKeys'),
                        primary: true,
                        width: '8rem',
                        cell: (entry) => (
                            <span className="flex flex-wrap items-center gap-1">
                                {entry.keys.map((key) => (
                                    <Kbd key={key}>{key}</Kbd>
                                ))}
                                {entry.sequence === true ? (
                                    <span className="text-muted-foreground text-xs">
                                        {t('preferences.then')}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'label',
                        header: t('preferences.columnDoes'),
                        cell: (entry) => entry.label,
                    },
                    {
                        id: 'group',
                        header: t('preferences.columnWhere'),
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
                {t('preferences.footer')}
            </p>
        </PageFrame>
    )
}
