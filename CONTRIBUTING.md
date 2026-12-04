# Contributing

Bug reports, questions and pull requests are welcome. For anything bigger than a fix, open an issue first, so we agree on the direction before you spend time on it.

## Set up

You need Node 24 (see `.nvmrc`), pnpm 12 (`corepack enable pnpm`) and, for the Python package, Python 3.11 or later.

```sh
pnpm install
pnpm --filter @mmstudykit/core exec playwright install chromium firefox webkit   # once
pnpm check          # format, lint, types, build, tests in three browsers
```

The face tests download MediaPipe’s model once, into `.cache/`. For the Python package:

```sh
cd python/mmstudykit
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]" && mypy && pytest
```

If you changed what gets recorded or how it’s saved, also run `pnpm roundtrip`. TypeScript writes real recordings and Python reads them.

## What matters here

- **Privacy comes first.** Nothing may leave the browser that the researcher didn’t configure. No image, key content or device ID may be stored. The privacy tests check this, and changes that weaken them aren’t accepted.
- **Features, not inferences.** The core packages don’t infer emotions, engagement or cognitive states.
- **New dependencies need a reason.** Participants’ browsers download every dependency of the browser packages. Permissive licences only: CI checks this.
- **Changes to the file format** go into [`spec/`](spec/README.md), with fixtures that both test suites read.

## Describe your change

If your change affects people who use the packages, run `pnpm changeset`. It asks which packages changed and for a sentence for the changelog. All packages share one version number.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part, you agree to it.
