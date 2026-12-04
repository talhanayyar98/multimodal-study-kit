import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { ReadingStudy } from '../../components/reading-study';

export const metadata: Metadata = { title: 'Reading study' };

export default function Page(): ReactNode {
  return <ReadingStudy />;
}
