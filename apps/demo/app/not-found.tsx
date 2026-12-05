import Link from 'next/link';
import type { ReactNode } from 'react';

import { Brand } from '../components/brand';

export default function NotFound(): ReactNode {
  return (
    <div className="lost field">
      <header className="top">
        <Brand />
      </header>
      <main>
        <h1>This page doesn’t exist</h1>
        <p>
          <Link className="call" href="/">
            Go to the start page
          </Link>
        </p>
      </main>
    </div>
  );
}
