# Privacy and ethics

**This toolkit is for research with informed consent.** You are responsible for the legal and ethical basis of your study: ethics approval, data protection law such as the GDPR, participant information and consent.

## What gets recorded, and what never is

| Sensor     | Records (defaults)                                                                                                                                   | Never recorded                                                                              | Opt-in                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `face`     | Head pose, 52 blendshape scores, eye openness and iris position, per-frame face-present flag and brightness, 1 Hz quality (fps, inference time)      | Video frames or images, in any form                                                         | Landmarks (subset or full mesh)            |
| `keyboard` | Key down/up times and a coarse category (letter, digit, punctuation, space, Enter, Tab, Backspace, Delete, navigation, modifier, composition, other) | Which key was pressed or what was typed; anything in password, one-time-code or card fields | Key identity (must appear in consent text) |
| `pointer`  | Position (incl. coalesced samples), buttons, pointer type, enter/leave and geometry of elements you tag as areas of interest                         | Text or content of the elements under the pointer                                           |                                            |
| `page`     | Visibility, focus/blur, viewport size and zoom, scroll (window and tagged containers), fullscreen, page lifecycle                                    | URLs, titles or page content                                                                |                                            |
| _probes_   | The answers participants give to your [self-report questions](react.md#self-reports-during-the-task), how long they took, and whether they skipped   | Anything participants didn't choose to answer                                               |                                            |
| _session_  | Consent record (text version + hash, per-sensor decisions), pauses, clock anchors, coarse browser/OS/device class                                    | Device or camera labels and IDs, fingerprinting signals, IP address, timezone, language     |                                            |

## How it protects participants

- **Features, not inferences.** The packages output behavioral features, not emotion, engagement or affect labels. That will not change. To know how people felt, ask them: [probes](react.md#self-reports-during-the-task) record their own answers on the same clock as their behavior, and they can always skip.
- **Nothing more than needed.** No raw video, no key content, pseudonymous IDs that you provide, coarse device info only.
- **Participants stay in control.** They choose each sensor, and can pause or leave at any time. Leaving deletes the data on their device, tells upload sinks to delete theirs, and keeps only a manifest stub marked `withdrawn`.
- **No third parties.** The face sensor uses Google’s MediaPipe, which runs on the participant’s device. MediaPipe Tasks 1.0 and later also sends usage metrics to Google by default. The toolkit hosts MediaPipe’s files itself and [blocks that traffic](face.md#privacy).
- **Checked, not promised.** End-to-end tests take part in a whole study with a camera. They check that no request goes anywhere you didn’t configure, and that no image data is stored or sent.

## The data is personal data

Exported data is linked to a participant ID. It’s pseudonymous, not anonymous, so it stays personal data under the GDPR. Facial geometry (especially full landmark meshes) and keystroke timing can identify people. That’s why landmarks are opt-in and key identity is off by default. Describe both in your participant information if you turn them on.

## EU AI Act

Under Art. 5(1)(f) of the EU AI Act (Regulation (EU) 2024/1689), AI systems that infer the emotions of people **in workplaces and educational institutions are prohibited**, except for medical or safety reasons. This has applied since 2 February 2025. Elsewhere, emotion recognition is high-risk (Annex III) and carries transparency duties (Art. 50(3)).

The Act excludes systems developed and used _solely_ for scientific research (Art. 2(6)). That does not cover deploying a system in real classrooms or workplaces. If you build an affect or engagement classifier on these features, these rules may apply to you. The Act was amended in 2026, so check the current consolidated text. _This is not legal advice._

## Report a problem

If the toolkit records, stores or sends something it shouldn’t, please [tell us privately](../SECURITY.md).
