'use client';
import type { SensorDisclosure } from '@mmstudykit/core';
import { useId, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { useStudyContext } from './context.js';
import { SensorIcon } from './icons.js';
import { readableText, saveTextFile } from './text.js';
import { Button, Screen } from './ui.js';

export interface ConsentOptions {
  /** Version label of your consent text, e.g. the ethics approval reference. Goes in the manifest. */
  textVersion: string;
  /** Your ethics-approved information: purpose, duration, risks, data protection, contact. */
  information: ReactNode;
  /** Things to confirm one by one, e.g. "I am 18 or older". Nothing is ticked in advance. */
  statements?: readonly string[];
  /** Sensors without which taking part makes no sense. Everything else is the participant's choice. */
  required?: readonly string[];
  /** Translate or reword what a sensor records (see `session.describe()`). */
  describeSensor?: (disclosure: SensorDisclosure) => SensorDisclosure;
}

/**
 * The consent form. The text on this page is hashed into the manifest exactly as shown, and
 * "Save a copy" gives the participant that same text.
 */
export function ConsentForm({ title, ...options }: ConsentOptions & { title: string }): ReactNode {
  const { study, strings, language } = useStudyContext();
  const { session } = study;
  const [granted, setGranted] = useState<ReadonlySet<string>>(new Set());
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState(false);
  const page = useRef<HTMLDivElement>(null);

  const required = new Set(options.required);
  const statements = options.statements ?? [];
  const disclosure = session.describe(language ?? undefined);
  const sensors = disclosure.sensors.map((s) => options.describeSensor?.(s) ?? s);
  const ids = sensors.map((s) => s.sensorId);

  const toggle = (keys: readonly string[], on: boolean) => {
    setGranted((before) => {
      const next = new Set(before);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };
  const text = () => (page.current ? readableText(page.current) : '');

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    const complete =
      [...required].every((id) => granted.has(id)) && statements.every((s) => confirmed.has(s));
    if (!complete) {
      const form = event.currentTarget;
      // After this render, the first box with an error is marked invalid.
      requestAnimationFrame(() => {
        form.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
      });
      return;
    }
    setFailed(false);
    const allowed = ids.filter((id) => granted.has(id));
    study
      .consent({
        textVersion: options.textVersion,
        text: text(),
        granted: allowed,
        grantedOptions: sensors
          .filter((s) => granted.has(s.sensorId))
          .flatMap((s) => s.options.map((o) => o.key).filter((key) => granted.has(key))),
      })
      .catch((error: unknown) => {
        console.error('[mmstudykit] could not record consent', error);
        setFailed(true);
      });
  };

  return (
    <Screen title={title} help>
      <form noValidate onSubmit={submit}>
        <div ref={page}>
          <div className="mmsk-prose">
            {options.information}
            {disclosure.group && <p>{disclosure.group}</p>}
          </div>
          {sensors.length > 0 && (
            <fieldset className="mmsk-group">
              <legend>{strings.recordsTitle}</legend>
              <p>{strings.recordsIntro}</p>
              {sensors.length > 1 && (
                <div className="mmsk-all" data-mmsk-controls>
                  <Check
                    label={strings.allowAll}
                    checked={ids.every((id) => granted.has(id))}
                    onChange={(on) => {
                      toggle(ids, on);
                    }}
                  />
                </div>
              )}
              {sensors.map((s) => (
                <SensorChoice
                  key={s.sensorId}
                  sensor={s}
                  granted={granted}
                  required={required.has(s.sensorId)}
                  invalid={submitted && required.has(s.sensorId) && !granted.has(s.sensorId)}
                  onChange={toggle}
                />
              ))}
            </fieldset>
          )}
          {statements.length > 0 && (
            <fieldset className="mmsk-group">
              <legend>{strings.statementsTitle}</legend>
              {statements.map((s) => (
                <Check
                  key={s}
                  label={s}
                  checked={confirmed.has(s)}
                  error={submitted && !confirmed.has(s) ? strings.missingStatement : null}
                  onChange={(on) => {
                    setConfirmed((before) => {
                      const next = new Set(before);
                      if (on) next.add(s);
                      else next.delete(s);
                      return next;
                    });
                  }}
                />
              ))}
            </fieldset>
          )}
        </div>
        {failed && (
          <p className="mmsk-error" role="alert">
            {strings.consentFailed}
          </p>
        )}
        <div className="mmsk-actions">
          <Button submit kind="primary">
            {strings.agree}
          </Button>
          <Button onClick={study.decline}>{strings.decline}</Button>
        </div>
        <button
          type="button"
          className="mmsk-link"
          onClick={() => {
            saveTextFile(text(), `consent-${session.studyId}.txt`);
          }}
        >
          {strings.saveCopy}
        </button>
      </form>
    </Screen>
  );
}

function SensorChoice(props: {
  sensor: SensorDisclosure;
  granted: ReadonlySet<string>;
  required: boolean;
  invalid: boolean;
  onChange: (keys: readonly string[], on: boolean) => void;
}): ReactNode {
  const { strings } = useStudyContext();
  const { sensor, granted, onChange } = props;
  const allowed = granted.has(sensor.sensorId);
  return (
    <div className="mmsk-choice">
      <SensorIcon sensorId={sensor.sensorId} />
      <Check
        label={sensor.title}
        note={props.required ? strings.needed : null}
        checked={allowed}
        error={props.invalid ? strings.missingSensor(sensor.title) : null}
        onChange={(on) => {
          onChange([sensor.sensorId], on);
        }}
      />
      <div className="mmsk-choice-text">
        <p>{sensor.summary}</p>
        <details>
          <summary>{strings.details}</summary>
          <List title={strings.weRecord} items={sensor.records} />
          <List title={strings.neverRecorded} items={sensor.neverRecords} />
        </details>
        {sensor.options.map((o) => (
          <div key={o.key}>
            <Check
              label={o.title}
              checked={allowed && granted.has(o.key)}
              disabled={!allowed}
              onChange={(on) => {
                onChange([o.key], on);
              }}
            />
            <p className="mmsk-option-text">{o.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function List({ title, items }: { title: string; items: readonly string[] }): ReactNode {
  if (!items.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}

function Check(props: {
  label: string;
  note?: string | null;
  checked: boolean;
  disabled?: boolean;
  error?: string | null;
  onChange: (checked: boolean) => void;
}): ReactNode {
  const errorId = useId();
  const error = props.error ?? null;
  return (
    <div>
      <label className="mmsk-check">
        <input
          type="checkbox"
          checked={props.checked}
          disabled={props.disabled ?? false}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => {
            props.onChange(event.target.checked);
          }}
        />
        <span>
          {props.label}
          {props.note && <small>{props.note}</small>}
        </span>
      </label>
      {error !== null && (
        <p className="mmsk-error" id={errorId} data-mmsk-controls>
          {error}
        </p>
      )}
    </div>
  );
}
