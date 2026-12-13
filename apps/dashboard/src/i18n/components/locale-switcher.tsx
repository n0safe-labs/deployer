'use client'

import { usePathname } from 'next/navigation'
import { useId } from 'react'

import { Button } from '@deployer/ui/dashboard'

import { SUPPORTED_LOCALES, type Locale } from '../core/locales'
import { useLocale, useT } from '../core/provider'

/**
 * The language chooser.
 *
 * ── WHY A REAL FORM ─────────────────────────────────────────────────────────
 * A locale swap must re-render the SERVER tree: `<html lang>`, the shell copy and
 * every server-rendered string are decided before the client receives HTML. So this
 * is a plain form POST to `/api/locale`; the route persists the choice through the
 * BFF, sets the cookie and redirects back. The select auto-submits for convenience,
 * and the visible button is what makes the control work with JavaScript disabled.
 *
 * `returnTo` is the current pathname, so the redirect lands on the same screen. The
 * route validates it as a same-origin path before using it.
 */
export function LocaleSwitcher({ compact = false }: { compact?: boolean }) {
    const t = useT()
    const locale = useLocale()
    const pathname = usePathname()
    const id = useId()

    return (
        <form
            action="/api/locale"
            method="post"
            className={
                compact
                    ? 'flex items-center gap-1'
                    : 'flex flex-wrap items-center gap-2'
            }
        >
            <input type="hidden" name="returnTo" value={pathname} />
            <label
                htmlFor={id}
                className={
                    compact ? 'sr-only' : 'text-foreground text-sm font-medium'
                }
            >
                {t('locale.label')}
            </label>
            <select
                id={id}
                name="locale"
                defaultValue={locale}
                onChange={(event) => {
                    event.currentTarget.form?.requestSubmit()
                }}
                className="border-input bg-card text-foreground focus-visible:border-ring h-8 rounded-lg border px-2 text-sm"
            >
                {SUPPORTED_LOCALES.map((option: Locale) => (
                    <option key={option} value={option}>
                        {t(`locale.${option}`)}
                    </option>
                ))}
            </select>
            <Button type="submit" variant="secondary" size="sm">
                {t('locale.submit')}
            </Button>
        </form>
    )
}
