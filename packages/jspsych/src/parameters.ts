/* eslint-disable @typescript-eslint/no-unsafe-enum-assignment -- see below */
import type { ParameterType } from 'jspsych';

/**
 * The values of jsPsych's own `ParameterType` (a test compares them). Not imported, so that
 * mmstudykit.js also works without jsPsych, and whichever script tag comes first.
 */
export const BOOL = 0 as ParameterType.BOOL;
export const STRING = 1 as ParameterType.STRING;
export const FLOAT = 3 as ParameterType.FLOAT;
export const FUNCTION = 4 as ParameterType.FUNCTION;
export const HTML = 8 as ParameterType.HTML_STRING;
export const OBJECT = 12 as ParameterType.OBJECT;
