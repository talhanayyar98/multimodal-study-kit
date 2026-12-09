# Upload protocol

How `httpSink` (in `@mmstudykit/core`) sends sessions to your server. Any server can implement it: three requests, JSON bodies, no state on the client. [`apps/receiver`](../apps/receiver) is a working reference.

The idea: a stream file is a **header** plus numbered **parts**. The browser sends parts whenever it can. At the end it tells the server which parts make up each file, and the server answers with the ones it doesn't have. Lost requests, reloads and retries all resolve themselves that way.

All paths are relative to the `url` given to `httpSink` (and to `timeServer`). `{id}` is the session ID (a random UUID).

## `POST /sessions/{id}/parts`

Rows recorded since the last upload.

```json
{ "parts": [{ "stream": "pointer.move", "seq": 3, "text": "1012.400,312.0,208.5\n" }] }
```

- `(stream, seq)` identifies a part, and its text never changes. Receiving one twice is normal: store it once.
- `text` is exactly the part's slice of the final file. It never includes the CSV header.
- Parts can arrive in any order, and before the first manifest.
- Answer `2xx`.

## `PUT /sessions/{id}/manifest`

```json
{
  "final": true,
  "manifest": { "format": "mmstudykit.session", "…": "…" },
  "files": [
    {
      "path": "streams/pointer.move.csv",
      "stream": "pointer.move",
      "header": "t,x,y\n",
      "parts": [0, 1, 2, 3]
    }
  ]
}
```

**`final: false`** is a checkpoint, sent about every 30 s while recording. Keep the latest one. It's what lets you interpret a session whose participant closed the tab. Checkpoints have no `parts` lists, and their stream statistics are placeholders (`count: 0`).

**`final: true`** completes the session:

- If any listed part hasn't arrived, answer `409` with the missing ones, and change nothing. The client sends them and repeats the request:
  ```json
  { "missing": [{ "stream": "pointer.move", "seq": 2 }] }
  ```
- Otherwise write each file as `header` followed by the listed parts in the listed order, save `manifest.json` next to them, and answer `2xx`. The result is a [session bundle](README.md).
- Delete parts that aren't listed. Streams whose rows arrived out of time order are sent again at the end, sorted, as new parts.
- Repeating the request for a completed session must succeed and change nothing.

## `DELETE /sessions/{id}`

The participant withdrew. Delete **everything** you hold for this session, finished or not, and answer `2xx`, also if you've never heard of it.

Remember the ID and refuse later uploads for it with `410`. A request that was already on its way can arrive after the deletion.

Backups and copies are outside this protocol. Cover them in your data management plan.

## `GET /time` (optional)

The server's clock, for studies where several people take part together, each on their own device. Every member's session compares its clock with this one while recording, which puts the whole group on one timeline afterwards. Only needed if the study uses `timeServer({ url })`.

```json
{ "t": 1765300000123.456 }
```

- `t` is milliseconds, ideally from a monotonic clock in Unix time, such as `performance.timeOrigin + performance.now()` in Node. It must never jump while a study runs. A restart that loses a few milliseconds is fine.
- Answer quickly and with `Cache-Control: no-store`. The answer's travel time limits the accuracy.
- Every member of a group must ask the same server.

## Errors

| Status                               | What the client does                                             |
| ------------------------------------ | ---------------------------------------------------------------- |
| `409` on a final manifest            | sends the missing parts, then repeats the request                |
| any error on `GET /time`             | skips this round of comparisons, and tries again in the next one |
| `408`, `425`, `429`, `5xx`, no reply | retries with growing delays                                      |
| anything else                        | gives up and reports it; the data stays in the browser for later |

## Security notes for implementers

- Session IDs are unguessable and act as the key to a session. Don't list them publicly or log them where others can read them.
- A token in a web page is visible to every participant. It keeps strangers out but doesn't prove who's sending. For stronger protection, issue short-lived tokens from your own backend and return them from `headers: () => …`.
- Treat `stream`, `path` and IDs as untrusted: check them against the patterns in `manifest.schema.json` before using them in file names.
- Limit body and session sizes.
- A session rarely needs more than about 1 MB per minute, even with all face features.
