/** True for Finnish language tags: `fi`, `fi-FI`. Sensors describe themselves in English otherwise. */
export function isFinnish(language: string | undefined): boolean {
  return /^fi(-|$)/i.test(language ?? '');
}
