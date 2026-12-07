import { Moon, Sun } from 'lucide-react'

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
    IconButton,
} from '@deployer/ui/dashboard'

import { useTheme, type Theme } from './theme-provider'

/** Light, dark or follow the system. Both icons are in the DOM; CSS picks one. */
export function ThemeToggle() {
    const { theme, setTheme } = useTheme()
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <IconButton aria-label="Theme" tooltip={false}>
                    <Sun aria-hidden className="dark:hidden" />
                    <Moon aria-hidden className="hidden dark:block" />
                </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                    value={theme}
                    onValueChange={(value) => {
                        setTheme(value as Theme)
                    }}
                >
                    <DropdownMenuRadioItem value="light">
                        Light
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="dark">
                        Dark
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="system">
                        System
                    </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
