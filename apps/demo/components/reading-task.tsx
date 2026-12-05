'use client';
import { useProbes, useStudySession } from '@mmstudykit/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useLanguage } from './language';
import { Vents } from './vents';

interface Question {
  id: string;
  text: string;
  answers: readonly string[] | null;
}

const TEXT = {
  en: {
    step: (n: number, of: number) => `Step ${n} of ${of}`,
    title: 'Life without sunlight',
    passage: [
      'In 1977, researchers lowered a camera to the sea floor near the Galápagos Islands. They were looking for warm springs, which theory said should exist where the sea floor pulls apart. They found them, two and a half kilometres down. They also found something nobody had predicted: the springs were crowded with clams, mussels and worms.',
      'No sunlight reaches that depth, so no plants can grow there. Almost all the life known until then depended on plants in some way. What were these animals living on?',
      'The answer was in the water. Deep under the sea floor, hot rock heats seawater and fills it with chemicals such as hydrogen sulfide, which smells of rotten eggs. Bacteria at the springs use these chemicals to make food. Some animals eat the bacteria. Giant tube worms go further: they have no mouth and no gut, and the bacteria live inside them.',
    ],
    read: 'I’ve finished reading',
    questions: [
      {
        id: 'energy',
        text: 'Where do the animals around the vents get their energy from?',
        answers: [
          'From sunlight that reaches the sea floor',
          'From bacteria that use chemicals in the water',
          'From plants that sink down from the surface',
        ],
      },
      {
        id: 'discovery',
        text: 'What were the researchers in 1977 looking for?',
        answers: ['Warm springs on the sea floor', 'New species of worms', 'A sunken ship'],
      },
      { id: 'surprise', text: 'What surprised you most in the text?', answers: null },
    ] as Question[],
    typing: 'Only the rhythm of your typing is recorded, not your words.',
    missing: 'Choose an answer to continue.',
    next: 'Next',
    finish: 'Finish',
  },
  fi: {
    step: (n: number, of: number) => `Vaihe ${n}/${of}`,
    title: 'Elämää ilman auringonvaloa',
    passage: [
      'Vuonna 1977 tutkijat laskivat kameran merenpohjaan Galápagossaarten lähellä. He etsivät lämpimiä lähteitä, joita teorian mukaan piti olla siellä, missä merenpohja repeää. He löysivät ne kahden ja puolen kilometrin syvyydestä. He löysivät myös jotain, mitä kukaan ei ollut osannut odottaa: lähteiden ympärillä kuhisi simpukoita, sinisimpukoita ja matoja.',
      'Niin syvälle ei yllä auringonvaloa, joten siellä ei voi kasvaa kasveja. Lähes kaikki siihen asti tunnettu elämä oli tavalla tai toisella riippuvaista kasveista. Mistä nämä eläimet sitten elivät?',
      'Vastaus löytyi vedestä. Syvällä merenpohjan alla kuuma kivi lämmittää merivettä ja täyttää sen kemikaaleilla, kuten rikkivedyllä, joka haisee mädille kananmunille. Lähteiden bakteerit valmistavat näistä kemikaaleista ravintoa. Jotkin eläimet syövät bakteereja. Jättiputkimadot menevät vielä pidemmälle: niillä ei ole suuta eikä suolistoa, vaan bakteerit elävät niiden sisällä.',
    ],
    read: 'Olen lukenut tekstin',
    questions: [
      {
        id: 'energy',
        text: 'Mistä lähteiden ympärillä elävät eläimet saavat energiansa?',
        answers: [
          'Merenpohjaan asti yltävästä auringonvalosta',
          'Bakteereista, jotka käyttävät veden kemikaaleja',
          'Kasveista, jotka vajoavat pinnalta pohjaan',
        ],
      },
      {
        id: 'discovery',
        text: 'Mitä tutkijat etsivät vuonna 1977?',
        answers: ['Lämpimiä lähteitä merenpohjasta', 'Uusia matolajeja', 'Uponnutta laivaa'],
      },
      { id: 'surprise', text: 'Mikä tekstissä yllätti sinut eniten?', answers: null },
    ] as Question[],
    typing: 'Vain kirjoittamisesi rytmi tallennetaan, ei sanojasi.',
    missing: 'Valitse vastaus, niin voit jatkaa.',
    next: 'Seuraava',
    finish: 'Valmis',
  },
};

/**
 * Text, a few words on how reading it felt, then questions. Each step marks the frame it appears
 * in, so it can be joined to the data.
 */
export function ReadingTask(): ReactNode {
  const text = TEXT[useLanguage()];
  const { finish } = useStudySession();
  const [step, setStep] = useState(0);
  const questions = text.questions;
  const next = () => {
    if (step === questions.length) finish();
    else setStep(step + 1);
  };
  const question = questions[step - 1];
  return (
    <div className="task">
      <div className="progress">
        <p>{text.step(step + 1, questions.length + 1)}</p>
        {[null, ...questions].map((_, i) => (
          <i key={i} className={i <= step ? 'reached' : ''} />
        ))}
      </div>
      {question ? (
        <QuestionStep key={question.id} question={question} onNext={next} />
      ) : (
        <Passage onNext={next} />
      )}
    </div>
  );
}

/** Marks when a step appeared and moves focus to its heading. */
function useStep(marker: string, data?: Record<string, unknown>) {
  const { markOnNextFrame } = useStudySession();
  const heading = useRef<HTMLHeadingElement>(null);
  const marked = useRef(false);
  useEffect(() => {
    if (marked.current) return; // React's strict mode runs effects twice in development.
    marked.current = true;
    heading.current?.focus();
    void markOnNextFrame(marker, data);
  });
  return heading;
}

function Passage({ onNext }: { onNext: () => void }): ReactNode {
  const text = TEXT[useLanguage()];
  const heading = useStep('passage_shown');
  const { mark } = useStudySession();
  const { ask } = useProbes();
  const [asking, setAsking] = useState(false);
  return (
    <article data-mmsk-aoi="passage">
      <Vents />
      <h1 ref={heading} tabIndex={-1}>
        {text.title}
      </h1>
      {text.passage.map((paragraph) => (
        <p key={paragraph.slice(0, 20)}>{paragraph}</p>
      ))}
      <button
        type="button"
        className="call"
        disabled={asking}
        onClick={() => {
          mark('passage_done');
          setAsking(true);
          // How it felt, while it's fresh. The answers are a `probe` marker in the data.
          void ask('feelings', { reason: 'passage_done' }).finally(onNext);
        }}
      >
        {text.read}
      </button>
    </article>
  );
}

function QuestionStep(props: { question: Question; onNext: () => void }): ReactNode {
  const { question, onNext } = props;
  const text = TEXT[useLanguage()];
  const heading = useStep('question_shown', { question: question.id });
  const { mark } = useStudySession();
  const [choice, setChoice] = useState<number | null>(null);
  const [missing, setMissing] = useState(false);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (question.answers && choice === null) {
          setMissing(true);
          event.currentTarget.querySelector('input')?.focus();
          return;
        }
        // What people write stays out of the data: only that they answered.
        mark('answered', { question: question.id, choice });
        onNext();
      }}
    >
      <h1 ref={heading} tabIndex={-1} id="question">
        {question.text}
      </h1>
      {question.answers ? (
        <div role="radiogroup" aria-labelledby="question" data-mmsk-aoi="answers">
          {question.answers.map((answer, i) => (
            <label key={answer} className="answer" data-mmsk-aoi={`answer_${i + 1}`}>
              <input
                type="radio"
                name="answer"
                checked={choice === i}
                onChange={() => {
                  mark('choice', { question: question.id, choice: i });
                  setChoice(i);
                  setMissing(false);
                }}
              />
              {answer}
            </label>
          ))}
        </div>
      ) : (
        <>
          <textarea aria-labelledby="question" rows={4} data-mmsk-aoi="text" />
          <p className="quiet">{text.typing}</p>
        </>
      )}
      <p role="alert" className="missing">
        {missing && text.missing}
      </p>
      <button type="submit" className="call">
        {question.answers ? text.next : text.finish}
      </button>
    </form>
  );
}
