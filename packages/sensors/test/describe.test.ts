import type { Sensor } from '@mmstudykit/core';
import { describe, expect, it } from 'vitest';

import { keyboard } from '../src/keyboard.js';
import { page } from '../src/page.js';
import { pointer } from '../src/pointer.js';

const configurations: [string, Sensor][] = [
  ['pointer', pointer()],
  ['pointer without areas of interest', pointer({ aoi: false })],
  ['page', page()],
  ['page without scrolling', page({ scroll: false })],
  ['keyboard', keyboard()],
  ['keyboard with key identity', keyboard({ keyIdentity: true })],
  ['keyboard in part of the page', keyboard({ scope: '#task' })],
];

describe('what the sensors tell participants', () => {
  it.each(configurations)('%s: says the same in Finnish as in English', (_, sensor) => {
    const english = sensor.describe();
    for (const language of ['fi', 'fi-FI']) {
      const finnish = sensor.describe(language);
      // Every sentence that depends on the configuration is there in both languages.
      expect(finnish.records).toHaveLength(english.records.length);
      expect(finnish.neverRecords).toHaveLength(english.neverRecords.length);
      expect(finnish.rateHz).toBe(english.rateHz);
      expect(finnish.options?.map((o) => o.id) ?? []).toEqual(
        (sensor.options ?? []).map((o) => o.id),
      );
      // And none of it is left in English.
      const inEnglish = new Set([
        english.title,
        english.summary,
        ...english.records,
        ...english.neverRecords,
      ]);
      for (const text of [
        finnish.title,
        finnish.summary,
        ...finnish.records,
        ...finnish.neverRecords,
      ])
        expect(inEnglish.has(text)).toBe(false);
    }
  });

  it('stays in English for languages it doesn’t know', () => {
    expect(keyboard().describe('sv').title).toBe('Keyboard timing');
    expect(keyboard().describe('fil').title).toBe('Keyboard timing');
  });
});
