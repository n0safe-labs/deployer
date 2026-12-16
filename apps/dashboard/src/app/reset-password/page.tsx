import { Logo } from '@deployer/ui/dashboard'

import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'

import { ResetPasswordForm } from './_components/reset-password-form'

export default async function ResetPasswordPage({
    searchParams,
}: {
    searchParams: Promise<{ token?: string | string[] }>
}) {
    const params = await searchParams
    const raw = Array.isArray(params.token) ? params.token[0] : params.token
    const token =
        typeof raw === 'string' && raw.trim().length >= 16 ? raw.trim() : null

    return (
        <div className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="bg-sidebar text-sidebar-foreground hidden flex-col justify-between p-10 md:flex">
                <Logo tone="on-ink" className="h-8" />
                <p className="font-display text-sidebar-primary max-w-[14ch] text-5xl leading-[1.05] font-semibold">
                    {RECOVERY_COPY.publicSlogan}
                </p>
            </div>
            <div className="grid place-items-center px-6 py-12">
                <div className="w-full max-w-sm space-y-8">
                    <div className="space-y-1">
                        <h1 className="font-display text-3xl leading-8 font-bold">
                            {RECOVERY_COPY.resetHeading}
                        </h1>
                        <p className="text-muted-foreground">
                            {RECOVERY_COPY.resetSubheading}
                        </p>
                    </div>
                    <ResetPasswordForm token={token} />
                </div>
            </div>
        </div>
    )
}
