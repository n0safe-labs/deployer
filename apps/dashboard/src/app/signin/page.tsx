import { Logo } from '@deployer/ui/dashboard'

import { authFailureFromRedirect } from '@/domains/identity-security/auth-errors'
import { getRequestLocale } from '@/i18n/server'
import { createTranslator } from '@/i18n/translate'

import { safeDestination } from './_components/destination'
import { SignInForm } from './_components/signin-form'

/**
 * The sign-in screen, rendered on the server.
 *
 * `next` is read here and passed down, so the form is in the prerendered HTML and
 * works before hydration. A fallback-less `<Suspense>` around `useSearchParams`
 * used to keep it out of that HTML and defeat the no-JS POST fallback.
 */
export default async function SignInPage({
    searchParams,
}: {
    searchParams: Promise<{
        next?: string | string[]
        error?: string | string[]
    }>
}) {
    const params = await searchParams
    const next = safeDestination(params.next)
    const initialFailure = authFailureFromRedirect(params.error)
    const t = createTranslator(await getRequestLocale())

    return (
        <div className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="bg-sidebar text-sidebar-foreground hidden flex-col justify-between p-10 md:flex">
                <Logo tone="on-ink" className="h-8" />
                <p className="font-display text-sidebar-primary max-w-[14ch] text-5xl leading-[1.05] font-semibold">
                    {t('signin.slogan')}
                </p>
            </div>
            <div className="grid place-items-center px-6 py-12">
                <div className="w-full max-w-sm space-y-8">
                    <div className="space-y-1">
                        <h1 className="font-display text-[28px] leading-8 font-bold">
                            {t('signin.heading')}
                        </h1>
                        <p className="text-muted-foreground">
                            {t('signin.subheading')}
                        </p>
                    </div>
                    <SignInForm next={next} initialFailure={initialFailure} />
                </div>
            </div>
        </div>
    )
}
