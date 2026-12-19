# Native notification contract (1.0.1 / 2)

The configured origin receives `window.ClothespinNotifications`; native operations reject
all non-main-frame calls (including same-origin iframes).
Send JSON strings with `postMessage`; receive JSON strings in `onmessage(event).data`.
Requests: `{id:string, action:'status'|'enable'|'bind'|'disable', userId?:number, deviceId?:string}`.
Responses: `{id,success,error?,permission,enabled,installationId,token?,userId?,deviceId?}`.
`enabled` means local opt-in, not a completed account binding. Installation ID is a local UUID, not the Firebase installation ID.

1. On explicit user consent call `enable`. Android 13+ permission precedes FCM auto-init and token retrieval.
2. With the returned installationId/token, use the EXISTING authenticated WebView REST client:
   `PUT /api/v1/auth/notifications/device {installation_id,token}`.
3. Only after REST success send `bind` with returned `user_id`/`device_id` as `userId`/`deviceId`.
   **Reuse the id of the token-providing enable/status request for bind.** This is a single-use
   registration ticket; do not issue a newer status/enable until that bind completes.
   Use a fresh unique id for each registration cycle. A stale bind returns `stale_registration`.
4. On logout/account switch call `disable` BEFORE changing the WebView session, even if server
   deregistration fails. Await its reply. Server preferences/revocation remain separate REST work.
5. On resume/login call `status`; if enabled and token is present, register it for the current
   authenticated account and bind again. Token refresh clears the local binding; never silently
   reuse an old account binding. Never register a token for a different account without disable.

Disable immediately removes binding/token, cancels notifications and disables auto-init. Token
deletion and later token retrieval are serialized process-wide. Deletion failure is persisted;
the next enable retries cleanup and cannot retrieve a token until cleanup succeeds. No network
polling or native data client exists. A failed enable may be retried explicitly.
Document navigation discards registration tickets and replies to obsolete documents.

Data-only FCM keys: `kind` (dry/weather/test), `event_id` (UUID), `user_id` (canonical decimal),
`device_id` (UUID), `path`. Exact allowed paths: `/`, `/clothes`, `/weather`; queries/fragments,
encoded paths, other routes and absolute URLs are rejected. Sender MUST NOT include `notification`
payloads: Firebase can auto-display those outside this service when backgrounded.
Receiver checks permission/channel, opt-in, both bindings and a persisted 256-event dedup cache
(bounded arbitrary eviction, not a guaranteed chronological window).
Identical account/device re-binding preserves unread notifications; identity changes still clear them.
`/clothes` is a web compatibility redirect to the overview.
Notifications contain generic Traditional Chinese text only. Immutable click intents are checked
again against the current binding and route before loading the existing WebView.

Server revocation cannot recall messages already accepted by FCM. Until local disable/binding
change occurs, an already accepted message matching the old local binding may still display.
No delivery guarantee is made for force-stop, OS throttling, offline devices, or cache eviction.
No real sends or cloud changes are needed for unit/build validation; device permission, WebView
origin/iframe isolation, rotation and background delivery still need authorized on-device QA.

## Build verification

Validated locally with the supplied cached JDK/SDK:

```sh
JAVA_HOME=/home/hamichi/.cache/together-android/jdk \
ANDROID_HOME=/home/hamichi/.cache/together-android/sdk \
./gradlew :app:assembleQa :app:testQaUnitTest :app:lintQa :app:assembleRelease
```

All four tasks pass. JUnit reports 23 executions, zero failures/errors/skips. QA lint reports
zero errors and 24 warnings (including intentional synchronous preference persistence and
dependency/update recommendations). Policy tests reject malformed/mismatched payloads and unsafe routes;
eight Robolectric state tests run on API 26 and 28 using fake token tasks (no real FCM calls), covering state settlement,
queued get/delete races, cleanup failure retry, repeated-disable failure, and token refresh.
Reports: `app/build/reports/tests/testQaUnitTest/index.html` and
`app/build/reports/lint-results-qa.html`.
Release output: `app/build/outputs/apk/release/app-release-unsigned.apk`, package
`tw.hamichi.smartclothespin`, versionName `1.0.1`, versionCode `2`.
Release remains unsigned; no production signing or deployment was performed. Java LSP was
unavailable because `jdtls` is not installed; javac and Android lint completed instead.
