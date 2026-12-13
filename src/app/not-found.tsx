import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-5xl font-bold text-primary">404</p>
      <p className="text-muted-foreground">This page does not exist.</p>
      <Link href="/learn/home" className="rounded-2xl bg-primary px-5 py-3 font-semibold text-white">
        Home
      </Link>
    </main>
  );
}
