// The made-up boards the docs screenshots are taken on (driver.mjs `launch --demo`,
// `launch --empty`, `docs-shots`). Nothing here is anybody's real work: a small team
// on an imaginary photo-sharing app, MyApp, whose people are Alice and Bob — keep it
// that way, with no real names, work or product names. Every time is relative to the
// moment of seeding, so a card reads "12 minutes ago" whenever the screenshots are
// retaken.
//
// Transcripts are written the way Claude Code writes them — user and assistant
// records with a cwd, usage blocks, an ai-title — so the app reads titles, stamps
// and tokens off them exactly as it would off real ones. Branch history is seeded
// into organiser.json's `worktrees` map rather than into real repositories: the app
// credits a session with a remembered commit that landed during its activity in that
// tree, the same way it keeps crediting sessions after `git worktree remove`. The
// trees' folders never exist, so nothing on the disk is read or touched.
//
// `--rich` (seedDemo's `rich`) lays demo-rich.mjs over the same cards: deep
// conversations and full summary notes, for trying the report and the maximised
// card on something more than a paragraph. The docs screenshots never use it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { png } from './png.mjs';
import { PICTURES, RICH } from './demo-rich.mjs';

// What the folders label is made to say in a screenshot: the scratch folder's real
// path carries the Windows user name and %TEMP%.
export const DEMO_ROOT_LABEL = 'C:\\Users\\you\\.claude\\projects\\C--build-MyApp';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MODEL = 'claude-sonnet-5';

const hex = (key, n) => crypto.createHash('sha1').update(key).digest('hex').slice(0, n);
// A stable GUID per key, so ids — and the <n/> history and fork link that name
// them — come out the same on every run.
const guid = key => { const h = hex('cso-demo:' + key, 32); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

// The app's own F3 stamp: [dd/MM/yy HH:mm], local time.
const pad2 = n => String(n).padStart(2, '0');
const clockAt = ms => { const d = new Date(ms); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${pad2(d.getFullYear() % 100)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const stampAt = ms => `[${clockAt(ms)}]`;
// ...and its date labels, "Sa 24/10 14:27" — what a pulled exchange's heading carries.
const editedAt = ms => { const d = new Date(ms); return `${['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][d.getDay()]} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

// A little wider than the default, so five columns fill a 1440-pixel window.
const BUCKETS = [
  { id: 'b0', name: 'Backlog', stack: 0 },
  { id: 'b1', name: 'To do', stack: 1 },
  { id: 'b2', name: 'In progress', stack: 2 },
  { id: 'b5', name: 'Waiting on others', stack: 2 },
  { id: 'b3', name: 'Follow up', stack: 3 },
  { id: 'b4', name: 'Done', stack: 4 },
].map(b => ({ ...b, width: 280 }));
const TAGS = ['Uploads', 'Bug', 'Search', 'Tech debt', 'Waiting on QA', 'Release 2.4', 'Alice', 'Bob'];

// Git trees, relative to the (never created) repos folder. `api` is a clone; the two
// worktrees belong to it.
const TREES = {
  api: { dir: 'MyApp.Api', repo: 'api', isWorktree: false, branch: 'main' },
  web: { dir: 'MyApp.Web', repo: 'web', isWorktree: false, branch: 'main' },
  wt412: { dir: '_wt\\api-412', repo: 'api', isWorktree: true, branch: 'fix/api-412-thumbnail-rotation' },
  wt418: { dir: '_wt\\api-418', repo: 'api', isWorktree: true, branch: 'feature/api-418-upload-retry' },
};

// The sessions. `from`/`to` bound the conversation (ms before now); its turns are
// spread evenly between them. `chat` alternates you / claude, with `tool` entries
// for a tool call and its result. `commit` / `create` put a branch event on the
// turn it names (-1 = the last, or text that turn contains), which is what earns
// the card its branch button. `edited` is the card's last-edited stamp; `notes`
// lines are stamped [when, text]. demo-rich.mjs has the rest of the vocabulary.
const SESSIONS = [
  {
    key: 'thumbs', title: 'Fix sideways thumbnails for phone photos', bucket: 'b2', tags: ['Uploads', 'Bug'],
    tree: 'wt412', from: 150 * MIN, to: 12 * MIN, edited: 30 * MIN, tokens: [1840, 48200],
    status: 'Fix in place; adding tests for mirrored photos',
    notes: [[DAY + 3 * HOUR, 'Phone photos store their rotation in EXIF, and the thumbnailer ignores it.'], [35 * MIN, 'Rotate once on upload and drop the tag. PR next.']],
    create: { turn: 1, branch: 'fix/api-412-thumbnail-rotation' }, commit: { turn: -1, branch: 'fix/api-412-thumbnail-rotation' },
    chat: [
      ['you', 'Thumbnails of photos taken on phones sometimes come out sideways. Find out why and fix it, on a new branch.'],
      ['claude', 'Found it: phones save the photo unrotated and record its orientation in the EXIF data. The thumbnailer ignores that field, so portrait photos come out sideways. Rotating the image on upload, before any thumbnail is made, fixes it for every size.'],
      ['you', 'Do that, and add tests for mirrored photos too.'],
      ['claude', 'Done. Uploads are now rotated to match their EXIF orientation, and the tag is dropped afterwards so nothing rotates them twice. There are tests for all eight orientations, mirrored ones included, and all 214 tests pass. Committed on `fix/api-412-thumbnail-rotation`.'],
    ],
  },
  {
    key: 'dupes', title: 'Duplicate photos after a retried upload', bucket: 'b2', tags: ['Uploads', 'Bug'],
    from: 110 * MIN, to: 45 * MIN, edited: 50 * MIN, tokens: [960, 21400],
    status: 'Reproduced: the upload handler has no idempotency check',
    notes: [[50 * MIN, 'The mobile app retries an upload that takes longer than 5 s, and each retry saves the photo again.']],
    chat: [
      ['you', 'Some people see the same photo twice in an album after uploading from the mobile app. Can you find out why? I suspect the idempotency handling.'],
      ['tool', 'Grep', { pattern: 'TODO|From\\(req', path: 'src/Uploads' }, 'src/Uploads/UploadHandler.cs:57:    // TODO: idempotency key from the app\'s upload id\nsrc/Uploads/AlbumHandler.cs:41:    var key = IdempotencyKey.From(req.UploadId);'],
      ['claude', 'The album handler already keys on the app\'s upload id, but `UploadHandler` has only a TODO where its idempotency check should be. When an upload takes longer than 5 seconds the app retries it, and each retry saves the photo again.'],
      ['you', 'Can the upload handler reuse the album handler\'s approach?'],
      ['claude', 'Yes: `IdempotencyKey.From(req.UploadId)` works for uploads too. Store the key before saving the photo, and a retry finds it and stops there.'],
    ],
  },
  {
    key: 'retry', title: 'Add retry with backoff to the upload queue', bucket: 'b2', tags: ['Uploads'],
    tree: 'wt418', from: 2 * DAY + 5 * HOUR, to: 95 * MIN, edited: 85 * MIN, tokens: [1210, 30900],
    status: 'Retry policy in; wiring up the dead-letter queue',
    notes: [[2 * DAY + 5 * HOUR, 'Agreed with Bob: five attempts, exponential backoff capped at 10 minutes.'], [90 * MIN, 'Retries reuse the upload id as the idempotency key.']],
    create: { turn: -1, branch: 'feature/api-418-upload-retry', worktree: true },
    chat: [
      ['you', 'Add retry with exponential backoff to the upload queue worker. A retry must never store a photo twice.'],
      ['claude', 'Plan: wrap the worker in a retry policy (five attempts, backoff capped at 10 minutes) and key every attempt on the upload id, so the idempotency key is checked before anything is stored. Anything still failing after the last attempt goes to a dead-letter queue.'],
      ['you', 'Go ahead, in a new worktree.'],
      ['claude', 'Created the worktree `api-418` on `feature/api-418-upload-retry`. The retry policy and the idempotency check are in; the dead-letter queue is next.'],
    ],
  },
  {
    key: 'storage', title: 'Storage SDK 5.0 migration notes', bucket: 'b5', tags: ['Uploads', 'Bob'], forkOf: 'retry',
    from: 175 * MIN, to: 150 * MIN, edited: 150 * MIN, tokens: [640, 12800],
    status: 'Waiting on Bob for the test account keys',
    notes: [[172 * MIN, 'Forked from \'Add retry with backoff to the upload queue\''], [160 * MIN, 'Breaking: idempotency key required on multi-part uploads; signed links use a new format.']],
    chat: [
      ['you', 'Summarise what changes for us in version 5.0 of the storage SDK.'],
      ['claude', 'Three things affect us:\n\n1. An idempotency key is now required on multi-part uploads (version 4 made it optional).\n2. Signed links use a new format, so links shared before the upgrade need signing again.\n3. File sizes are reported in bytes everywhere.\n\nWe already send an idempotency key with every album change, so the first one is mostly wiring.'],
    ],
  },
  {
    key: 'build', title: 'Speed up the web front end build', bucket: 'b5', tags: ['Tech debt', 'Waiting on QA'],
    tree: 'web', from: DAY + 200 * MIN, to: DAY + 110 * MIN, edited: DAY + 100 * MIN, tokens: [2300, 39500],
    status: 'Waiting on QA to smoke-test the build',
    notes: [[DAY + 105 * MIN, 'Production build 41 s → 12 s. Two plugins needed new major versions.']],
    commit: { turn: -1, branch: 'chore/faster-build' },
    chat: [
      ['you', 'The web front end takes 40 seconds to build. Upgrade the bundler to its new major version and see if that helps.'],
      ['claude', 'Upgraded. Two plugins needed new major versions, the legacy-browser plugin and the SVG loader. The production build now takes 12 s instead of 41 s. Committed on `chore/faster-build`.'],
    ],
  },
  {
    key: 'contrast', title: 'Dark mode contrast fixes on the album page', bucket: 'b3', tags: ['Waiting on QA'],
    from: 6 * HOUR, to: 5 * HOUR, edited: 290 * MIN, tokens: [880, 17200],
    status: 'The share dialog still fails AA contrast',
    notes: [[295 * MIN, 'Fixed the captions and tooltip colours. The share dialog\'s buttons need darker borders.']],
    chat: [
      ['you', 'Check the album page in dark mode against the WCAG AA contrast rules and fix what fails.'],
      ['claude', 'Fixed the captions and the tooltips. The share dialog still fails: its buttons\' borders are too faint against the dark background.'],
    ],
  },
  {
    key: 'release', title: 'Write release notes for 2.4', bucket: 'b3', tags: ['Release 2.4'],
    from: 3 * DAY + 2 * HOUR, to: 3 * DAY + 50 * MIN, edited: 3 * DAY + 40 * MIN, tokens: [420, 9600],
    status: 'Draft shared with Alice for review',
    notes: [[3 * DAY + 45 * MIN, 'Sections: the thumbnail fix, faster album search, storage SDK 5.0 (if it lands in time).']],
    chat: [
      ['you', 'Draft the release notes for 2.4 from the merged pull requests.'],
      ['claude', 'Here is a draft with three sections: the thumbnail fix, faster album search, and the storage SDK upgrade, which is marked as tentative.'],
    ],
  },
  {
    key: 'slowsearch', title: 'Investigate slow search in large albums', bucket: 'b1', tags: ['Search'],
    from: DAY + 460 * MIN, to: DAY + 395 * MIN, edited: DAY + 390 * MIN, tokens: [1500, 26100],
    status: 'Query plan shows a scan on Photos.AlbumId',
    notes: [[DAY + 392 * MIN, 'Albums with 50k+ photos take 8–12 s. A covering index should fix it; try it on a copy of production first.']],
    chat: [
      ['you', 'Search takes over 8 seconds in our biggest albums. Why?'],
      ['claude', 'The query plan shows a full scan on `Photos.AlbumId`: there is no index that covers the search\'s filter and sort columns. A covering index on (AlbumId, TakenAt) should bring it well under a second.'],
    ],
  },
  {
    key: 'ratelimit', title: 'Rate-limit the public API per API key', bucket: 'b1', tags: ['Tech debt'],
    from: 2 * DAY + 200 * MIN, to: 2 * DAY + 150 * MIN, tokens: [700, 14300],
    status: 'Needs a decision on the limits',
    chat: [
      ['you', 'What would it take to rate-limit the public API per API key?'],
      ['claude', 'The gateway already supports a token-bucket limiter keyed on a header, so it is mostly configuration. The open question is the limits: one per kind of key, or one for everybody to start with?'],
    ],
  },
  {
    key: 'typo', title: 'Search: add typo tolerance to the tag lookup', bucket: 'b0', tags: ['Search'],
    from: 6 * DAY + 100 * MIN, to: 6 * DAY + 60 * MIN, tokens: [350, 6200],
    chat: [
      ['you', 'How hard would typo tolerance be in the tag lookup?'],
      ['claude', 'The search index supports fuzzy matching per field. Turning it on for tag names with an edit distance of 1 covers most typos without flooding the results.'],
    ],
  },
  {
    key: 'nightly', title: 'Explain the nightly export job failures', bucket: 'b0', tags: [],
    from: 8 * DAY + 90 * MIN, to: 8 * DAY + 20 * MIN, edited: 8 * DAY, tokens: [520, 11700],
    status: 'Timeouts start at 02:00, when the database backup runs',
    chat: [
      ['you', 'The nightly export job fails about twice a week. Here are the last three logs.'],
      ['claude', 'All three failures are timeouts that start at 02:00, which is when the database backup begins. Moving the export to 03:30 avoids the overlap.'],
    ],
  },
  {
    key: 'dates', title: 'Import: keep the date each photo was taken', bucket: 'b4', tags: ['Bug'],
    tree: 'api', from: 4 * DAY + 160 * MIN, to: 4 * DAY + 35 * MIN, edited: 4 * DAY + 20 * MIN, tokens: [1900, 33300],
    status: 'Merged; 1,204 photos re-dated on staging',
    notes: [[4 * DAY + 30 * MIN, 'Dates now come from the photo itself, falling back to the file\'s modified time.']],
    commit: { turn: -1, branch: 'main' },
    chat: [
      ['you', 'Imported photos all show the day they were imported instead of the day they were taken. Fix it.'],
      ['claude', 'The importer now reads each photo\'s own date first and only falls back to the file\'s modified time. Re-running an import is safe, because each file\'s hash is used as its idempotency key. Committed on `main`.'],
    ],
  },
  {
    key: 'flags', title: 'Tidy up feature flags left over from 2.3', bucket: 'b4', tags: ['Tech debt', 'Release 2.4'],
    from: 5 * DAY + 80 * MIN, to: 5 * DAY + 30 * MIN, edited: 5 * DAY + 20 * MIN, tokens: [610, 10400],
    status: 'Removed 9 dead flags',
    chat: [
      ['you', 'Find the feature flags from the 2.3 release that are always on and remove them.'],
      ['claude', 'Nine flags have been on for everyone since 2.3 shipped. I removed them and the code paths behind their "off" state.'],
    ],
  },
  {
    key: 'stagingdb', title: 'Set up the staging database refresh script', bucket: 'b4', tags: [],
    from: 12 * DAY + 100 * MIN, to: 12 * DAY + 40 * MIN, edited: 12 * DAY + 30 * MIN, tokens: [1100, 19900],
    status: 'Runs Sundays at 03:00; masks emails and phone numbers',
    chat: [
      ['you', 'Write a script that refreshes the staging database from last night\'s production backup, with personal data masked.'],
      ['claude', 'The script restores the backup, masks email addresses and phone numbers, and resets every password. It is scheduled for Sundays at 03:00.'],
    ],
  },
];

// Non-Claude items: free-form cards with no transcript.
const ITEMS = [
  { key: 'layout', title: 'Get design sign-off on the new album layout', bucket: 'b5', tags: ['Release 2.4', 'Alice'], edited: 3 * DAY, status: 'Asked Alice on Tuesday; follow up on Friday' },
  { key: 'demo', title: 'Book the 2.4 release demo with support', bucket: 'b3', tags: ['Release 2.4'], edited: DAY + 30 * MIN, status: 'Thursday 2 pm suits most of the team' },
  { key: 'cert', title: 'Renew the staging TLS certificate', bucket: 'b1', tags: [], edited: 6 * DAY },
];

// The resume history, most recent first: the <1/>…<6/> badges.
const MRU = ['thumbs', 'dupes', 'retry', 'storage', 'contrast', 'release'];

// The card id a SESSIONS or ITEMS key is filed under, and how many cards there are.
export const demoId = key => ITEMS.some(it => it.key === key) ? 'item-demo-' + key : guid(key);
export const DEMO_CARDS = SESSIONS.length + ITEMS.length;

// Everything the app would have written for a first run, pointed at an empty folder.
export function seedEmpty({ store, sessions }) {
  writeStore(store, {
    schemaVersion: 2, roots: [sessions], root: sessions, window: null, autoRefresh: true, zoom: 1.0, theme: 'dark',
    buckets: [['b0', 'Backlog'], ['b1', 'To do'], ['b2', 'In progress'], ['b3', 'Follow up'], ['b4', 'Done']].map(([id, name], stack) => ({ id, name, stack })),
    tags: [], cards: {},
  });
}

// The demo board: SESSIONS as transcripts in `sessions`, and an organiser.json in
// `store` that files them, plus ITEMS, the resume history and the branch history.
export function seedDemo({ store, sessions, repos, rich = false }) {
  const now = Math.floor(Date.now() / 1000) * 1000;   // whole seconds: see branchEvent
  const iso = ms => new Date(ms).toISOString();
  const treePath = key => path.join(repos, TREES[key].dir);
  // Rich: the same cards, each with whatever demo-rich.mjs has for its key laid over it.
  const deep = list => rich ? list.map(s => ({ ...s, ...RICH[s.key] })) : list;
  // What a rich card's Markdown notes are written with: the app's own stamps, and
  // its pictures saved where a paste would have put them.
  const kit = id => ({
    stamp: ago => stampAt(now - ago),
    done: ago => ` [Completed: ${clockAt(now - ago)}]`,
    clock: ago => clockAt(now - ago),
    edited: ago => editedAt(now - ago),
    img: key => {
      const bytes = picture(key);
      const file = path.join(store, 'Images', id, crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16) + '.png');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
      return pathToFileURL(file).href;
    },
  });
  const cards = {};
  const worktrees = {};
  for (const [key, t] of Object.entries(TREES)) {
    worktrees[treePath(key)] = {
      repoRoot: treePath(t.repo), branch: t.branch, isWorktree: t.isWorktree,
      firstSeenUtc: iso(now - 14 * DAY), lastSeenLiveUtc: null, checkouts: [], creations: [], commits: [],
    };
  }

  for (const s of deep(SESSIONS)) {
    const id = guid(s.key);
    const cwd = s.tree ? treePath(s.tree) : repos;   // the repos folder itself is no tree
    const turns = s.chat.length;
    const at = i => now - s.from + Math.round((s.from - s.to) * (turns === 1 ? 1 : i / (turns - 1)) / 1000) * 1000;
    fs.writeFileSync(path.join(sessions, id + '.jsonl'), transcript(id, s, cwd, at, iso).join('\n') + '\n');
    const last = new Date(at(turns - 1));
    fs.utimesSync(path.join(sessions, id + '.jsonl'), last, last);

    // A branch event lands exactly on the turn that made it, which is what credits
    // the session with it (a commit inside the session's activity in that tree).
    const branchEvent = ev => at(typeof ev.turn === 'string' ? s.chat.findIndex(c => c[0] === 'claude' && c[1].includes(ev.turn))
                                 : ev.turn < 0 ? turns + ev.turn : ev.turn);
    const wt = s.tree && worktrees[treePath(s.tree)];
    if (s.commit) wt.commits.push({ atUtc: iso(branchEvent(s.commit)), branch: s.commit.branch, sha: hex('sha:' + s.key, 40) });
    if (s.create) wt.creations.push({ atUtc: iso(branchEvent(s.create)), branch: s.create.branch, worktree: !!s.create.worktree });

    cards[id] = card(s, now, iso, kit(id));
    if (s.forkOf) cards[id].forkParentId = guid(s.forkOf);
  }
  for (const it of deep(ITEMS)) cards[demoId(it.key)] = { ...card(it, now, iso, kit(demoId(it.key))), nonClaude: true, title: it.title };

  writeStore(store, {
    schemaVersion: 2, roots: [sessions], root: sessions, window: null, autoRefresh: true, zoom: 1.0,
    sortMode: 'claude', sortDir: 'desc', theme: 'dark',
    lastVsCodeId: guid(MRU[0]), vsCodeMru: MRU.map(guid),
    recentOpenFilter: 0, recentOpenSizes: [5, 10], typeFilter: 'all', tagFilterMode: 'or',
    buckets: BUCKETS, tags: TAGS, cards, worktrees,
    // Rich opens the report on Max: the depth is the point of it, and a fresh
    // store would otherwise show one exchange a section.
    ...(rich ? { reportExchanges: 0 } : {}),
  });
}

// `notesMd` (rich only) is the notes written whole, as Markdown, by a function of
// the kit above; otherwise they are the stamped `notes` lines.
function card(s, now, iso, kit) {
  const c = {
    bucket: s.bucket, tags: s.tags, description: s.status || '',
    notes: s.notesMd ? s.notesMd(kit).trim() : (s.notes || []).map(([ago, text]) => `${stampAt(now - ago)} ${text}`).join('\n'),
    hidden: false, deleted: false,
  };
  if (s.edited != null) c.lastEditedUtc = iso(now - s.edited);
  return c;
}

// One of demo-rich.mjs's pictures, as PNG bytes.
const picture = key => { const [w, h, paint] = PICTURES[key]; return png(w, h, paint); };

// One session's records, in Claude Code's shape: a parentUuid chain, a cwd on every
// turn, usage on every assistant message (split evenly from the session's totals)
// and an ai-title after the first prompt.
//
// Beyond you / claude / tool, rich chats use two more shapes. A `you` entry can
// carry { images, context }: screenshots pasted with the prompt, and the harness or
// IDE text Claude Code sends along with it (a <system-reminder>, an
// <ide_selection>), which the app strips back out. And ['agent', description,
// prompt, report] is a sub-agent: a Task call, the sub-agent's own records marked
// isSidechain (which the app leaves out), and the report coming back as its result.
function transcript(id, s, cwd, at, iso) {
  const lines = [];
  let parent = null, n = 0;
  const assistants = s.chat.filter(c => c[0] !== 'you').length;
  const [inTotal, outTotal] = s.tokens;
  let a = 0;
  const usage = () => {
    const share = (total, k) => k < assistants - 1 ? Math.floor(total / assistants) : total - Math.floor(total / assistants) * (assistants - 1);
    const u = { input_tokens: share(inTotal, a), output_tokens: share(outTotal, a), cache_read_input_tokens: 18000 + 4000 * a, cache_creation_input_tokens: 2400 };
    a++;
    return u;
  };
  // A sidechain record hangs off its own chain, so it doesn't move the main one on.
  const rec = (type, ms, message, extra = {}) => {
    const uuid = guid(`${s.key}:rec:${n++}`);
    lines.push(JSON.stringify({ parentUuid: parent, isSidechain: false, userType: 'external', cwd, sessionId: id, version: '2.1.251', gitBranch: 'HEAD', type, message, ...extra, uuid, timestamp: iso(ms) }));
    if (!extra.isSidechain) parent = uuid;
    return uuid;
  };
  const reply = (ms, content) => rec('assistant', ms, { id: 'msg_' + hex(`${s.key}:msg:${n}`, 24), type: 'message', role: 'assistant', model: MODEL, content, stop_reason: 'end_turn', usage: usage() });

  s.chat.forEach((c, i) => {
    const ms = at(i);
    if (c[0] === 'you') {
      const { images = [], context } = c[2] || {};
      rec('user', ms, { role: 'user', content: [
        ...(context ? [{ type: 'text', text: context }] : []),
        { type: 'text', text: c[1] },
        ...images.map(k => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture(k).toString('base64') } })),
      ] });
      if (i === 0) lines.push(JSON.stringify({ type: 'ai-title', aiTitle: s.title, sessionId: id }));
    } else if (c[0] === 'tool') {
      const [, name, input, result] = c;
      const toolId = 'toolu_' + hex(`${s.key}:tool:${i}`, 24);
      reply(ms, [{ type: 'tool_use', id: toolId, name, input }]);
      rec('user', ms + 1000, { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: result }] });
    } else if (c[0] === 'agent') {
      const [, description, prompt, report] = c;
      const toolId = 'toolu_' + hex(`${s.key}:agent:${i}`, 24);
      reply(ms, [{ type: 'tool_use', id: toolId, name: 'Task', input: { description, prompt, subagent_type: 'Explore' } }]);
      const side = { isSidechain: true, agentId: hex(`${s.key}:agent:${i}`, 8) };
      const asked = rec('user', ms + 1000, { role: 'user', content: [{ type: 'text', text: prompt }] }, { ...side, parentUuid: null });
      rec('assistant', ms + 20000, { id: 'msg_' + hex(`${s.key}:side:${i}`, 24), type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: report }], stop_reason: 'end_turn' }, { ...side, parentUuid: asked });
      rec('user', ms + 21000, { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: report }] });
    } else {
      reply(ms, [{ type: 'text', text: c[1] }]);
    }
  });
  return lines;
}

function writeStore(store, doc) {
  fs.writeFileSync(path.join(store, 'organiser.json'), JSON.stringify(doc, null, 2));
}
