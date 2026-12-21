# AI Voice Generation Backend

An AI-powered Arabic narration API designed to automate voice generation,
improve Arabic pronunciation, and minimize unnecessary speech generation costs.

The application combines **Google Gemini**, **ElevenLabs**, and **FFmpeg** to
transform Arabic scripts into expressive, professionally narrated recordings.

Its primary use case is religious narration, where preserving the original
Hadeeth and its Tashkeel is essential.

The most important feature is **selective sentence regeneration**. When a word
is mispronounced, the application corrects its pronunciation and regenerates
only the affected sentences, preserving the remaining audio and reducing
ElevenLabs credit consumption.

## Core Features

- Google authentication with isolated user accounts.
- User-owned Gemini and ElevenLabs API credentials.
- Encrypted storage of provider credentials.
- Automatic Arabic script preparation and contextual delivery tags.
- Hadeeth and Tashkeel preservation safeguards.
- Automatic exclusion of references and vocabulary definitions.
- Automatic Tashkeel generation for explanatory commentary.
- Context-aware pronunciation corrections supporting الوقف والوصل.
- Personal ElevenLabs pronunciation dictionaries.
- Selective sentence regeneration.
- Individual sentence playback and complete recording playback.
- Audio stitching and MP3 merging.
- Real-time generation progress.
- Recoverable workflows that preserve completed audio.
- Recording history through ElevenLabs.
- Arabic user-facing error messages.

## Technology Stack

| Technology               | Responsibility                                          |
| ------------------------ | ------------------------------------------------------- |
| Node.js                  | Runtime                                                 |
| TypeScript               | Type safety                                             |
| Express.js               | REST API                                                |
| MongoDB                  | Persistent storage                                      |
| Google Identity Services | Authentication                                          |
| Google Gemini            | Script preparation and pronunciation correction         |
| ElevenLabs               | Speech synthesis, voices and pronunciation dictionaries |
| FFmpeg                   | Audio processing and merging                            |
| Zod                      | Request and response validation                         |
| Winston                  | Application logging                                     |
| Vitest                   | Unit, integration and end-to-end testing                |

---

## Application Workflow

### Use Case — Generate and Correct an Arabic Narration

A user wants to generate an Arabic religious narration using their preferred
ElevenLabs voice. After listening to the recording, they discover a
mispronounced word and want to correct it without regenerating the complete
recording.

### 1. Authentication

The user signs in using their Google account.

**Success**

- The backend verifies the Google identity.
- A user account is created or retrieved.
- An authenticated HTTP-only session cookie is issued.

**Failure**

- Invalid or expired Google credentials are rejected.
- Excessive login attempts are rate-limited.
- Expired authentication sessions require signing in again.

### 2. Account Configuration

The user provides their Gemini and ElevenLabs API keys, selects a voice and
optionally selects a pronunciation dictionary.

**Success**

- Provider credentials are verified and encrypted.
- Available voices and dictionaries are retrieved.
- Personal narration preferences are saved.

**Failure**

- Invalid credentials are rejected.
- Missing permissions are reported to the user.
- Unavailable voices or dictionaries require another selection.
- Users without a pronunciation dictionary can continue without one.

### 3. Script Submission

The user submits an Arabic script containing a title, narrator chain, Hadeeth
and explanatory commentary.

**Success**

- The script is validated.
- A temporary generation session is created.
- The backend returns a session token.

**Failure**

- Empty scripts are rejected.
- Non-Arabic scripts are rejected.
- Scripts exceeding the configured length limit are rejected.
- Excessive active sessions are restricted.

### 4. Generation Preview and Confirmation

The application displays a generation summary before consuming AI provider
resources.

The summary includes:

- Word count.
- Character count.
- Sentence count.
- Selected voice.
- Narration style.
- Required delivery tags.
- Pronunciation dictionary.
- Provider usage notice.

**Success**

The user confirms the generation request and proceeds to script preparation.

**Failure**

- Missing provider credentials prevent generation.
- Missing voice selection prevents generation.
- Invalid narration preferences are rejected.
- Changes to settings invalidate outdated confirmations.

The user can dismiss the preview without consuming generation credits.

### 5. AI Script Preparation

Gemini analyzes the submitted script and prepares narration instructions.

The preparation process includes:

- Identifying the Hadeeth and narrator chain.
- Protecting religious quotations and their original Tashkeel.
- Excluding standalone source references and vocabulary definitions.
- Adding or correcting Tashkeel in explanatory commentary.
- Identifying grammatical conjunctions such as واو العطف.
- Selecting contextual ElevenLabs delivery tags.

Example prepared script:

```text
[serious] الْأَمَانَةُ تَبْدَأُ مِنْ إِبْرَةٍ!

[calm] عَنْ عَدِيِّ بْنِ عَمِيرَةَ الْكِنْدِيِّ رَضِيَ اللَّهُ عَنْهُ...

[emotional] هَلْ تَدَبَّرْتَ يَوْمًا قَوْلَهُ...
```

**Success**

The backend validates Gemini's decisions and returns the prepared script with
individually identifiable sentences and words.

**Failure**

- Invalid AI responses are rejected.
- Invented sentence or word identifiers are rejected.
- Unauthorized changes to protected text are rejected.
- Unsupported delivery tags are rejected.
- Provider failures are handled through the recovery workflow.

### 6. Speech Generation

The prepared script is divided into sentences. Each sentence is synthesized
individually through ElevenLabs.

Previously generated request identifiers are used where available to improve
narration continuity.

**Success**

- Individual sentence audio is generated.
- Completed audio clips are retained in the active session.
- Generation progress is streamed to the frontend.
- FFmpeg merges the clips into a complete MP3 recording.

**Failure**

- Successfully generated sentences are preserved.
- Temporary provider failures receive limited automatic retries where
  appropriate.
- Exhausted quotas require user intervention.
- Ambiguous provider failures require usage confirmation before retrying.
- Failed audio merging can be retried without repeating successful speech
  generation.

### 7. Recording Review

The user listens to the generated recording.

The application supports:

- Playing the complete recording.
- Playing individual sentences.
- Identifying incorrectly pronounced words.
- Selecting multiple words across different sentences.

**Success**

The user approves the recording or proceeds to pronunciation correction.

**Failure**

- Unavailable audio clips return an appropriate error.
- Incomplete recordings cannot be approved.
- Downloading an unapproved recording is rejected.

### 8. Pronunciation Correction

The user selects one or more incorrectly pronounced words.

The backend identifies the affected sentences and provides a correction summary
before requesting AI-generated pronunciation alternatives.

Gemini considers the original Arabic text, sentence context, Tashkeel and
previous unsuccessful pronunciation attempts.

Two correction types are supported.

#### General Pronunciation

Used when a pronunciation alias is suitable across narration contexts.

| Original Word | Pronunciation Alias |
| ------------- | ------------------- |
| تُمَاطِلُ     | تُ مَاطِلُ          |
| فَكَتَمَنَا   | فَكَتَمَ نَا        |
| جَمَعَ        | Jama'a              |

General pronunciation rules are stored in the user's ElevenLabs pronunciation
dictionary.

#### Contextual Pronunciation

Used when pronunciation depends on whether the narrator stops or continues
speaking.

| Original Word | الوقف — Stopping | الوصل — Continuing |
| ------------- | ---------------- | ------------------ |
| عُمُرِكَ      | ʿumurik          | ʿumurika           |
| مَنَحَكَ      | manahak          | manahaka           |
| كَلِمَةٌ      | Kalimah          | Kalimatun          |

Contextual pronunciation rules are stored in MongoDB and isolated by user, voice
and dictionary.

The backend selects the appropriate pronunciation using sentence boundaries and
explicit narration pauses.

**Success**

The proposed pronunciation corrections are returned for user approval.

**Failure**

- Invalid word selections are rejected.
- Repeated unsuccessful pronunciation aliases are rejected.
- Conflicting pronunciation rules are rejected.
- Invalid AI-generated corrections are rejected.
- The existing recording remains available.

### 9. Selective Regeneration

The user approves the proposed pronunciation corrections.

The backend applies the approved rules and regenerates only the affected
sentences.

For example, consider a recording containing 20 sentences with pronunciation
errors in sentences 4 and 12.

| Operation                  | Sentences |
| -------------------------- | --------: |
| Original recording         |        20 |
| Regenerated sentences      |         2 |
| Preserved sentences        |        18 |
| Avoided synthesis requests |        18 |

**Success**

- Approved pronunciation corrections are applied.
- Only affected sentences are regenerated.
- Unaffected audio clips are preserved.
- The recording is merged again.
- A new audio revision becomes available for review.

**Failure**

- The previous recording remains available.
- Successfully regenerated clips are retained for recoverable retries.
- Duplicate successful requests do not trigger additional synthesis.
- Stale audio revisions are rejected.
- Previously committed external dictionary changes may remain effective.

### 10. Approval and Download

Once satisfied, the user approves the final recording.

**Success**

- The recording becomes available for MP3 download.
- The application attempts to save recording history references.
- The user can access saved recordings through their history.

**Failure**

- Pending corrections prevent approval.
- Outdated audio revisions are rejected.
- History-saving failures do not prevent downloading an approved recording.

### 11. Recording History

The user can revisit previously approved recordings.

The application stores recording metadata and ElevenLabs history identifiers in
MongoDB.

When playback is requested, the required audio clips are retrieved from
ElevenLabs and assembled in their original order.

**Success**

- Saved recordings can be played or downloaded.
- Historical playback requires no new speech synthesis.

**Failure**

- Missing ElevenLabs history items prevent recording reconstruction.
- Invalid provider permissions are reported.
- Missing recordings are never automatically regenerated.

Deleting a saved recording removes its application history references. The
original ElevenLabs history remains unaffected.

---

## API Reference

All endpoints use the following base path.

```text
/api/v1
```

The endpoint paths below are relative to this base path.

### Authentication and Request Headers

The API uses HTTP-only authentication cookies.

All endpoints except health checks and Google sign-in require authentication.

| Header                           | Usage                                          |
| -------------------------------- | ---------------------------------------------- |
| `Content-Type: application/json` | Requests containing JSON bodies                |
| `X-App-Request: 1`               | Required for POST, PATCH and DELETE requests   |
| `X-Session-Token`                | Required for all `/sessions/current` endpoints |
| `Range`                          | Optional partial audio playback requests       |

Browser requests must include credentials. State-changing requests must
originate from the configured frontend origin.

---

### Health

| Method | Endpoint  | Description                       |
| ------ | --------- | --------------------------------- |
| GET    | `/health` | Check whether the API is running. |

### Authentication

| Method | Endpoint       | Description                                                           |
| ------ | -------------- | --------------------------------------------------------------------- |
| POST   | `/auth/google` | Verify a Google credential and establish an authenticated session.    |
| GET    | `/auth/me`     | Retrieve the authenticated user and login expiration.                 |
| POST   | `/auth/logout` | Revoke the current login session and clear the authentication cookie. |

### User Settings

| Method | Endpoint            | Description                                                                                     |
| ------ | ------------------- | ----------------------------------------------------------------------------------------------- |
| GET    | `/settings`         | Retrieve masked credentials, personal preferences and onboarding status.                        |
| PATCH  | `/settings`         | Verify and update provider credentials, voice settings, dictionaries and narration preferences. |
| DELETE | `/settings/account` | Delete the authenticated account and its associated application data.                           |

### Voices and Pronunciation Dictionaries

| Method | Endpoint                              | Description                                                               |
| ------ | ------------------------------------- | ------------------------------------------------------------------------- |
| GET    | `/audio/voices`                       | Retrieve available ElevenLabs voices.                                     |
| GET    | `/audio/dictionaries`                 | Retrieve available ElevenLabs pronunciation dictionaries.                 |
| POST   | `/audio/dictionaries`                 | Create and select a pronunciation dictionary after confirmation.          |
| POST   | `/audio/dictionaries/recover`         | Recover an interrupted or uncertain dictionary creation operation.        |
| GET    | `/audio/dictionaries/current/entries` | Retrieve selected dictionary entries, optionally filtered using `?word=`. |

### Generation Sessions

| Method | Endpoint            | Description                                                           |
| ------ | ------------------- | --------------------------------------------------------------------- |
| POST   | `/sessions`         | Create a temporary generation session from an Arabic script.          |
| GET    | `/sessions/current` | Retrieve the active session status, progress and failure information. |
| DELETE | `/sessions/current` | Cancel active work and release temporary session resources.           |

### Script Preparation

| Method | Endpoint                    | Description                                                                |
| ------ | --------------------------- | -------------------------------------------------------------------------- |
| POST   | `/sessions/current/preview` | Generate a summary of the proposed narration settings before confirmation. |
| DELETE | `/sessions/current/preview` | Dismiss a pending generation confirmation.                                 |
| POST   | `/sessions/current/script`  | Confirm generation and prepare the narration script using Gemini.          |

### Audio Generation and Playback

| Method | Endpoint                              | Description                                                                    |
| ------ | ------------------------------------- | ------------------------------------------------------------------------------ |
| POST   | `/sessions/current/audio`             | Generate individual sentence audio and merge the complete recording.           |
| GET    | `/sessions/current/audio`             | Stream the complete recording for review.                                      |
| GET    | `/sessions/current/audio/:sentenceId` | Stream an individual sentence audio clip.                                      |
| POST   | `/sessions/current/approve`           | Approve the current recording revision and attempt to save history references. |
| GET    | `/sessions/current/download`          | Download the approved recording as an MP3 file.                                |

### Pronunciation Corrections

| Method | Endpoint                                | Description                                                                  |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------- |
| POST   | `/sessions/current/corrections/preview` | Preview selected words and calculate affected sentences.                     |
| DELETE | `/sessions/current/corrections/preview` | Dismiss pending pronunciation corrections and retain the existing recording. |
| POST   | `/sessions/current/corrections/confirm` | Request AI-generated pronunciation corrections for user approval.            |
| POST   | `/sessions/current/corrections/apply`   | Apply approved corrections and regenerate only affected sentences.           |

### Progress and Recovery

| Method | Endpoint                   | Description                                                                |
| ------ | -------------------------- | -------------------------------------------------------------------------- |
| GET    | `/sessions/current/events` | Subscribe to real-time workflow progress through Server-Sent Events (SSE). |
| POST   | `/sessions/current/retry`  | Resume a recoverable failed operation from its checkpoint.                 |

### Recording History

| Method | Endpoint                   | Description                                                                        |
| ------ | -------------------------- | ---------------------------------------------------------------------------------- |
| GET    | `/recordings`              | Retrieve saved recordings with optional `search`, `cursor` and `limit` parameters. |
| GET    | `/recordings/:id/audio`    | Retrieve and stream a saved recording.                                             |
| GET    | `/recordings/:id/download` | Retrieve and download a saved recording as MP3.                                    |
| DELETE | `/recordings/:id`          | Remove a saved recording from application history.                                 |

**Total endpoints: 33**

---

## Session Lifecycle

| Status       | Description                                           |
| ------------ | ----------------------------------------------------- |
| `idle`       | Session created and awaiting preparation.             |
| `processing` | A workflow operation is currently running.            |
| `prepared`   | The narration script is ready for synthesis.          |
| `generated`  | Sentence audio has been generated.                    |
| `reviewing`  | The complete recording is available for review.       |
| `failed`     | A workflow operation encountered an error.            |
| `approved`   | The recording is approved and available for download. |

---

## Error Handling

The API returns structured error responses with machine-readable error codes and
Arabic user-facing messages.

Example:

```json
{
  "code": "VOICE_NOT_SELECTED",
  "message": "يرجى اختيار صوت قبل بدء التوليد."
}
```

Workflow failures may include additional recovery information.

| Recovery Type | Expected Behaviour                                               |
| ------------- | ---------------------------------------------------------------- |
| `auto`        | Temporary failure eligible for automatic retry.                  |
| `fix`         | The underlying configuration or resource issue must be resolved. |
| `review`      | Provider usage must be reviewed before retrying.                 |
| `stop`        | The current operation cannot be resumed.                         |

Recoverable operations use the failure identifier returned by the backend.

```http
POST /api/v1/sessions/current/retry
```

```json
{
  "failureId": "failure-uuid",
  "usageChecked": true
}
```

The `usageChecked` confirmation is required for failures classified as `review`,
helping prevent unintended duplicate provider charges.

---

`GET /api/v1/sessions/current?history=1`

Returns the current workflow session with its approval history when available.
Used to recover an interrupted approval response without repeating approval,
audio generation or provider requests.

Requires both authenticated ownership and X-Session-Token.

## Storage and Data Retention

| Data                           | Storage       |
| ------------------------------ | ------------- |
| User accounts                  | MongoDB       |
| Authentication sessions        | MongoDB       |
| Encrypted provider credentials | MongoDB       |
| Personal narration preferences | MongoDB       |
| Contextual pronunciation rules | MongoDB       |
| General pronunciation rules    | ElevenLabs    |
| Active generation sessions     | Server memory |
| Temporary sentence audio       | Server memory |
| Temporary merged recordings    | Server memory |
| Saved recording metadata       | MongoDB       |
| Historical speech audio        | ElevenLabs    |

Active generation sessions and temporary audio are lost when the server restarts
or the session expires.

Historical playback depends on the availability of the original ElevenLabs
history items.

---

## Testing

The application uses Vitest with unit, integration and end-to-end tests focused
on critical business workflows.

| Command                                | Purpose                                                      |
| -------------------------------------- | ------------------------------------------------------------ |
| `npm run typecheck`                    | Validate TypeScript types.                                   |
| `npm run build`                        | Compile the application.                                     |
| `npm test`                             | Run the complete automated test suite.                       |
| `npm run test:unit`                    | Run unit tests.                                              |
| `npm run test:integration`             | Run integration tests.                                       |
| `npm run test:e2e`                     | Run end-to-end tests.                                        |
| `npm run test:live -- --spend-credits` | Perform an explicitly authorized live ElevenLabs smoke test. |

The standard automated test suite uses mocked AI providers and a temporary
MongoDB instance.

Live speech generation requires explicit confirmation because it consumes actual
ElevenLabs credits.
