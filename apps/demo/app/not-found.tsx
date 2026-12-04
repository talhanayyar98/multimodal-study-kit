import Link from 'next/link';
import type { ReactNode } from 'react';

export default function NotFound(): ReactNode {
  return (
    <main className="page">
      <h1>This page doesn’t exist</h1>
      <p>
        <Link href="/">Go to the start page</Link>
      </p>
    </main>
  );
}
