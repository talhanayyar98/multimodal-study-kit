'use client';
import { httpSink, isValidId, timeServer } from '@mmstudykit/core';
import type { GroupInfo, SessionConfig } from '@mmstudykit/core';
import { face } from '@mmstudykit/face';
import { Study } from '@mmstudykit/react';
import type { Probe } from '@mmstudykit/react';
import { keyboard } from '@mmstudykit/sensors/keyboard';
import { page } from '@mmstudykit/sensors/page';
import { pointer } from '@mmstudykit/sensors/pointer';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { BASE_PATH } from '../lib/site';
import { languageFromAddress, LanguageProvider } from './language';
import type { Language } from './language';
import { Recap, recapSink } from './recap';
import { ReadingTask } from './reading-task';

/** Set it when building to upload sessions, e.g. to apps/receiver. Without it, nothing is sent. */
const uploadUrl = process.env.NEXT_PUBLIC_UPLOAD_URL;

/**
 * `?group=pair-1&role=driver`: take part as a member of a group. Each member opens the study on
 * their own device. With an upload server, its clock lines the members up.
 */
function groupFromAddress(): GroupInfo | null {
  const params = new URLSearchParams(location.search);
  const id = params.get('group');
  const role = params.get('role');
  if (!id || !isValidId(id)) return null;
  return role && isValidId(role) ? { id, role } : { id };
}

function config(participantId: string): SessionConfig {
  const group = groupFromAddress();
  return {
    studyId: 'reading-demo',
    participantId,
    ...(group && { group }),
    ...(group && uploadUrl && { referenceClock: timeServer({ url: uploadUrl }) }),
    sensors: [
      page(),
      pointer(),
      keyboard(),
      face({ fps: 15, assets: `${BASE_PATH}/mmstudykit-face/` }),
    ],
    sinks: [recapSink, ...(uploadUrl ? [httpSink({ url: uploadUrl })] : [])],
  };
}

/** Asked once the text is read. Learning-related feelings, each on a scale of 1 to 5. */
function feelings(language: Language): Probe {
  const fi = language === 'fi';
  const scale = fi ? { low: 'Ei lainkaan', high: 'Hyvin' } : { low: 'Not at all', high: 'Very' };
  return {
    id: 'feelings',
    title: fi ? 'Miltä lukeminen tuntui?' : 'How did reading that feel?',
    text: fi ? 'Oikeita tai vääriä vastauksia ei ole.' : 'There are no right or wrong answers.',
    items: [
      { id: 'interested', label: fi ? 'Kiinnostunut' : 'Interested', ...scale },
      { id: 'confused', label: fi ? 'Hämmentynyt' : 'Confused', ...scale },
      { id: 'bored', label: fi ? 'Pitkästynyt' : 'Bored', ...scale },
    ],
  };
}

const TEXT = {
  en: {
    title: 'Reading study',
    statement: 'I have read this page, and I take part voluntarily.',
    task: 'You’ll read a short text, say how reading it felt, and answer three questions about it. It takes about two minutes. You can pause or leave at any time.',
    uploaded: 'When you finish, your answers are sent to the server of whoever runs this example.',
    local: 'This is an example. Your data stays in this browser, and you’ll see it at the end.',
  },
  fi: {
    title: 'Lukututkimus',
    statement: 'Olen lukenut tämän sivun, ja osallistun vapaaehtoisesti.',
    task: 'Luet lyhyen tekstin, kerrot, miltä lukeminen tuntui, ja vastaat kolmeen sitä koskevaan kysymykseen. Siihen menee noin kaksi minuuttia. Voit pitää tauon tai lopettaa milloin tahansa.',
    uploaded: 'Kun lopetat, vastauksesi lähetetään tämän esimerkin ylläpitäjän palvelimelle.',
    local: 'Tämä on esimerkki. Tietosi pysyvät tässä selaimessa, ja näet ne lopuksi.',
  },
};

export function ReadingStudy(): ReactNode {
  const [language, setLanguage] = useState<Language | null>(null);
  useEffect(() => {
    const found = languageFromAddress();
    document.documentElement.lang = found;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLanguage(found);
  }, []);
  // The session is created in the participant's language, so wait until it's known.
  if (!language) return <main />;
  const text = TEXT[language];
  return (
    <main>
      <LanguageProvider value={language}>
        <Study
          title={text.title}
          language={language}
          config={config}
          consent={{
            textVersion: `demo-2-${language}`,
            information: (
              <>
                <p>{text.task}</p>
                <p>{uploadUrl ? text.uploaded : text.local}</p>
              </>
            ),
            statements: [text.statement],
          }}
          probes={[feelings(language)]}
          finished={<Recap />}
        >
          <ReadingTask />
        </Study>
      </LanguageProvider>
    </main>
  );
}
