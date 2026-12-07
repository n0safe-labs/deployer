/**
 * localStorage contract between the wizard and the dashboard's post-setup hint
 * queue.
 *
 * The key is written here and consumed by the dashboard, which clears it, so the
 * hints appear exactly once per install.
 */
export const SETUP_COMPLETE_KEY = 'post-setup-complete'

export function markSetupComplete(): void {
    try {
        window.localStorage.setItem(SETUP_COMPLETE_KEY, '1')
    } catch (error: unknown) {
        console.warn('Could not persist the setup-complete flag', error)
    }
}
