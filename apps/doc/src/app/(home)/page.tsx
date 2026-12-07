import Link from 'next/link'

export default function HomePage() {
    return (
        <div className="mx-auto flex max-w-2xl flex-1 flex-col justify-center gap-4 px-6 py-16">
            <h1 className="text-4xl font-semibold tracking-tight">Deployer</h1>
            <p className="text-fd-muted-foreground text-lg">
                One platform to run everything a company runs, with every
                connection between the parts in one graph.
            </p>
            <p>
                <Link href="/docs" className="font-medium underline">
                    Read the documentation
                </Link>
            </p>
        </div>
    )
}
