'use client';
/** Small building blocks shared by the screens. */
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { useStudyContext } from './context.js';
import { Icon } from './icons.js';

export interface ScreenProps {
  title: string;
  children?: ReactNode;
  /** Buttons. The most likely choice comes first. */
  actions?: ReactNode;
  busy?: boolean;
  /** A symbol above the title, for screens with one short message. */
  icon?: 'done' | 'problem' | 'back' | 'window' | 'face';
  /** Offer help: whom to contact, and the session's code. */
  help?: boolean;
}

/** One full step of the study. Moves keyboard and screen reader focus to its title. */
export function Screen({ title, children, actions, busy, icon, help }: ScreenProps): ReactNode {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className="mmsk mmsk-screen" aria-busy={busy ?? false}>
      {busy && <span className="mmsk-spinner" />}
      {icon && (
        <span className="mmsk-symbol" data-icon={icon}>
          <Icon name={icon} />
        </span>
      )}
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
      {actions && <div className="mmsk-actions">{actions}</div>}
      {help && <Contact />}
    </section>
  );
}

function Contact(): ReactNode {
  const { contact, strings, study } = useStudyContext();
  if (!contact) return null;
  return <p className="mmsk-contact">{strings.contact(contact, study.session.id.slice(0, 8))}</p>;
}

export interface ButtonProps {
  onClick?: () => void;
  kind?: 'primary' | 'plain' | 'danger';
  submit?: boolean;
  disabled?: boolean;
  children: ReactNode;
}

export function Button({ kind, submit, children, ...rest }: ButtonProps): ReactNode {
  return (
    <button
      type={submit ? 'submit' : 'button'}
      className={`mmsk-button mmsk-button-${kind ?? 'plain'}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A modal dialog. The browser keeps focus inside and makes the page behind it inert. */
export function Dialog(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
}): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="mmsk mmsk-dialog"
      onCancel={props.onClose}
      aria-label={props.title}
    >
      <h2>{props.title}</h2>
      {props.children}
      <div className="mmsk-actions">{props.actions}</div>
    </dialog>
  );
}
