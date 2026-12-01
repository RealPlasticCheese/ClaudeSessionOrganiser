// The rich layer over the demo board (driver.mjs `launch --demo --rich`): the same
// cards, laid over by key with deeper conversations and full summary notes, for
// trying the report and the maximised card on more than a paragraph. The same rule
// as demo-board.mjs: MyApp, Alice and Bob, nobody's real work, example.com links.
//
// What it covers, so a change to the report or the notes has something to land on:
//   - depth: 1 to 12 exchanges, and `nightly` at 30 — over the report's 250,000-
//     character budget, so Max shows "N of 30" and says the oldest were left out
//   - replies in several turns (tool calls between), and a sub-agent (`retry`)
//   - screenshots pasted into prompts (`thumbs`, `contrast`)
//   - harness text riding on a prompt — an <ide_selection> (`dupes`), a
//     <system-reminder> (`release`) — which the app strips back out
//   - a prompt with no reply yet (`dupes`, the last thing in its transcript)
//   - notes with checklists (nested, ticked with Completed stamps, one all done),
//     Markdown tables and code, links, pictures, a pulled exchange, and one card
//     (`retry`) long enough that its face cuts the notes off
//
// Each entry is merged over the session or item with the same key, so any field
// can be replaced; `chat` and `notesMd` replace the originals whole. `notesMd(h)`
// writes the notes as Markdown with the app's own stamps: h.stamp(ago) "[dd/MM/yy
// HH:mm]", h.done(ago) a ticked box's " [Completed: …]", h.clock(ago) and
// h.edited(ago) for a pulled exchange's heading, h.img(key) a picture from
// PICTURES saved where a paste would put it. Fences are ~~~ so the Markdown can sit
// in template literals; inline code still needs \`.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ---- pictures: [width, height, paint(x, y) -> [r, g, b]] ----
const inRect = (x, y, l, t, w, h) => x >= l && x < l + w && y >= t && y < t + h;
const onRectEdge = (x, y, l, t, w, h, k = 2) => inRect(x, y, l - k, t - k, w + 2 * k, h + 2 * k) && !inRect(x, y, l, t, w, h);
const onEllipse = (x, y, cx, cy, rx, ry, k = 0.08) => Math.abs(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 - 1) < k;

export const PICTURES = {
  // Four album thumbnails, the third on its side — sky on the left, ringed in red.
  'thumbs-grid': [420, 200, (x, y) => {
    const tiles = [[20, 50, 70, 100, false], [110, 50, 70, 100, false], [200, 65, 100, 70, true], [320, 50, 70, 100, false]];
    for (const [l, t, w, h, side] of tiles) {
      if (side && onRectEdge(x, y, l, t, w, h, 3)) return [220, 50, 50];
      if (!inRect(x, y, l, t, w, h)) continue;
      const along = side ? (x - l) / w : (y - t) / h;
      const sun = side ? Math.hypot(x - (l + 18), y - (t + h - 18)) < 9 : Math.hypot(x - (l + w - 18), y - (t + 18)) < 9;
      if (sun) return [250, 210, 90];
      return along < 0.55 ? [110, 160 + Math.round(along * 60), 225] : [70, 140 - Math.round(along * 30), 80];
    }
    return [32, 33, 38];
  }],
  // The share dialog in dark mode: two buttons whose borders barely show, circled.
  'share-dialog': [360, 220, (x, y) => {
    if (onEllipse(x, y, 180, 160, 150, 34)) return [235, 200, 60];
    if (!inRect(x, y, 40, 30, 280, 170)) return [22, 22, 26];
    if (inRect(x, y, 40, 30, 280, 28)) return [52, 52, 60];
    if (inRect(x, y, 60, 76, 200, 8) || inRect(x, y, 60, 92, 150, 8)) return [150, 150, 158];
    for (const l of [70, 190]) {
      if (onRectEdge(x, y, l, 145, 100, 30, 1)) return [50, 50, 57];
      if (inRect(x, y, l + 30, 157, 40, 6)) return [120, 120, 128];
    }
    return [40, 40, 46];
  }],
  // Alice's album layout mock-up: a header and a grid of photos of mixed sizes.
  'album-layout': [400, 240, (x, y) => {
    if (inRect(x, y, 0, 0, 400, 36)) return inRect(x, y, 16, 12, 90, 12) ? [60, 60, 70] : [236, 232, 224];
    const cells = [[16, 50, 180, 110], [204, 50, 84, 52], [296, 50, 88, 52], [204, 108, 180, 52], [16, 168, 120, 60], [144, 168, 120, 60], [272, 168, 112, 60]];
    const tint = [[196, 210, 230], [230, 205, 190], [200, 225, 200], [225, 215, 175], [215, 200, 230], [190, 220, 225], [235, 200, 210]];
    for (let i = 0; i < cells.length; i++) if (inRect(x, y, ...cells[i])) return tint[i];
    return [250, 248, 244];
  }],
  // Build time before and after the bundler upgrade: 41 s, then 12 s.
  'build-chart': [300, 160, (x, y) => {
    if (y === 140 && x >= 30 && x < 280) return [140, 140, 150];
    if (inRect(x, y, 60, 140 - 41 * 3, 70, 41 * 3)) return [200, 90, 80];
    if (inRect(x, y, 170, 140 - 12 * 3, 70, 12 * 3)) return [80, 170, 110];
    return [30, 31, 36];
  }],
};

// ---- the nightly export logs ----
// Twenty-eight runs' worth, made up but shaped like the real thing, each about
// 10,500 characters: enough that the whole conversation is well over the report's
// budget (about 300,000 against 250,000), not just over it.
function rng(seed) { let s = seed * 2654435761 >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }
const t2 = n => String(n).padStart(2, '0');
const hms = s => `${t2(Math.floor(s / 3600) % 24)}:${t2(Math.floor(s / 60) % 60)}:${t2(Math.floor(s) % 60)}.${String(Math.floor((s % 1) * 1000)).padStart(3, '0')}`;
function exportLog(run, failed) {
  const r = rng(run + 7), total = 1900 + Math.floor(r() * 120);
  const lines = [`01:30:00.012 INFO  ExportJob    Starting nightly export (run ${run})`, `01:30:00.418 INFO  ExportJob    ${total.toLocaleString('en-US')} albums to export`];
  let t = 1.5 * 3600 + 2, done = 0, timeouts = 0;
  while (lines.length < 130) {
    const album = 10000 + Math.floor(r() * 9000), photos = 40 + Math.floor(r() * 600);
    t += 8 + r() * 14;
    if (failed && t > 2 * 3600) {
      if (timeouts === 0) lines.push(`${hms(t - 4)} WARN  Db           Query took ${(12000 + Math.floor(r() * 6000)).toLocaleString('en-US')} ms (SELECT … FROM Photos WHERE AlbumId = @id)`);
      t += 30;
      lines.push(`${hms(t)} ERROR ExportJob    Album ${album} failed: Timeout expired after 30,000 ms`);
      if (++timeouts === 5) {
        lines.push(`${hms(t + 0.4)} ERROR ExportJob    Giving up after 5 consecutive timeouts`);
        lines.push(`${hms(t + 0.5)} INFO  ExportJob    Exported ${done.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} albums; ${(total - done).toLocaleString('en-US')} left for the next run`);
        return lines.join('\n');
      }
      continue;
    }
    done++;
    lines.push(`${hms(t)} INFO  ExportJob    Album ${album} exported: ${photos} photos, ${(photos * (0.08 + r() * 0.1)).toFixed(1)} MB, ${(1 + r() * 4).toFixed(1)} s`);
  }
  lines.push(`${hms(t + 1)} INFO  ExportJob    Exported ${total.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} albums`);
  return lines.join('\n');
}
// The runs that failed, about twice a week — every one at 02:00.
const FAILED = new Set([3, 6, 10, 13, 17, 20, 24, 27, 28]);
const nightlyChat = () => {
  const chat = [
    ['you', 'The nightly export job fails about twice a week. I\'ll paste each run\'s log in here as it comes in — tell me what you see.'],
    ['claude', 'Sounds good. For each one I\'ll note when the first error appears, what it is, and how far the export got, so we can see whether the failures have anything in common.'],
  ];
  for (let run = 1; run <= 28; run++) {
    const failed = FAILED.has(run);
    chat.push(['you', `Run ${run}${failed ? ' failed' : ' finished'}. Log:\n\n${exportLog(run, failed)}`]);
    chat.push(['claude', failed
      ? `Failed: the first slow query is just after 02:00, then five timeouts in a row on the Photos table and the job gives up. Nothing unusual in the albums it failed on — they're small. That's ${[...FAILED].filter(f => f <= run).length} failures so far, every one starting between 02:00 and 02:04.`
      : 'Finished cleanly, all albums exported. No query in this run took longer than about 5 seconds.']);
  }
  chat.push(['you', 'So what\'s the pattern?']);
  chat.push(['claude', 'All nine failures are timeouts that start at 02:00, which is when the database backup begins: the backup holds the Photos table\'s pages long enough for the export\'s queries to time out. The runs that finished either got past the Photos-heavy albums before 02:00 or had fewer albums to do. Moving the export to 03:30 avoids the overlap.']);
  return chat;
};

export const RICH = {
  thumbs: {
    from: 5 * HOUR, tokens: [3900, 96400],
    status: 'PR up; Alice to re-test HEIC photos on staging',
    create: { turn: 'Branched off', branch: 'fix/api-412-thumbnail-rotation' },
    commit: { turn: 'Committed on `fix/api-412', branch: 'fix/api-412-thumbnail-rotation' },
    chat: [
      ['you', 'Thumbnails of photos taken on phones sometimes come out sideways — screenshot of one of my albums below, it\'s the third one. Find out why and fix it, on a new branch.', { images: ['thumbs-grid'] }],
      ['tool', 'Grep', { pattern: 'Orientation|Exif', path: 'src/Thumbnails' }, 'No matches found'],
      ['tool', 'Bash', { command: 'exiftool -Orientation samples/portrait-phone.jpg' }, 'Orientation                     : Rotate 90 CW'],
      ['claude', 'Found it: phones save the photo unrotated and record its orientation in the EXIF data. The thumbnailer never reads that field — nothing under `src/Thumbnails` mentions it — so portrait photos come out sideways, like the third one in your screenshot. Rotating the image on upload, before any thumbnail is made, fixes it for every size.\n\nBranched off `main` as `fix/api-412-thumbnail-rotation`.'],
      ['you', 'Do that, and add tests for mirrored photos too.'],
      ['claude', `Done. EXIF has eight orientations, and the fix handles all of them:

| Value | Stored as | Fix on upload |
|---|---|---|
| 1 | Normal | — |
| 2 | Mirrored | Flip horizontally |
| 3 | Upside down | Rotate 180° |
| 4 | Mirrored, upside down | Flip vertically |
| 5 | Mirrored, on its side | Transpose |
| 6 | On its side (phone held upright) | Rotate 90° clockwise |
| 7 | Mirrored, on its other side | Transverse |
| 8 | On its other side | Rotate 90° anticlockwise |

The change itself is small:

~~~csharp
using var image = await Image.LoadAsync(stream);
image.Mutate(x => x.AutoOrient());   // applies the EXIF orientation...
image.Metadata.ExifProfile?.RemoveValue(ExifTag.Orientation);   // ...and drops it, so nothing rotates twice
~~~

There are tests for all eight orientations, mirrored ones included, and all 214 tests pass.`],
      ['you', 'What happens to the photos that are already stored sideways?'],
      ['tool', 'Bash', { command: 'dotnet run --project tools/PhotoStats -- --orientation' }, 'Photos with an EXIF orientation other than 1 (normal): 38,412\n  6 (rotate 90 CW):   35,907\n  8 (rotate 90 CCW):   2,288\n  3 (rotate 180):        201\n  other:                  16'],
      ['claude', 'They stay sideways until their thumbnails are rebuilt — the fix only runs on new uploads. There are **38,412** of them, nearly all held upright on a phone (orientation 6). A one-off job that re-reads each original and rebuilds its thumbnails would take about 25 minutes at the thumbnailer\'s current rate.'],
      ['you', 'Write the backfill job, but make it safe to stop and restart.'],
      ['claude', 'Writing it as a resumable job: it works in batches of 500, ordered by photo id, and records the last id it finished after each batch.'],
      ['tool', 'Write', { file_path: 'src/Jobs/RebuildRotatedThumbnails.cs' }, 'File created successfully at: src/Jobs/RebuildRotatedThumbnails.cs'],
      ['claude', 'Done: `RebuildRotatedThumbnails`. Stop it at any point and it starts again from the last finished batch, so nothing is rebuilt twice. A dry run on staging found the same 38,412 photos and would take 24 minutes.'],
      ['you', 'Alice says HEIC photos from newer phones are still sideways on staging.'],
      ['tool', 'Grep', { pattern: 'heic|HEIC', path: 'src' }, 'src/Uploads/Formats.cs:8:    [".heic"] = "image/heic",   // converted to JPEG on upload\nsrc/Uploads/HeicConverter.cs:22:    var jpeg = await _codec.ToJpegAsync(heic);'],
      ['claude', 'The HEIC converter writes the JPEG *before* we rotate, and it drops the EXIF block on the way, so `AutoOrient` finds nothing to apply. Reading the orientation from the HEIC before converting and applying it afterwards fixes it. I added two HEIC samples from Alice\'s phone to the tests.'],
      ['you', 'Run the whole suite and the backfill dry run again.'],
      ['tool', 'Bash', { command: 'dotnet test' }, 'Passed!  - Failed:     0, Passed:   222, Skipped:     0, Total:   222, Duration: 41 s'],
      ['claude', 'All 222 tests pass — eight new ones: the two HEIC samples, and the mirrored cases now run through the converter too. The dry run found 38,412 photos again, 23 minutes, no errors.'],
      ['you', 'Write the PR description.'],
      ['claude', `## Thumbnails of phone photos come out sideways

**Why:** phones store photos unrotated and record the orientation in EXIF. The thumbnailer ignored it, and the HEIC converter threw it away.

**What changed**

- Uploads are rotated to match their EXIF orientation, then the tag is dropped.
- HEIC uploads keep their orientation through the conversion to JPEG.
- \`RebuildRotatedThumbnails\` rebuilds the 38,412 thumbnails already stored sideways. It can be stopped and restarted.

**How to test**

1. Upload \`samples/portrait-phone.jpg\` and \`samples/portrait-phone.heic\`.
2. Both thumbnails are upright, at every size.
3. Run the backfill with \`--dry-run\` and check the count.`],
      ['you', 'Commit it and push.'],
      ['claude', 'Committed on `fix/api-412-thumbnail-rotation` and pushed. The PR is open for review — Alice can re-test HEIC on staging once it deploys.'],
    ],
    notesMd: h => `
---

**[Pulled - ${h.clock(95 * MIN)}] Claude exchange · ${h.edited(100 * MIN)}**

**You asked**

> Alice says HEIC photos from newer phones are still sideways on staging.

**Claude replied**

The HEIC converter writes the JPEG *before* we rotate, and it drops the EXIF block on the way, so \`AutoOrient\` finds nothing to apply. Reading the orientation from the HEIC before converting and applying it afterwards fixes it. I added two HEIC samples from Alice's phone to the tests.

---

${h.stamp(DAY + 3 * HOUR)} Phone photos store their rotation in EXIF, and the thumbnailer ignores it.
${h.stamp(35 * MIN)} Rotate once on upload and drop the tag. PR next.

- [x] Rotate on upload${h.done(4 * HOUR)}
- [x] Tests for all eight orientations${h.done(3 * HOUR)}
  - [x] Mirrored cases${h.done(3 * HOUR)}
  - [x] HEIC samples${h.done(90 * MIN)}
- [ ] Backfill the 38,412 stored photos
  - [x] Dry run on staging${h.done(80 * MIN)}
  - [ ] Run on production — needs Bob's OK
- [ ] Alice to re-test HEIC on staging

PR: https://example.com/myapp/api/pull/412`,
  },

  dupes: {
    tokens: [1500, 30100],
    chat: [
      ['you', 'Some people see the same photo twice in an album after uploading from the mobile app. Can you find out why? I suspect the idempotency handling.'],
      ['tool', 'Grep', { pattern: 'TODO|From\\(req', path: 'src/Uploads' }, 'src/Uploads/UploadHandler.cs:57:    // TODO: idempotency key from the app\'s upload id\nsrc/Uploads/AlbumHandler.cs:41:    var key = IdempotencyKey.From(req.UploadId);'],
      ['claude', 'The album handler already keys on the app\'s upload id, but `UploadHandler` has only a TODO where its idempotency check should be. When an upload takes longer than 5 seconds the app retries it, and each retry saves the photo again.'],
      ['you', 'Can the upload handler reuse the album handler\'s approach?', { context: '<ide_selection>The user selected the lines 38 to 45 from c:\\build\\MyApp\\src\\Uploads\\AlbumHandler.cs:\n    public async Task<Result> Handle(AlbumChange req)\n    {\n        var key = IdempotencyKey.From(req.UploadId);\n        if (await _keys.SeenAsync(key)) return Result.AlreadyDone;\n        await _albums.ApplyAsync(req);\n        await _keys.RememberAsync(key);\n    }\n\nThis may or may not be related to the current task.</ide_selection>' }],
      ['claude', `Yes — the lines you have selected are exactly the pattern. In \`UploadHandler\` it becomes:

~~~csharp
var key = IdempotencyKey.From(req.UploadId);
if (await _keys.SeenAsync(key)) return Result.AlreadyDone;
await _photos.SaveAsync(req.Photo);
await _keys.RememberAsync(key);
~~~

One difference: a photo save takes seconds, not milliseconds, so a retry can arrive *while* the first save is still running. The key should be claimed before saving, not remembered after.`],
      ['you', 'How long should we keep the keys?'],
      ['claude', `Long enough to outlast the app's retries. It gives up after 5 attempts over about 3 minutes, so anything past that is margin:

| Keep keys for | Rows held (at today's upload rate) | Covers |
|---|---|---|
| 1 hour | ~40,000 | the app's retries, comfortably |
| 24 hours | ~950,000 | a phone that comes back online the next morning |
| 7 days | ~6.6 million | nothing extra worth paying for |

I'd take **24 hours**: the morning-after case is real for people uploading on a plane.`],
      ['you', 'Write the fix and a test that replays a retry halfway through a save.'],
    ],
    notesMd: h => `
${h.stamp(50 * MIN)} The mobile app retries an upload that takes longer than 5 s, and each retry saves the photo again.

- [x] Reproduce with a slow network profile${h.done(55 * MIN)}
- [ ] Idempotency check in \`UploadHandler\` — claim the key *before* saving
- [ ] Keep keys for 24 hours
- [ ] Clean up the duplicates already stored — ask Bob how many`,
  },

  retry: {
    from: 3 * DAY, tokens: [5200, 118000],
    create: { turn: 'Created the worktree', branch: 'feature/api-418-upload-retry', worktree: true },
    chat: [
      ['you', 'Add retry with exponential backoff to the upload queue worker. A retry must never store a photo twice.'],
      ['agent', 'Map the upload queue worker', 'Find the upload queue worker in src/, how it takes messages off the queue, what happens when processing throws, and whether anything already retries. Report file paths and line numbers.',
        'The worker is `src/Uploads/QueueWorker.cs`. It takes one message at a time (`ReceiveAsync`, line 31) and completes it after `ProcessAsync` returns (line 47). An exception is logged and the message abandoned (line 52), so the queue redelivers it at once, forever: no delay, no attempt limit. Nothing else in `src/` retries uploads. The queue client supports scheduled redelivery (`ScheduleMessageAsync`) and a dead-letter sub-queue.'],
      ['claude', `Right now a failed upload is retried immediately and forever — the worker abandons the message and the queue hands it straight back. Plan:

1. Count attempts on the message, and on a failure schedule it again with a growing delay instead of abandoning it.
2. Stop after five attempts, with the delay capped at 10 minutes.
3. Key every attempt on the upload id, so the idempotency check runs before anything is stored.
4. Anything still failing after the last attempt goes to the dead-letter queue.`],
      ['you', 'Go ahead, in a new worktree.'],
      ['claude', 'Created the worktree `api-418` on `feature/api-418-upload-retry`. The retry policy and the idempotency check are in; the dead-letter queue is next.'],
      ['you', 'What should the backoff schedule be? Bob wants to cap it at 10 minutes.'],
      ['claude', `Doubling from 30 seconds stays under Bob's cap for all five attempts:

| Attempt | Delay | Total waited |
|---|---|---|
| 1 | 30 s | 30 s |
| 2 | 1 min | 1.5 min |
| 3 | 2 min | 3.5 min |
| 4 | 4 min | 7.5 min |
| 5 | 8 min | 15.5 min |

A sixth would be 16 minutes, so the cap only matters if we ever add attempts.`],
      ['you', 'Add jitter — we had a thundering herd last time the storage account throttled us.'],
      ['claude', `Added ±20% jitter, so a burst of failures spreads out instead of retrying in lockstep:

~~~csharp
static TimeSpan Backoff(int attempt, Random rng)
{
    var seconds = Math.Min(30 * Math.Pow(2, attempt - 1), 600);
    return TimeSpan.FromSeconds(seconds * (0.8 + 0.4 * rng.NextDouble()));
}
~~~`],
      ['you', 'Retries reuse the upload id as the idempotency key, right?'],
      ['claude', 'Yes. Every attempt carries the same upload id, and the worker claims the key before storing anything. If an earlier attempt got as far as saving the photo and then failed (say, while writing the thumbnail), the retry finds the key, skips the save and only finishes the steps after it.'],
      ['you', 'Write the tests.'],
      ['tool', 'Write', { file_path: 'tests/Uploads/QueueWorkerRetryTests.cs' }, 'File created successfully at: tests/Uploads/QueueWorkerRetryTests.cs'],
      ['tool', 'Bash', { command: 'dotnet test --filter QueueWorkerRetry' }, 'Passed!  - Failed:     0, Passed:    11, Skipped:     0, Total:    11, Duration: 2 s'],
      ['claude', `Eleven tests, all passing:

- the delay doubles, and never passes 10 minutes
- jitter stays within ±20%
- the fifth failure dead-letters the message instead of rescheduling it
- a retry after a successful save doesn't store the photo again
- a retry after a failed save does
- two attempts racing for the same upload: one saves, the other stops
- …and five covering the attempt count surviving a worker restart`],
      ['you', 'What happens if the dead-letter queue itself fills up?'],
      ['claude', 'It holds up to 80 GB, which at our average upload size is about 300,000 photos — weeks of total failure. It won\'t fill by accident, but nobody would notice it filling either. What matters is noticing *anything* in it: a dead-lettered upload is a photo somebody thinks they saved.'],
      ['you', 'Add an alert when the dead-letter queue holds more than 50 messages.'],
      ['claude', `Added to \`infra/alerts.bicep\`, next to the existing queue alerts:

~~~
resource uploadDeadLetters 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'uploads-dead-letter-above-50'
  properties: {
    severity: 2
    evaluationFrequency: 'PT5M'
    criteria: { allOf: [ { metricName: 'DeadletteredMessages', operator: 'GreaterThan', threshold: 50 } ] }
  }
}
~~~

It pages the on-call channel, not a person.`],
      ['you', 'Bob asked whether we can replay dead-lettered uploads by hand.'],
      ['claude', `Easily — a dead-lettered message still has everything the worker needs. A command for support:

~~~
myapp-admin uploads replay --from-dead-letter --since 24h --dry-run
~~~

It moves each message back onto the queue with its attempt count reset. Because the upload id is still the idempotency key, replaying one that did get saved after all is harmless.`],
      ['you', 'Wire up the dead-letter queue now.'],
      ['claude', 'Wiring it up: the worker dead-letters on the fifth failure with the last error as the reason, so support can see why without opening the logs.'],
      ['tool', 'Edit', { file_path: 'src/Uploads/QueueWorker.cs' }, 'The file src/Uploads/QueueWorker.cs has been updated successfully.'],
      ['claude', 'Done in the worker. The queue and its subscription exist on staging; production needs the bicep change deployed.'],
      ['you', 'Summarise where this is for the standup.'],
      ['claude', `**Upload retry (api-418)**

- Done: retry with backoff (30 s doubling, five attempts, ±20% jitter), idempotency on every attempt, 11 tests.
- Done: dead-letter queue wired in the worker; queue exists on staging.
- Next: the >50 alert and the replay command go out with the bicep deploy.
- Blocked on nothing. Load test with throttling switched on before it ships.`],
    ],
    notesMd: h => `
${h.stamp(2 * DAY + 5 * HOUR)} Agreed with Bob: five attempts, exponential backoff capped at 10 minutes.
${h.stamp(90 * MIN)} Retries reuse the upload id as the idempotency key.

## Design

Each failure reschedules the message instead of abandoning it:

| Attempt | Delay | With ±20% jitter |
|---|---|---|
| 1 | 30 s | 24–36 s |
| 2 | 1 min | 48–72 s |
| 3 | 2 min | 1.6–2.4 min |
| 4 | 4 min | 3.2–4.8 min |
| 5 | 8 min | 6.4–9.6 min |

After the fifth failure the message goes to the **dead-letter queue**, with the last error as the reason. An alert fires once it holds more than 50.

~~~csharp
static TimeSpan Backoff(int attempt, Random rng)
{
    var seconds = Math.Min(30 * Math.Pow(2, attempt - 1), 600);
    return TimeSpan.FromSeconds(seconds * (0.8 + 0.4 * rng.NextDouble()));
}
~~~

## To do

- [x] Retry policy${h.done(2 * DAY + 2 * HOUR)}
- [x] Jitter${h.done(DAY + 6 * HOUR)}
- [x] Tests (11)${h.done(DAY + 2 * HOUR)}
- [ ] Dead-letter queue
  - [x] Wired in the worker${h.done(2 * HOUR)}
  - [ ] Alert above 50 messages
  - [ ] Replay command for support
- [ ] Load test with throttling switched on

## Links

- Runbook draft: https://example.com/wiki/uploads/retry-runbook
- [Queue client: scheduled delivery](https://example.com/docs/queues/scheduled-delivery)`,
  },

  storage: {
    tokens: [980, 19800],
    chat: [
      ['you', 'Summarise what changes for us in version 5.0 of the storage SDK.'],
      ['claude', 'Three things affect us:\n\n1. An idempotency key is now required on multi-part uploads (version 4 made it optional).\n2. Signed links use a new format, so links shared before the upgrade need signing again.\n3. File sizes are reported in bytes everywhere.\n\nWe already send an idempotency key with every album change, so the first one is mostly wiring.'],
      ['you', 'Which of our services call the multi-part upload API?'],
      ['tool', 'Grep', { pattern: 'StartMultipartUpload', path: 'src' }, 'src/Uploads/QueueWorker.cs:88:        var upload = await _blobs.StartMultipartUpload(name, ct);\nsrc/Import/ImportService.cs:140:        var upload = await _blobs.StartMultipartUpload(path, ct);'],
      ['claude', 'Two: the upload queue worker and the import service. The worker will already have an idempotency key once the retry work lands (the upload id). The importer has none yet; the file\'s hash, which it already uses to skip re-imports, would do.'],
      ['you', 'Draft a message to Bob asking for test account keys for the 5.0 sandbox.'],
      ['claude', '> Hi Bob — could you set us up with keys for the storage SDK 5.0 sandbox? We\'d like to try the upgrade against the upload worker and the importer before 2.4 is cut. Read and write on one test container is all we need. Thanks!'],
    ],
    notesMd: h => `
${h.stamp(172 * MIN)} Forked from 'Add retry with backoff to the upload queue'
${h.stamp(160 * MIN)} Breaking: idempotency key required on multi-part uploads; signed links use a new format.

| Change | Affects | Effort |
|---|---|---|
| Idempotency key required on multi-part uploads | Upload worker, importer | Small |
| New signed link format | Shared links | Medium: re-sign on read |
| Sizes in bytes everywhere | Album stats | Small |

- [x] Read the 5.0 changelog${h.done(165 * MIN)}
- [x] Find who calls multi-part upload${h.done(155 * MIN)}
- [ ] Test account keys from Bob
- [ ] Spike the upgrade on a branch

Changelog: https://example.com/storage-sdk/5.0/changelog`,
  },

  build: {
    tokens: [2900, 51200],
    commit: { turn: 'Committed on `chore/faster-build`', branch: 'chore/faster-build' },
    chat: [
      ['you', 'The web front end takes 40 seconds to build. Find out where the time goes.'],
      ['tool', 'Bash', { command: 'npm run build -- --profile' }, 'transform (legacy-browser)   21.4 s\ntransform (svg)               7.9 s\nbundle                        6.2 s\nminify                        4.1 s\nother                         1.6 s\ntotal                        41.2 s'],
      ['claude', `Most of it is two plugins, not the bundler:

| Step | Time |
|---|---|
| Legacy-browser transform | 21.4 s |
| SVG transform | 7.9 s |
| Bundling | 6.2 s |
| Minifying | 4.1 s |

The legacy-browser plugin transpiles every file twice. Its new major version only does the files that need it — but it needs the bundler's new major version too.`],
      ['you', 'Upgrade the bundler to its new major version and see if that helps.'],
      ['claude', 'Upgraded. Two plugins needed new major versions, the legacy-browser plugin and the SVG loader. The production build now takes 12 s instead of 41 s.'],
      ['you', 'Does the dev server still hot-reload the album page?'],
      ['claude', 'Yes. I changed a caption style on the album page and it updated in place in under a second, with the album\'s scroll position kept. The dev server also starts in 2.1 s now instead of 9.8 s.'],
      ['you', 'Check the bundle size didn\'t grow.'],
      ['tool', 'Bash', { command: 'npx bundle-stats --compare main' }, 'main.js      312.4 kB → 298.1 kB  (gzip)\nvendor.js    401.0 kB → 402.3 kB  (gzip)\nalbum.js      48.2 kB →  44.9 kB  (gzip)'],
      ['claude', 'It shrank slightly overall: the main bundle is 14 kB smaller, because the new legacy-browser plugin stops adding helpers to files that don\'t need them. The vendor bundle grew by 1.3 kB, from the bundler\'s own runtime.'],
      ['you', 'Commit it.'],
      ['claude', 'Committed on `chore/faster-build`. QA can smoke-test it from the preview build.'],
    ],
    notesMd: h => `
${h.stamp(DAY + 105 * MIN)} Production build 41 s → 12 s. Two plugins needed new major versions.

![image](${h.img('build-chart')})

| | Before | After |
|---|---|---|
| Production build | 41 s | 12 s |
| Dev server start | 9.8 s | 2.1 s |
| Main bundle (gzip) | 312 kB | 298 kB |

- [x] Bundler upgrade${h.done(DAY + 3 * HOUR)}
- [x] Legacy-browser plugin, new major version${h.done(DAY + 3 * HOUR)}
- [x] SVG loader, new major version${h.done(DAY + 170 * MIN)}
- [ ] QA smoke test`,
  },

  contrast: {
    tokens: [1300, 26400],
    chat: [
      ['you', 'Check the album page in dark mode against the WCAG AA contrast rules and fix what fails. This is the share dialog as it looks now.', { images: ['share-dialog'] }],
      ['tool', 'Bash', { command: 'npx axe http://localhost:5173/albums/demo --tags wcag2aa --theme dark' }, '3 violations\n  color-contrast  .photo-caption        3.1:1 (needs 4.5:1)\n  color-contrast  .tooltip              2.8:1 (needs 4.5:1)\n  non-text-contrast  .share-dialog button  1.4:1 (needs 3:1)'],
      ['claude', `Three things fail, the share dialog among them:

| Element | Contrast | Needs |
|---|---|---|
| Photo captions | 3.1:1 | 4.5:1 |
| Tooltips | 2.8:1 | 4.5:1 |
| Share dialog button borders | 1.4:1 | 3:1 |

The buttons you circled are the worst: their borders are nearly the same colour as the dialog.`],
      ['you', 'Fix the captions and tooltips first.'],
      ['claude', `Fixed both by moving them onto the theme's text colours instead of fixed greys:

~~~css
.photo-caption { color: var(--text-secondary); }   /* 3.1:1 → 7.2:1 */
.tooltip       { color: var(--text); background: var(--surface-raised); }   /* 2.8:1 → 5.6:1 */
~~~`],
      ['you', 'And the share dialog?'],
      ['claude', 'The share dialog still fails: its buttons\' borders are too faint against the dark background. Two ways to fix it — a lighter border (#6b6b75 passes at 3.2:1), or filled buttons with no border at all. Filled is cleaner, but it changes how the dialog looks, so it\'s a design call.'],
      ['you', 'Leave the dialog for Alice to decide, and write up what\'s left.'],
      ['claude', 'Captions and tooltips are fixed and pass. The share dialog\'s buttons still fail (1.4:1 against 3:1 needed); Alice to choose between a lighter border and filled buttons. QA should re-run the contrast check after either change.'],
    ],
    notesMd: h => `
${h.stamp(295 * MIN)} Fixed the captions and tooltip colours. The share dialog's buttons need darker borders.

![image](${h.img('share-dialog')})

- [x] Captions: 3.1:1 → 7.2:1${h.done(300 * MIN)}
- [x] Tooltips: 2.8:1 → 5.6:1${h.done(300 * MIN)}
- [ ] Share dialog buttons: 1.4:1, need 3:1 — Alice to pick a lighter border or filled buttons
- [ ] QA to re-run the contrast check`,
  },

  release: {
    from: 3 * DAY + 5 * HOUR, tokens: [2600, 61000],
    status: 'Draft shared with Alice for review: https://example.com/wiki/release-2.4',
    chat: [
      ['you', 'Draft the release notes for 2.4 from the merged pull requests.'],
      ['tool', 'Bash', { command: 'gh pr list --state merged --search "milestone:2.4"' }, '#412  Rotate phone photos to match their EXIF orientation\n#415  Covering index for album search\n#418  Retry uploads with backoff\n#421  Keep the date each photo was taken on import\n#426  Dark mode contrast: captions and tooltips\n#429  Remove feature flags left over from 2.3\n#431  Fix flaky upload test\n#436  Structured logging in the importer'],
      ['claude', `# MyApp 2.4

## What's new

### Photos come out the right way up
Photos taken on a phone used to show sideways in some albums. They now appear the way you took them, including photos from newer phones.

### Faster search in big albums
Searching an album with tens of thousands of photos now takes well under a second.

### Storage upgrade *(tentative)*
Behind the scenes, we're moving to a newer version of our storage service.

## Fixes

- Imported photos keep the date they were taken.
- Uploads that fail are retried automatically.
- Captions and tooltips are easier to read in dark mode.`],
      ['you', 'Shorter. People read these on their phones.'],
      ['claude', `# MyApp 2.4

- **Photos the right way up.** Phone photos no longer appear sideways.
- **Faster search** in big albums.
- **Better uploads.** Failed uploads retry by themselves, without saving a photo twice.
- **Easier to read** in dark mode.`],
      ['you', 'Add the import date fix too.', { context: '<system-reminder>\nThe TodoWrite tool hasn\'t been used recently. If you\'re working on tasks that would benefit from tracking progress, consider using it.\n</system-reminder>' }],
      ['claude', 'Added as the second line: **Imports keep their dates.** Imported photos now show the day they were taken, not the day you imported them.'],
      ['you', 'Alice wants a short "For support" section: what changed that people might ask about.'],
      ['claude', `## For support

- *"My old photos are still sideways."* They're being fixed in the background over the next day. Nothing to do.
- *"My imported photos moved in the timeline."* They now sit on the day they were taken, which can be years earlier.
- *"An upload took a few minutes to appear."* A failed upload now retries for up to about 15 minutes before giving up.`],
      ['you', 'Is the storage SDK upgrade going to make it?'],
      ['claude', 'Unlikely. It\'s waiting on test account keys from Bob, and it still needs a spike and a load test after that. I\'d move it to 2.5 and say nothing about it in these notes — it\'s invisible to users anyway.'],
      ['you', 'Move it out then.'],
      ['claude', 'Done — the storage upgrade is gone from both versions, and from the "For support" section.'],
      ['you', 'Write the version for the app stores too, 500 characters max.'],
      ['claude', 'What\'s new in 2.4:\n\n• Photos from your phone now always appear the right way up.\n• Search is much faster in big albums.\n• Imported photos keep the date they were taken.\n• Uploads that fail retry by themselves.\n• Captions and tooltips are easier to read in dark mode.\n\n(311 characters.)'],
      ['you', 'Check every PR in the milestone is mentioned.'],
      ['claude', 'Six of the eight are. The other two are internal — #431 fixes a flaky test and #436 adds structured logging to the importer — so they\'re left out on purpose.'],
      ['you', 'Final version please, as Markdown I can paste into the wiki.'],
      ['claude', `# MyApp 2.4

- **Photos the right way up.** Phone photos no longer appear sideways.
- **Imports keep their dates.** Imported photos show the day they were taken.
- **Faster search** in big albums.
- **Better uploads.** Failed uploads retry by themselves, without saving a photo twice.
- **Easier to read** in dark mode.

## For support

- *"My old photos are still sideways."* They're being fixed in the background over the next day.
- *"My imported photos moved in the timeline."* They now sit on the day they were taken.
- *"An upload took a few minutes to appear."* Failed uploads retry for up to about 15 minutes.`],
    ],
    notesMd: h => `
---

**[Pulled - ${h.clock(3 * DAY + 45 * MIN)}] Claude exchange · ${h.edited(3 * DAY + 50 * MIN)}**

**You asked**

> Final version please, as Markdown I can paste into the wiki.

**Claude replied**

# MyApp 2.4

- **Photos the right way up.** Phone photos no longer appear sideways.
- **Imports keep their dates.** Imported photos show the day they were taken.
- **Faster search** in big albums.
- **Better uploads.** Failed uploads retry by themselves, without saving a photo twice.
- **Easier to read** in dark mode.

---

${h.stamp(3 * DAY + 45 * MIN)} Sections: the thumbnail fix, faster album search, storage SDK 5.0 (if it lands in time).
${h.stamp(3 * DAY + 42 * MIN)} Storage SDK moved to 2.5 — not in the notes.

- [x] Draft from the merged PRs${h.done(3 * DAY + 4 * HOUR)}
- [x] App store version (311 characters)${h.done(3 * DAY + HOUR)}
- [ ] Alice's review
- [ ] Post on the wiki and the status page`,
  },

  slowsearch: {
    tokens: [2400, 44900],
    chat: [
      ['you', 'Search takes over 8 seconds in our biggest albums. Why?'],
      ['tool', 'Bash', { command: 'sqlcmd -i explain-album-search.sql' }, 'Clustered Index Scan (Photos)   rows read: 41,203,118   cost: 96%\n  Predicate: AlbumId = @albumId\nSort (TakenAt DESC)             cost: 3%'],
      ['claude', 'The query plan shows a full scan on `Photos.AlbumId`: there is no index that covers the search\'s filter and sort columns, so it reads all 41 million rows to find one album\'s. A covering index on (AlbumId, TakenAt) should bring it well under a second.'],
      ['you', 'Try the covering index on a copy of production.'],
      ['tool', 'Bash', { command: 'sqlcmd -d MyApp_ProdCopy -i create-album-index.sql && ./bench-search.sh' }, 'index created in 5 min 48 s\nalbum 5k:    0.9 s -> 0.08 s\nalbum 50k:   8.4 s -> 0.21 s\nalbum 120k: 11.9 s -> 0.34 s'],
      ['claude', `On the copy of production:

| Album size | Before | After |
|---|---|---|
| 5,000 photos | 0.9 s | 0.08 s |
| 50,000 photos | 8.4 s | 0.21 s |
| 120,000 photos | 11.9 s | 0.34 s |

The index took just under 6 minutes to build.`],
      ['you', 'Does building it on production lock the table?'],
      ['claude', 'Not if it\'s built online (`WITH (ONLINE = ON)`): reads and writes carry on while it builds, with a brief lock at the very start and end. It will make uploads a little slower for those 6 minutes, so a quiet hour is still better.'],
      ['you', 'Any other queries that would benefit?'],
      ['claude', 'Two: the album page\'s "newest first" listing uses the same filter and sort, so it gets faster for free. The "photos taken on this day" feature filters on TakenAt alone and wouldn\'t use this index — it needs its own, but it isn\'t slow today.'],
      ['you', 'Write the migration but don\'t apply it.'],
      ['claude', `Written as \`migrations/0142_photos_album_taken_index.sql\`, not applied:

~~~sql
CREATE INDEX IX_Photos_AlbumId_TakenAt
    ON Photos (AlbumId, TakenAt DESC)
    INCLUDE (Title, ThumbnailKey)
    WITH (ONLINE = ON);
~~~`],
    ],
    notesMd: h => `
${h.stamp(DAY + 392 * MIN)} Albums with 50k+ photos take 8–12 s. A covering index should fix it; try it on a copy of production first.

~~~sql
CREATE INDEX IX_Photos_AlbumId_TakenAt
    ON Photos (AlbumId, TakenAt DESC)
    INCLUDE (Title, ThumbnailKey)
    WITH (ONLINE = ON);
~~~

| Album size | Before | After |
|---|---|---|
| 5k photos | 0.9 s | 0.08 s |
| 50k photos | 8.4 s | 0.21 s |
| 120k photos | 11.9 s | 0.34 s |

- [x] Try it on a copy of production${h.done(DAY + 400 * MIN)}
- [ ] Book a quiet hour with Bob for the production build`,
  },

  ratelimit: {
    edited: 2 * DAY + 140 * MIN, tokens: [1100, 22800],
    chat: [
      ['you', 'What would it take to rate-limit the public API per API key?'],
      ['claude', 'The gateway already supports a token-bucket limiter keyed on a header, so it is mostly configuration. The open question is the limits: one per kind of key, or one for everybody to start with?'],
      ['you', 'What limits would you suggest?'],
      ['claude', `From last month's traffic, per kind of key:

| Key type | Requests / min | Burst | Keys that would have hit it |
|---|---|---|---|
| Free | 60 | 20 | 14 of 2,310 |
| Partner | 600 | 100 | 1 of 38 |
| Internal | no limit | — | — |

The one partner that would have hit it was running a one-off backfill.`],
      ['you', 'What does a client see when it hits the limit?'],
      ['claude', `A \`429\` with a \`Retry-After\` header, plus the limit headers on every response so well-behaved clients can slow down before they hit it:

~~~
HTTP/1.1 429 Too Many Requests
Retry-After: 12
RateLimit-Limit: 60
RateLimit-Remaining: 0
RateLimit-Reset: 12
~~~`],
    ],
    notesMd: h => `
## Decision needed

| Key type | Requests / min | Burst |
|---|---|---|
| Free | 60 | 20 |
| Partner | 600 | 100 |
| Internal | — | — |

- [ ] Agree the limits with Alice
- [ ] Tell partners two weeks ahead
- [ ] Switch it on for free keys first`,
  },

  nightly: {
    from: 22 * DAY, tokens: [41000, 88000],
    chat: nightlyChat(),
    notesMd: h => `
${h.stamp(8 * DAY + 10 * MIN)} Timeouts start at 02:00, when the database backup runs — every failed run, no exceptions.

| Runs | Failed | First timeout |
|---|---|---|
| 28 | 9 | 02:00–02:04 |

- [ ] Move the export to 03:30
- [ ] Or ask Bob whether the backup can move instead`,
  },

  dates: {
    tokens: [2300, 38700],
    commit: { turn: 'Committed on `main`', branch: 'main' },
    chat: [
      ['you', 'Imported photos all show the day they were imported instead of the day they were taken. Fix it.'],
      ['tool', 'Grep', { pattern: 'TakenAt =', path: 'src/Import' }, 'src/Import/ImportService.cs:97:        photo.TakenAt = DateTime.UtcNow;'],
      ['claude', 'The importer sets `TakenAt` to the moment of the import and never looks at the photo itself. Every camera and phone writes the date into the file, so it\'s there to read.'],
      ['you', 'What about photos with no date in them at all, like screenshots?'],
      ['claude', `Then we fall back, in this order:

1. EXIF \`DateTimeOriginal\` — when the shutter fired
2. EXIF \`CreateDate\`
3. The video's own creation date, for clips
4. The file's modified time — right for most screenshots, since nothing edits them afterwards

Only if all four are missing does it use the import time.`],
      ['you', 'Fix it, and re-date what\'s already on staging.'],
      ['claude', 'The importer now reads each photo\'s own date first and only falls back to the file\'s modified time. Re-running an import is safe, because each file\'s hash is used as its idempotency key. Re-dated 1,204 photos on staging. Committed on `main`.'],
    ],
    notesMd: h => `
${h.stamp(4 * DAY + 30 * MIN)} Dates now come from the photo itself, falling back to the file's modified time.

- [x] Read the date from the photo${h.done(4 * DAY + 60 * MIN)}
- [x] Fallback order agreed with Alice${h.done(4 * DAY + 50 * MIN)}
- [x] Re-date staging: 1,204 photos${h.done(4 * DAY + 25 * MIN)}`,
  },

  flags: {
    tokens: [900, 15100],
    chat: [
      ['you', 'Find the feature flags from the 2.3 release that are always on and remove them.'],
      ['tool', 'Grep', { pattern: 'FeatureFlags\\.IsOn\\("', path: 'src', output_mode: 'count' }, '23 matches across 9 flags'],
      ['claude', `Nine flags have been on for everyone since 2.3 shipped:

| Flag | On for everyone since | Code behind "off" |
|---|---|---|
| \`new-album-header\` | 2.3.0 | 140 lines |
| \`bulk-download\` | 2.3.0 | 210 lines |
| \`faster-thumbnails\` | 2.3.0 | 95 lines |
| \`share-to-email\` | 2.3.1 | 60 lines |
| \`album-cover-picker\` | 2.3.1 | 180 lines |
| \`upload-progress-v2\` | 2.3.1 | 130 lines |
| \`search-suggestions\` | 2.3.2 | 75 lines |
| \`dark-mode-beta\` | 2.3.2 | 190 lines |
| \`map-view\` | 2.3.2 | 60 lines |`],
      ['you', 'Remove them.'],
      ['claude', 'Removed all nine, and the code paths behind their "off" state — 1,140 lines gone, and all tests still pass.'],
    ],
    notesMd: h => `
Removed in one PR: https://example.com/myapp/api/pull/429

- [x] \`new-album-header\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`bulk-download\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`faster-thumbnails\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`share-to-email\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`album-cover-picker\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`upload-progress-v2\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`search-suggestions\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`dark-mode-beta\`${h.done(5 * DAY + 25 * MIN)}
- [x] \`map-view\`${h.done(5 * DAY + 25 * MIN)}`,
  },

  stagingdb: {
    tokens: [1600, 31200],
    chat: [
      ['you', 'Write a script that refreshes the staging database from last night\'s production backup, with personal data masked.'],
      ['claude', 'Plan: restore last night\'s backup under a temporary name, mask it there, then swap it in for staging — so staging is never half-masked, even if the script stops partway.'],
      ['you', 'Show me the script.'],
      ['claude', `~~~bash
#!/usr/bin/env bash
set -euo pipefail

backup=$(ls -t /backups/myapp-prod-*.bak | head -1)
echo "Restoring $backup as MyApp_StagingNew"
sqlcmd -Q "RESTORE DATABASE MyApp_StagingNew FROM DISK = '$backup' WITH REPLACE"

echo "Masking personal data"
sqlcmd -d MyApp_StagingNew -i mask-personal-data.sql   # emails, phone numbers, passwords

echo "Swapping it in"
sqlcmd -Q "ALTER DATABASE MyApp_Staging MODIFY NAME = MyApp_StagingOld"
sqlcmd -Q "ALTER DATABASE MyApp_StagingNew MODIFY NAME = MyApp_Staging"
sqlcmd -Q "DROP DATABASE MyApp_StagingOld"
~~~`],
      ['you', 'What if the restore fails halfway on a Sunday?'],
      ['claude', 'Then staging is untouched: everything up to the swap happens on `MyApp_StagingNew`, and `set -e` stops the script at the first failure. The next run starts with `WITH REPLACE`, so a half-restored copy doesn\'t get in its way. The log says where it stopped.'],
      ['you', 'Schedule it.'],
      ['claude', 'The script restores the backup, masks email addresses and phone numbers, and resets every password. It is scheduled for Sundays at 03:00.'],
    ],
    notesMd: h => `
Runs Sundays at 03:00 from the ops box:

~~~
0 3 * * 0  /opt/myapp/refresh-staging.sh >> /var/log/refresh-staging.log 2>&1
~~~

Masks email addresses and phone numbers; every password is reset to the one test password in the team vault.`,
  },

  // The non-Claude items.
  layout: {
    notesMd: h => `
${h.stamp(5 * DAY)} Alice's mock-up, from the design review:

![image](${h.img('album-layout')})

- [x] Sent to Alice${h.done(4 * DAY)}
- [ ] Sign-off on the grid spacing
- [ ] Sign-off on the cover photo crop
- [ ] Follow up on Friday if nothing by then

Design file: https://example.com/design/album-layout-v3`,
  },
  demo: {
    notesMd: h => `
## Agenda — 30 minutes

1. Photos the right way up (5 min) — a phone photo before and after
2. Faster album search (5 min)
3. Imports keep their dates (5 min)
4. Questions from support (15 min)

- [x] Invite sent${h.done(DAY + 40 * MIN)}
- [ ] Book the big meeting room
- [ ] Try the demo account on staging the day before`,
  },
  cert: {
    notesMd: h => `
Expires in 12 days.

~~~
certbot renew --cert-name staging.myapp.example --dry-run
~~~

- [ ] Dry run
- [ ] Renew
- [ ] Check the CDN picked up the new certificate`,
  },
};
