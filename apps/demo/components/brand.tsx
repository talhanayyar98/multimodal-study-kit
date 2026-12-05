import Link from 'next/link';
import type { ReactNode } from 'react';

/** Four signals on one clock. Also in app/icon.svg. */
export function Brand(): ReactNode {
  return (
    <Link href="/" className="brand">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 6h15M10 12.7h18M4 19.3h9M19 19.3h6M8 26h14" />
      </svg>
      multimodal-study-kit
    </Link>
  );
}
