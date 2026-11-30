import { Logo } from '@deployer/ui/dashboard'

/**
 * What the browser shows before the app can decide anything: while the session is checked, and
 * while the visitor is sent to sign in. The wordmark and one light travelling along a rule are
 * the whole picture; the sentence only says what is happening, for people and for screen readers.
 *
 * The sweep is `deployer-sweep` in `globals.css` so it lives with the global motion rules: the
 * `prefers-reduced-motion` rule there stills it as a visible bar instead of parking it off-track.
 */
export function BootScreen({ label }: { label: string }) {
    return (
        <div className="bg-background grid min-h-dvh place-items-center px-6">
            <div
                role="status"
                aria-live="polite"
                className="flex w-56 max-w-full flex-col items-center gap-6"
            >
                <Logo className="h-7" title={null} />
                <div
                    aria-hidden
                    className="bg-border relative h-[2px] w-full overflow-hidden rounded-full"
                >
                    <div className="deployer-sweep absolute inset-y-0 left-0 w-14">
                        <div className="from-live/0 via-live/40 to-live h-full w-full rounded-full bg-gradient-to-r" />
                    </div>
                </div>
                <p className="text-muted-foreground text-sm">{label}</p>
            </div>
        </div>
    )
}
