# Bunny video edge gateway

Bunny Edge Script that sits in front of Bunny Stream. The app never receives a
`b-cdn.net` URL: playback and download sessions return a gateway URL plus a
per-session token that the app sends in the `X-Coursaty-Playback-Session`
header on every request (master and variant playlists, segments, init, keys).

For each request the gateway:

1. Returns 403 when the header is missing, or when a token is passed in the
   query string (a copied link is useless on its own).
2. Asks the backend `POST /internal/video-edge/authorize` (authenticated with
   `X-Edge-Auth`) whether the token's session may read this path. The backend
   checks the session type, expiry, revocation and video, and allows HLS assets
   only (`m3u8`, `ts`, `m4s`, `aac`, `key`, `vtt`); MP4 and originals are denied.
3. Fetches the signed origin URL from the backend's answer, forwarding only
   `Range`, `Accept` and `User-Agent` (never the session token).
4. Rewrites absolute URLs inside playlists to the gateway origin (relative
   references are left as they are) and sets `Cache-Control: private, no-store`.

## Lecture files (`/files/<fileId>`)

Lecture PDFs are protected the same way. The app asks the backend for a file
session (`POST /v2/lectures/files/:fileId/access-session`) and reads
`<gateway>/files/<fileId>` with the session token in the same header. For each
request the gateway asks `POST /internal/file-edge/authorize`; the backend
checks the session (file, expiry, revocation) and answers with the Storage API
address of the file (`sourceAuth: "storage"`). The script adds the storage key
it holds (`BUNNY_STORAGE_ACCESS_KEY`), forwards `Range` (resumed downloads) and
answers `Cache-Control: private, no-store`. The key never leaves the edge.

## Environment

| Variable | Value |
| --- | --- |
| `BACKEND_BASE_URL` | Public base URL of the API, e.g. `https://api.example.com/` |
| `VIDEO_EDGE_SHARED_SECRET` | Same value as the backend's `VIDEO_EDGE_SHARED_SECRET` |
| `BUNNY_STORAGE_ACCESS_KEY` | Bunny Storage zone password (FTP & API access). Needed for lecture files only; without it file requests get 403 and videos keep working |

The backend needs `VIDEO_GATEWAY_BASE_URL` set to the gateway's public origin.
Offline downloads fail with 502 when it is empty; there is no direct Bunny
fallback.

## Build and test

```bash
npm ci
npm run typecheck
npm run build
```

The behaviour tests (`src/handler.spec.ts`) run with the backend suite:
`npx jest infra/bunny-video-edge` from the repository root.

## Rollout order

1. Deploy this script and set its environment variables. It keeps serving
   existing playback sessions the same way.
2. Deploy the backend with the migrations (`prisma migrate deploy`), including
   `20261010_download_gateway_sessions`, and with `VIDEO_GATEWAY_BASE_URL` set.
3. Release the app version that sends the session header on downloads.

This is a coordinated change. From step 2, earlier app versions cannot start
new downloads (they do not send the header). The new app refuses the old
backend's direct links. Videos that are already downloaded keep playing
offline in both cases.

## Rollout of protected lecture files

1. Deploy this script with `BUNNY_STORAGE_ACCESS_KEY` set (videos are not affected).
2. Deploy the backend with migration `20261122130000_file_access_sessions`.
   `FILE_EDGE_GATEWAY_ENABLED` stays off: the access-session endpoint returns the
   stored link, so every app version keeps working.
3. Release the app versions that read files through access sessions, and require
   them (minimum app version). The admin app reads files through sessions too
   (`coursaty_a`, `FileAccessService`) and needs its new build as well. A file
   edit without a new upload no longer sends `fileUrl` (and the backend keeps
   the stored link when it is null), so teachers can edit files after step 4.
4. Turn `FILE_EDGE_GATEWAY_ENABLED=true` on the backend: lesson details stop
   sending file links and sessions return the gateway.
5. Close the public door: on the public storage pull zone, add an Edge Rule
   that blocks requests whose path ends in `.pdf` (lecture PDFs live there next
   to images, so the rule is by file type, not folder). From then on a copied
   CDN link to a PDF answers 403.

Earlier app versions cannot open files after step 4. PDFs already downloaded
keep opening (they are stored encrypted on the device).
