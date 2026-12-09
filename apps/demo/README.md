# Demo study and researcher view

A complete example study: consent, camera check, a short text, a few words on how reading it felt, three questions, and a look at what was recorded. Add `?lang=fi` to the address for the Finnish version. It's built with [`@mmstudykit/react`](../../docs/react.md) and exported as plain files, so any web server can host it.

[Try it online](https://talhanayyar98.github.io/multimodal-study-kit/demo/). Nothing is sent anywhere. On the last page, download your data and analyse it in the [notebook](../../notebooks/analyse-a-recording.ipynb), in Colab.

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/demo dev      # http://localhost:3000
pnpm --filter @mmstudykit/demo build    # → apps/demo/out
```

By default nothing is sent anywhere. To upload sessions to [the receiver](../receiver/README.md), set its address when you build:

```sh
NEXT_PUBLIC_UPLOAD_URL=https://data.example.org pnpm --filter @mmstudykit/demo build
```

To host it below the root of an address, as [the docs workflow](../../.github/workflows/docs.yml) does on GitHub Pages, set the path when you build:

```sh
NEXT_PUBLIC_BASE_PATH=/multimodal-study-kit/demo pnpm --filter @mmstudykit/demo build
```

Add `?group=pair-1` (and `&role=…`) to take part as a member of a group, each member in their own browser. With an upload server, its clock lines the members up. [Try it](../../docs/groups.md#look-at-it).

Start with [`components/reading-study.tsx`](components/reading-study.tsx) (the study) and [`components/reading-task.tsx`](components/reading-task.tsx) (the task and its markers).

## Researcher view

`/view/` opens recordings: a zip, its folder, or a folder with every participant. Members of a group are shown together, on one timeline. It also opens the [example recordings](../../examples/data/README.md): `/view/?example=reading` is one person, and `/view/?example=pair-1` is a group of two. It lists what to check before you use the data, such as pauses, time in other tabs, or no face in front of the camera. Below, every stream is on one timeline, with the data as a table. Nothing is uploaded.

The code is in [`components/viewer.tsx`](components/viewer.tsx), and [`lib/check.ts`](lib/check.ts) decides what is worth checking.

## Security

Every exported page has a strict Content-Security-Policy ([`scripts/csp.mjs`](scripts/csp.mjs)). The browser then refuses to contact anything except this site and your upload server.
