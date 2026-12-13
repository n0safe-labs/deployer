'use client'

import { Box, Folder, Moon, Sun, SunMoon } from 'lucide-react'
import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'

import { CommandPalette, type CommandGroup } from '@deployer/ui/dashboard'

import { useTreeSearch } from '@/domains/tree/components/search/use-tree-search'
import { useT } from '@/i18n/core/provider'
import { ADMIN, DEEP_LINKS, INBOX, WORK } from '@/lib/nav/nav'
import { startNavigation } from '@/lib/nav/navigation-progress'
import { GroupsPath } from '@/routes'

const TREE_ENTRY_LIMIT = 200

/**
 * The app's command palette: the design system's shell, filled with this app's entries.
 *
 * To add entries (a section agent wants "New group" here, or recent services), append a group
 * or an item below; items are `{ id, label, hint?, icon?, keywords?, onSelect }`.
 */
export function CommandMenu({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const router = useRouter()
    const pathname = usePathname()
    const t = useT()
    const { setTheme } = useTheme()

    /**
     * The palette can pick the page it is already on; that push changes no pathname, so there is
     * nothing to wait for and no bar to start.
     */
    const go = (href: Route) => {
        if (href !== pathname) startNavigation()
        router.push(href)
    }
    // The tree is already loaded for the shell; the palette addresses things by path.
    // The palette shell filters by what is typed but does not hand the query back, so every group
    // and service is passed (bounded by TREE_ENTRY_LIMIT) and cmdk narrows them; the ~8 per kind
    // cap needs the kit to expose the query (`searchTree` is ready for it).
    const matches = useTreeSearch('', TREE_ENTRY_LIMIT)
    const groupMatches = matches.filter((match) => match.kind === 'group')
    const serviceMatches = matches.filter((match) => match.kind === 'service')

    const groups: CommandGroup[] = [
        {
            heading: t('command.goTo'),
            items: [...WORK, ...ADMIN, INBOX].map((item) => {
                const Icon = item.icon
                return {
                    id: `go-${item.href}`,
                    label: t(item.labelKey),
                    icon: <Icon aria-hidden />,
                    ...(item.descriptionKey === undefined
                        ? {}
                        : { hint: t(item.descriptionKey) }),
                    ...(item.key === undefined
                        ? {}
                        : { shortcut: ['g', item.key] }),
                    onSelect: () => {
                        go(item.href)
                    },
                }
            }),
        },
        {
            heading: t('command.pages'),
            items: DEEP_LINKS.map((link) => {
                const Icon = link.icon
                const group = t(link.groupKey)
                return {
                    id: `page-${link.href}`,
                    label: t(link.labelKey),
                    hint: group,
                    icon: <Icon aria-hidden />,
                    keywords: [...(link.keywords ?? []), group],
                    onSelect: () => {
                        go(link.href)
                    },
                }
            }),
        },

        ...(groupMatches.length > 0
            ? [
                  {
                      heading: t('command.groups'),
                      items: groupMatches.map((match) => ({
                          id: `group-${match.id}`,
                          label: match.name,
                          hint: match.path,
                          icon: <Folder aria-hidden />,
                          keywords: ['group', 'tree', match.path],
                          onSelect: () => {
                              go(
                                  GroupsPath({
                                      path: match.path
                                          .split('/')
                                          .filter(Boolean),
                                  })
                              )
                          },
                      })),
                  },
              ]
            : []),
        ...(serviceMatches.length > 0
            ? [
                  {
                      heading: t('command.services'),
                      items: serviceMatches.map((match) => ({
                          id: `service-${match.id}`,
                          label: match.name,
                          hint: match.path,
                          icon: <Box aria-hidden />,
                          keywords: ['service', 'tree', match.path],
                          onSelect: () => {
                              go(
                                  GroupsPath({
                                      path: match.path
                                          .split('/')
                                          .filter(Boolean),
                                  })
                              )
                          },
                      })),
                  },
              ]
            : []),
        {
            heading: t('command.appearance'),
            items: [
                {
                    id: 'theme-light',
                    label: t('command.lightTheme'),
                    icon: <Sun aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('light')
                    },
                },
                {
                    id: 'theme-dark',
                    label: t('command.darkTheme'),
                    icon: <Moon aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('dark')
                    },
                },
                {
                    id: 'theme-system',
                    label: t('command.systemTheme'),
                    icon: <SunMoon aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('system')
                    },
                },
            ],
        },
    ]

    return (
        <CommandPalette
            open={open}
            onOpenChange={onOpenChange}
            groups={groups}
        />
    )
}
