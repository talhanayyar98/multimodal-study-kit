# Timing and performance

How precise are the times, and how much does recording slow down your page? These numbers come from real browsers on one computer. Yours will differ, so measure on the computers your participants use:

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/benchmarks bench   # about 5 minutes
```

## Results

<!-- results -->

_2026-12-05, Apple M1, 8 GB memory, macOS 26.6.2 (arm64). Browsers without a window (headless), from Playwright._

|                                         | Chromium 159      | Firefox 159       | WebKit 27         |
| --------------------------------------- | ----------------- | ----------------- | ----------------- |
| Smallest step of the clock              | 0.100 ms          | 1.000 ms          | 1.000 ms          |
| … on a cross-origin isolated page       | 0.005 ms          | 0.020 ms          | 0.020 ms          |
| `mark()` takes                          | 0.8 µs (95%: 2.0) | 0.8 µs (95%: 2.7) | 0.7 µs (95%: 1.2) |
| An event’s recorded time is off by      | 0.4 ms at most    | 0.0 ms at most    | 1.0 ms at most    |
| Busy page: handlers run late by         | 83 ms (95%: 84)   | 81 ms (95%: 82)   | 85 ms (95%: 86)   |
| Busy page: recorded time is off by      | 0.0 ms at most    | 0.0 ms at most    | 0.0 ms at most    |
| Camera sees a change after its marker   | 16 ms (95%: 53)   | 33 ms (95%: 67)   | 23 ms (95%: 59)   |
| Time between pictures, at 15 per second | 66 ms (95%: 67)   | 67 ms (95%: 100)  | 72 ms (95%: 73)   |
| Time per picture, without a face        | 10 ms (95%: 11)   | 13 ms (95%: 15)   | 12 ms (95%: 14)   |
| Main-thread time, all sensors on        | 0.9 %             | 0.1 %             | 1.6 %             |
| Long frames in 5 seconds                | 0                 | –                 | –                 |

<!-- /results -->

How to read them:

- **Smallest step of the clock.** Browsers round their clock to protect against attacks. Pages that are [cross-origin isolated][isolated] get a finer one, so serve your study with those two headers if you need it.
- **An event’s recorded time** is the time the browser gave the event, not when the page got around to handling it. That’s why a busy page doesn’t make reaction times longer. The busy page here does nothing but work for 100 ms at a time.
- **Camera sees a change after its marker.** The camera films something that changes in the same frame as a marker. The delay is from that marker to the first row in `face.frames` that shows the change. It includes waiting for the next picture, which takes up to 33 ms at 30 pictures per second.
- **Main-thread time** is the share of the page’s time that recording takes, with the face, pointer, keyboard and page sensors on. Finding the face runs in a worker, so it’s not part of it.
- **Long frames** delay the page by more than 50 ms. Only Chromium reports them.

There’s no face in these pictures. With a face, MediaPipe also runs its landmark and blendshape models, so each picture takes longer.

## What a browser can’t measure

These delays happen outside the browser, so they’re not in the numbers above:

- from your code to light on the screen
- from a key press to the browser
- from light in front of the camera to the picture

They depend on the screen, keyboard and camera. [Bridges et al. (2020)][bridges] measured them for common experiment software. If they matter for your study, measure them in your lab:

- **The screen:** tape a photodiode to a corner that changes colour together with `markOnNextFrame()`, and record its signal and the markers’ times on the same device.
- **Screen and camera together:** point the study’s camera at the screen while it changes from black to white together with `markOnNextFrame()`. In `face.frames`, find the first row where `brightness` changes. Its distance to the marker is the delay of both. Repeat it about 100 times.
- **Keys:** use a device that presses them at known times, such as a response-time tester.

You can correct for the middle of the delay in your analysis. You can’t correct for its spread, so report it.

[isolated]: https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated
[bridges]: https://doi.org/10.7717/peerj.9414
