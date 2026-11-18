'use client'

import { LogOut } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { signOut } from '@/lib/auth'

import { revalidateAllAction } from './revalidateAll.action'

const SignOutButton = () => {
    return (
        <form
            action={async () => {
                await signOut({})
                void revalidateAllAction()
            }}
        >
            <Button
                type="submit"
                variant="outline"
                className="flex items-center space-x-2"
            >
                <LogOut aria-hidden className="size-4" />
                <span>Sign Out</span>
            </Button>
        </form>
    )
}

export default SignOutButton
