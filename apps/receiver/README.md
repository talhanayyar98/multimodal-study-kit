# Receiver

A small server for the data of your study. It receives sessions from `httpSink`, stores them as folders that `load_session()` reads, and deletes them when a participant leaves the study.

## Run it

From the repository root:

```sh
pnpm install && pnpm build
cd apps/receiver
DATA_DIR=./data TOKEN=choose-one ORIGINS=https://your-study.example pnpm start
```

| Variable   | What it does                                                                  | Default     |
| ---------- | ----------------------------------------------------------------------------- | ----------- |
| `DATA_DIR` | where sessions are stored                                                     | `./data`    |
| `ORIGINS`  | addresses of your study pages, separated by commas                            | same origin |
| `TOKEN`    | the token that uploads must send                                              | none        |
| `PORT`     | port to listen on                                                             | `8787`      |
| `HOST`     | address to listen on. `127.0.0.1` accepts connections from this computer only | `127.0.0.1` |

Put a web server with HTTPS in front of it, such as Caddy or nginx. Browsers don't let a secure study page upload to an address without HTTPS.

Then point your study at it:

```ts
httpSink({
  url: 'https://data.example.org',
  headers: { authorization: 'Bearer choose-one' },
});
```

Participants can see the token in the page. It keeps strangers out, but it isn't a secret. See the [security notes](../../spec/upload-protocol.md#security-notes-for-implementers).

It is also the clock for [groups](../../docs/groups.md): `timeServer({ url })` with the same address.

## Use it in your own Express app

```ts
import { createReceiver } from '@mmstudykit/receiver';

app.use('/study-data', createReceiver({ dataDir: './data' }));
```

## What's in the data folder

| Path              | What it is                                                           |
| ----------------- | -------------------------------------------------------------------- |
| `session_<id>/`   | a finished session, ready for `load_session()`                       |
| `.incoming/<id>/` | a session that's still arriving                                      |
| `.withdrawn/<id>` | an empty file, so that late uploads of a deleted session are refused |

## Sessions that were never finished

If a participant closes the tab for good, what they sent stays in `.incoming`. This saves those sessions as normal folders with the status `incomplete`:

```sh
DATA_DIR=./data pnpm recover        # nothing received for 2 hours
DATA_DIR=./data pnpm recover 30     # … for 30 minutes
```

Backups of this folder aren't covered when a participant leaves. Plan for that in your data management plan.
