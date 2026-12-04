import '@fontsource-variable/atkinson-hyperlegible-next';
import '@mmstudykit/react/styles.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import './globals.css';

export const metadata: Metadata = {
  title: 'multimodal-study-kit',
  description: 'Record how people read, point, type and look in any web study, on one clock.',
};

export default function Layout({ children }: { children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
