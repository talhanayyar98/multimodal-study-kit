import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { Viewer } from '../../components/viewer';

export const metadata: Metadata = { title: 'Look at a recording' };

export default function Page(): ReactNode {
  return (
    <main className="viewer">
      <Viewer />
    </main>
  );
}
