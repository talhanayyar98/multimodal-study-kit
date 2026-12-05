'use client';
import { useState } from 'react';
import type { ReactNode } from 'react';

/** Text in quotes, comments, and the names of components. */
const PARTS = /('[^'\n]*'|"[^"\n]*"|#.*|<\/?[A-Z]\w*)/;

const kind = (part: string) =>
  part.startsWith('#') ? 'note' : part.startsWith('<') ? 'name' : 'text';

/** Code to copy. */
export function Code({ children }: { children: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code">
      <pre tabIndex={0} aria-label="Example code">
        <code>
          {children.split(PARTS).map((part, i) =>
            i % 2 ? (
              <span key={i} className={kind(part)}>
                {part}
              </span>
            ) : (
              part
            ),
          )}
        </code>
      </pre>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(children).then(() => {
            setCopied(true);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
