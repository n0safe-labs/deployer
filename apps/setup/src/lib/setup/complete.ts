/**
 * localStorage contract between the wizard and the dashboard's post-setup hint queue.
 *
 * The key is written here and consumed by the dashboard, which clears it, so the hints appear
 * exactly once per install. A typo in either copy would disable the hint queue with no error, so
 * the value is named once on this side.
 */
export const SETUP_COMPLETE_KEY = 'post-setup-complete'

/** Flag that the install finished. localStorage throws in private mode; the install does not care. */
export function markSetupComplete(): void {
    try {
        window.localStorage.setItem(SETUP_COMPLETE_KEY, '1')
    } catch (error) {
        console.warn('Could not persist the setup-complete flag', error)
    }
}

/** This tab started the run: it survives a reload, so a refresh mid-install still knows. */
const STARTED_KEY = 'deployer.setup.startedHere'

export function readStartedHere(): boolean {
    try {
        return sessionStorage.getItem(STARTED_KEY) === '1'
    } catch {
        return false
    }
}

export function writeStartedHere(value: boolean): void {
    try {
        if (value) sessionStorage.setItem(STARTED_KEY, '1')
        else sessionStorage.removeItem(STARTED_KEY)
    } catch {
        // Private mode: the page still works, it just forgets on reload.
    }
}
