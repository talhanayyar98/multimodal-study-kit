'use client';
import { useStudySession } from '@mmstudykit/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Vents } from './vents';

const QUESTIONS = [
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
  {
    id: 'surprise',
    text: 'What surprised you most in the text?',
    answers: null,
  },
] as const;

/** Text, then questions. Each step marks the frame it appears in, so it can be joined to the data. */
export function ReadingTask(): ReactNode {
  const { finish } = useStudySession();
  const [step, setStep] = useState(0);
  const next = () => {
    if (step === QUESTIONS.length) finish();
    else setStep(step + 1);
  };
  const question = QUESTIONS[step - 1];
  return (
    <div className="task">
      <div className="progress">
        <p>
          Step {step + 1} of {QUESTIONS.length + 1}
        </p>
        {[null, ...QUESTIONS].map((_, i) => (
          <i key={i} className={i <= step ? 'reached' : ''} />
        ))}
      </div>
      {question ? (
        <Question key={question.id} question={question} onNext={next} />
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
  const heading = useStep('passage_shown');
  const { mark } = useStudySession();
  return (
    <article data-mmsk-aoi="passage">
      <Vents />
      <h1 ref={heading} tabIndex={-1}>
        Life without sunlight
      </h1>
      <p>
        In 1977, researchers lowered a camera to the sea floor near the Galápagos Islands. They were
        looking for warm springs, which theory said should exist where the sea floor pulls apart.
        They found them, two and a half kilometres down. They also found something nobody had
        predicted: the springs were crowded with clams, mussels and worms.
      </p>
      <p>
        No sunlight reaches that depth, so no plants can grow there. Almost all the life known until
        then depended on plants in some way. What were these animals living on?
      </p>
      <p>
        The answer was in the water. Deep under the sea floor, hot rock heats seawater and fills it
        with chemicals such as hydrogen sulfide, which smells of rotten eggs. Bacteria at the
        springs use these chemicals to make food. Some animals eat the bacteria. Giant tube worms go
        further: they have no mouth and no gut, and the bacteria live inside them.
      </p>
      <button
        type="button"
        className="call"
        onClick={() => {
          mark('passage_done');
          onNext();
        }}
      >
        I’ve finished reading
      </button>
    </article>
  );
}

function Question(props: { question: (typeof QUESTIONS)[number]; onNext: () => void }): ReactNode {
  const { question, onNext } = props;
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
          <p className="quiet">Only the rhythm of your typing is recorded, not your words.</p>
        </>
      )}
      <p role="alert" className="missing">
        {missing && 'Choose an answer to continue.'}
      </p>
      <button type="submit" className="call">
        {question.answers ? 'Next' : 'Finish'}
      </button>
    </form>
  );
}
