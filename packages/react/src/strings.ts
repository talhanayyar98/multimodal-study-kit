/**
 * Every word participants see, in one place: `english` and `finnish` are built in, and `language`
 * on `<Study>` chooses between them. Pass `strings` to `<Study>` or `<StudySessionProvider>` to
 * translate or reword any of them. (What each sensor records comes from `session.describe()`, in
 * the session's language; pass `describeSensor` to the consent gate to reword that.)
 */
export interface Strings {
  loading: string;
  continue: string;
  tryAgain: string;
  close: string;
  leave: string;

  codeTitle: string;
  codeText: string;
  codeLabel: string;
  codeInvalid: string;

  recordsTitle: string;
  recordsIntro: string;
  allowAll: string;
  needed: string;
  details: string;
  weRecord: string;
  neverRecorded: string;
  statementsTitle: string;
  agree: string;
  decline: string;
  saveCopy: string;
  missingSensor: (sensor: string) => string;
  missingStatement: string;
  consentFailed: string;

  declinedTitle: string;
  declinedText: string;
  reconsider: string;

  returningTitle: string;
  returningText: string;

  startingTitle: string;
  startingText: string;
  cameraPromptTitle: string;
  cameraPromptText: string;
  cameraPromptHidden: string;
  cameraLoadingTitle: string;
  cameraLoadingText: string;

  problemTitle: (sensor: string) => string;
  problemText: Record<CameraProblem | 'other', string>;
  /** Steps to unblock the camera, by browser. */
  unblock: Record<BrowserName, string[]>;
  unblockSystem: string[];
  continueWithout: string;

  checkTitle: string;
  checkPrivacy: string;
  checkAdvice: Record<CameraAdvice, string>;
  checkSkip: string;

  recording: string;
  paused: string;
  pause: string;
  fix: string;
  sensorStopped: (sensor: string) => string;
  pausedTitle: string;
  pausedText: (camera: boolean) => string;
  leaveTitle: string;
  leaveText: string;
  leaveConfirm: string;
  leaveCancel: string;

  savingTitle: string;
  savingText: string;
  unsavedTitle: string;
  unsavedText: string;
  saveFile: string;
  saveFileDone: string;
  finishedTitle: string;
  finishedText: string;

  deletingTitle: string;
  withdrawnTitle: string;
  withdrawnText: string;
  undeletedTitle: string;
  undeletedText: string;

  supersededTitle: string;
  supersededText: string;
  errorTitle: string;
  errorText: string;
  startAgain: string;

  probeDone: string;
  probeSkip: string;
  /** A probe with `requireAll` was sent with a question unanswered. */
  probeAnswerAll: string;
  /** A probe was sent with no answer at all. */
  probeAnswerOne: string;

  /** `code` identifies the session, so you can find it when someone writes to you. */
  contact: (contact: string, code: string | null) => string;
}

export type BrowserName = 'chromium' | 'firefox' | 'safari' | 'safariTouch';

export type CameraProblem =
  | 'permission-denied'
  | 'permission-denied-system'
  | 'not-found'
  | 'in-use'
  | 'insecure-context'
  | 'unsupported';

export type CameraAdvice =
  'waiting' | 'no-face' | 'dark' | 'bright' | 'closer' | 'back' | 'centre' | 'good';

export const english: Strings = {
  loading: 'Loading…',
  continue: 'Continue',
  tryAgain: 'Try again',
  close: 'Close',
  leave: 'Leave study',

  codeTitle: 'Enter your participant code',
  codeText: 'You’ll find it in your invitation.',
  codeLabel: 'Participant code',
  codeInvalid: 'Enter the code exactly as in your invitation, without spaces.',

  recordsTitle: 'What this study records',
  recordsIntro: 'You choose what to allow. Nothing is recorded until you agree.',
  allowAll: 'Allow everything below',
  needed: 'Needed to take part',
  details: 'Exactly what is recorded',
  weRecord: 'Recorded',
  neverRecorded: 'Never recorded',
  statementsTitle: 'Please confirm',
  agree: 'Agree and continue',
  decline: 'Don’t take part',
  saveCopy: 'Save a copy of this page',
  missingSensor: (sensor) =>
    `“${sensor}” is needed to take part. If you don’t want to allow it, choose “Don’t take part”.`,
  missingStatement: 'Tick this to take part.',
  consentFailed: 'Your choice couldn’t be saved on this device. Please try again.',

  declinedTitle: 'No problem',
  declinedText: 'You’re not taking part, and nothing was recorded. You can close this page.',
  reconsider: 'Go back',

  returningTitle: 'Welcome back',
  returningText:
    'The page was reloaded, but nothing is lost. Recording is off until you choose Continue.',

  startingTitle: 'Getting ready',
  startingText: 'This only takes a moment.',
  cameraPromptTitle: 'Choose “Allow” to turn on your camera',
  cameraPromptText: 'Your browser is asking for permission, usually at the top of the window.',
  cameraPromptHidden:
    'Don’t see the question? Look for a camera symbol in the address bar and select it.',
  cameraLoadingTitle: 'Setting up the camera',
  cameraLoadingText:
    'Your video is analysed on this device, so the software has to download first. With a slow connection this can take a minute.',

  problemTitle: (sensor) => `${sensor} isn’t working yet`,
  problemText: {
    'permission-denied': 'Your browser is blocking the camera for this page. To allow it:',
    'permission-denied-system': 'Your device doesn’t let this browser use the camera. To allow it:',
    'not-found': 'No camera was found. Connect one, or open its cover, then try again.',
    'in-use':
      'Another app is using the camera. Close video calls and other camera apps, then try again.',
    unsupported:
      'This browser can’t analyse the camera picture. Open this page in another browser, such as Chrome.',
    'insecure-context':
      'Cameras only work on secure pages. Check that the address starts with https.',
    other: 'Something went wrong while starting it. Trying again often helps.',
  },
  unblock: {
    chromium: [
      'Select the symbol to the left of the address, at the top of the window.',
      'Turn on Camera.',
      'Come back here and choose “Try again”.',
    ],
    firefox: [
      'Select the crossed-out camera next to the address, at the top of the window.',
      'Remove “Blocked” next to the camera.',
      'Choose “Try again”, then “Allow”.',
    ],
    safari: [
      'In the menu bar, open Safari, then “Settings for This Website”.',
      'Next to Camera, choose Allow.',
      'Come back here and choose “Try again”.',
    ],
    safariTouch: [
      'Tap the page menu in the address bar, then “Website Settings”.',
      'Tap Camera, then Allow.',
      'Come back here and choose “Try again”.',
    ],
  },
  unblockSystem: [
    'Open your device’s settings, then Privacy, then Camera.',
    'Allow this browser to use the camera. You may have to restart the browser.',
    'Come back here and choose “Try again”.',
  ],
  continueWithout: 'Continue without it',

  checkTitle: 'Check your camera',
  checkPrivacy: 'Only you can see this picture. It isn’t saved or sent.',
  checkAdvice: {
    waiting: 'Looking for your face…',
    'no-face': 'We can’t see your face. Sit closer, with your whole face in the picture.',
    dark: 'It’s too dark. Turn on a light or face a window.',
    bright: 'It’s too bright. Move away from the light behind you.',
    closer: 'Move a little closer.',
    back: 'Move back a little.',
    centre: 'Move to the middle of the picture.',
    good: 'You’re all set.',
  },
  checkSkip: 'Continue anyway',

  recording: 'Recording',
  paused: 'Paused',
  pause: 'Pause',
  fix: 'Fix',
  sensorStopped: (sensor) => `${sensor} stopped`,
  pausedTitle: 'Paused',
  pausedText: (camera) =>
    camera
      ? 'Nothing is being recorded, and your camera is off. Take the time you need.'
      : 'Nothing is being recorded. Take the time you need.',
  leaveTitle: 'Leave the study?',
  leaveText: 'Everything recorded so far will be deleted. This can’t be undone.',
  leaveConfirm: 'Delete my data and leave',
  leaveCancel: 'Stay in the study',

  savingTitle: 'Saving your answers',
  savingText: 'Please keep this page open.',
  unsavedTitle: 'Your answers aren’t sent yet',
  unsavedText:
    'They’re safe on this device, but sending them failed. Check your internet connection and try again.',
  saveFile: 'Save them as a file instead',
  saveFileDone: 'The file is in your downloads. Please send it to the researcher.',
  finishedTitle: 'Thank you for taking part',
  finishedText: 'Your answers are saved. You can close this page.',

  deletingTitle: 'Deleting your data',
  withdrawnTitle: 'You left the study',
  withdrawnText: 'Your data from this session was deleted. You can close this page.',
  undeletedTitle: 'Part of your data isn’t deleted yet',
  undeletedText:
    'It’s gone from this device, but the study’s server couldn’t be reached. Check your internet connection and try again.',

  supersededTitle: 'The study is open in another window',
  supersededText: 'Continue there. This window no longer records anything.',
  errorTitle: 'The study couldn’t start',
  errorText: 'Reload the page to try again.',
  startAgain: 'Start again',

  probeDone: 'Done',
  probeSkip: 'Skip',
  probeAnswerAll: 'Answer every question to continue.',
  probeAnswerOne: 'Choose at least one answer to continue.',

  contact: (contact, code) =>
    code
      ? `Questions? Contact ${contact} and mention code ${code}.`
      : `Questions? Contact ${contact}.`,
};
