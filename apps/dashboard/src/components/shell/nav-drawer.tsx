'use client'

import { useT } from '@/i18n/core/provider'

import { FocusTrap } from './focus-trap'
import { Rail } from './rail'

/**
 * The phone navigation drawer: a scrim plus the same rail, with focus kept inside it.
 *
 * Below `md` the rail is hidden and the header button opens this. It is a modal for
 * keyboard and assistive technology: Escape closes it, Tab wraps inside it, and the
 * trigger gets focus back when it closes.
 */
export function NavDrawer({
    open,
    onClose,
}: {
    open: boolean
    onClose: () => void
}) {
    const t = useT()
    if (!open) return null
    return (
        <div className="fixed inset-0 z-40 md:hidden">
            <button
                type="button"
                aria-label={t('shell.closeNavigation')}
                tabIndex={-1}
                className="bg-sidebar/60 absolute inset-0"
                onClick={onClose}
            />
            <FocusTrap
                label={t('shell.navigation')}
                onEscape={onClose}
                className="absolute inset-y-0 left-0"
            >
                <Rail onNavigate={onClose} />
            </FocusTrap>
        </div>
    )
}
