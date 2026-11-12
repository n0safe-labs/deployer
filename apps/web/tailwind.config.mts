import { Config } from 'tailwindcss'
import sharedConfig from '@n0safe-labs/config-tailwind'

const config: Config = {
    content: [
        './src/**/*.{js,ts,jsx,tsx,mdx}',
        '../../vendor/packages/ui/src/components/**/*.{ts,tsx}',
        '../../vendor/packages/ui/src/lib/**/*.{ts,tsx}',
        '../../packages/ui/src/components/**/*.{ts,tsx}',
    ],
    darkMode: 'class',
    presets: [sharedConfig],
}
export default config
