# Demo study

A complete example study: consent, camera check, a short text, three questions, and a look at what was recorded. It's built with [`@mmstudykit/react`](../../docs/react.md) and exported as plain files, so any web server can host it.

```sh
pnpm install && pnpm build:packages
pnpm --filter @mmstudykit/demo dev      # http://localhost:3000
pnpm --filter @mmstudykit/demo build    # → apps/demo/out
```

By default nothing is sent anywhere. To upload sessions to [the receiver](../receiver/README.md), set its address when you build:

```sh
NEXT_PUBLIC_UPLOAD_URL=https://data.example.org pnpm --filter @mmstudykit/demo build
```

Start with [`components/reading-study.tsx`](components/reading-study.tsx) (the study) and [`components/reading-task.tsx`](components/reading-task.tsx) (the task and its markers).

Every exported page has a strict Content-Security-Policy ([`scripts/csp.mjs`](scripts/csp.mjs)). The browser then refuses to contact anything except this site and your upload server.
