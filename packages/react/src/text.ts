const BLOCKS = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE BR DD DETAILS DIV DL DT FIELDSET FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LABEL LEGEND LI MAIN OL P PRE SECTION SMALL SUMMARY TABLE TR UL'.split(
    ' ',
  ),
);

/**
 * The text of an element as a reader would see it, one line per block, including collapsed
 * details. Doesn't depend on styling or window size, so the same consent page always gives the
 * same text (and the same hash in the manifest). Skips `data-mmsk-controls`: buttons and errors.
 */
export function readableText(root: Element): string {
  let text = '';
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += (node.textContent ?? '').replace(/\s+/g, ' ');
      return;
    }
    if (!(node instanceof Element) || node.hasAttribute('data-mmsk-controls')) return;
    const block = BLOCKS.has(node.tagName);
    if (block) text += '\n';
    node.childNodes.forEach(visit);
    if (block) text += '\n';
  };
  visit(root);
  const lines = text.split('\n').map((l) => l.replace(/ +/g, ' ').trim());
  return `${lines.filter(Boolean).join('\n')}\n`;
}

export function saveTextFile(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
