'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { load, stubEl } = require('./harness.js');

let h;
function fresh(cards = {}, sessions = [], opts = {}) {
  h = load(opts);
  h.ev(`store=${JSON.stringify({ buckets: [{ id: 'b0', name: 'Backlog' }, { id: 'b1', name: 'Doing' }], tags: ['alpha', 'beta'], cards, autoRefresh: true })}; sessions=${JSON.stringify(sessions)}; normaliseStore();`);
}
const S = (id, title, ts = '2026-01-01T10:00:00Z', trees = []) => ({ id, title, latestActivityUtc: ts, firstActivityUtc: ts, modifiedUtc: ts, trees });

beforeEach(() => fresh());

// ---- B12: read-only cardOf ----
test('cardOf on an unknown id returns defaults without creating a store entry', () => {
  h.ev(`sessions=[${JSON.stringify(S('x', 'X'))}]`);
  const c = h.ev(`cardOf('x')`);
  assert.equal(c.bucket, 'b0');
  assert.deepEqual([...c.tags], []);
  assert.equal(c.hidden, false);
  assert.equal(h.ev(`Object.keys(store.cards).length`), 0);
  // reads in hot loops don't create anything either
  h.ev(`match(sessions[0],'zzz'); sortCards(sessions); dayFilterCounts(dayFilterDefs()); countsText();`);
  assert.equal(h.ev(`Object.keys(store.cards).length`), 0);
});

test('ensureCard creates the entry; a write through the read-only view also lands (and warns)', () => {
  const warned = [];
  h.ctx.console = { ...console, warn: (...a) => warned.push(a.join(' ')) };
  h.ev(`ensureCard('a').notes='n'`);
  assert.equal(h.ev(`store.cards.a.notes`), 'n');
  h.ev(`cardOf('b').description='d'`);
  assert.equal(h.ev(`store.cards.b.description`), 'd');
  assert.equal(warned.length, 1);
  // runtime caches on the view do not materialise a card
  h.ev(`cardOf('c')._edKey='k'`);
  assert.equal(h.ev(`'c' in store.cards`), false);
});

test('writers use ensureCard: hide, restore, delete, move, notes, tags, touch', () => {
  h.ev(`sessions=[${JSON.stringify(S('s1', 'One'))}]`);
  h.ev(`hideCard('s1')`);
  assert.equal(h.ev(`store.cards.s1.hidden`), true);
  h.ev(`restoreCard('s1'); moveCard('s1','b1'); setDesc('s1','desc'); setNotes('s1','notes'); addCardTag('s1','alpha',false);`);
  const c = h.ev(`store.cards.s1`);
  assert.equal(c.hidden, false); assert.equal(c.bucket, 'b1'); assert.equal(c.description, 'desc'); assert.equal(c.notes, 'notes');
  assert.deepEqual([...c.tags], ['alpha']);
  assert.ok(c.lastEditedUtc);
  h.ev(`untag('s1','alpha'); deleteCard('s1')`);
  assert.deepEqual(h.j(`store.cards.s1.tags`), []);
  assert.equal(h.ev(`store.cards.s1.deleted`), true);
});

test('hasUserContent distinguishes real content from residue', () => {
  assert.equal(h.ev(`hasUserContent(undefined)`), false);
  assert.equal(h.ev(`hasUserContent({bucket:'b0',tags:[],description:'',notes:'',hidden:false,deleted:false,order:3,lastEditedUtc:'x'})`), false);
  for (const c of [`{tags:['a']}`, `{notes:'n'}`, `{description:'d'}`, `{hidden:true}`, `{deleted:true}`, `{bucket:'b1'}`, `{nonClaude:true}`, `{forkParentId:'p'}`, `{pendingSessionSince:'t'}`])
    assert.equal(h.ev(`hasUserContent(${c})`), true, c);
});

test('normaliseStore drops content-free cards for sessions not on disk, keeps the rest', () => {
  fresh({
    gone_empty: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false },
    gone_notes: { bucket: 'b0', tags: [], description: '', notes: 'keep me', hidden: false, deleted: false },
    here_empty: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false },
    item1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false, nonClaude: true, title: 'Item' },
  }, [S('here_empty', 'Here')]);
  assert.deepEqual(h.j(`Object.keys(store.cards).sort()`), ['gone_notes', 'here_empty', 'item1']);
});

test('adoption ignores a content-free pre-created card but not one with content', () => {
  fresh({
    item: { bucket: 'b1', tags: ['alpha'], description: 'd', notes: 'n', hidden: false, deleted: false, nonClaude: true, title: 'My item', pendingSessionSince: new Date().toISOString(), pendingSessionKnown: [] },
    newsess: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false },
    othersess: { bucket: 'b0', tags: ['x'], description: '', notes: '', hidden: false, deleted: false },
  }, [S('newsess', 'New'), S('othersess', 'Other')]);
  const now = new Date().toISOString();
  const changed = h.ev(`adoptPendingSessions([${JSON.stringify({ ...S('othersess', 'Other', now), modifiedUtc: now })}, ${JSON.stringify({ ...S('newsess', 'New', now), modifiedUtc: now })}])`);
  assert.equal(changed, true);
  assert.equal(h.ev(`'item' in store.cards`), false);
  assert.equal(h.ev(`store.cards.newsess.notes`), 'n');      // adopted the empty one
  assert.deepEqual(h.j(`store.cards.othersess.tags`), ['x']); // the one with content untouched
});

// ---- a card on show while its item converts ----
// Open or maximised, a card pauses refreshes — but not the scan that turns the item it
// shows into its session, or it read "Waiting for the new session…" until closed.
const waitingItem = () => ({ bucket: 'b1', tags: ['alpha'], description: 'd', notes: 'n', hidden: false, deleted: false, nonClaude: true, title: 'My item', pendingSessionSince: new Date().toISOString(), pendingSessionKnown: ['s1'] });
const newSess = () => { const now = new Date().toISOString(); return { ...S('newsess', 'New', now), modifiedUtc: now }; };
// An adoption scrolls the board to the session's card, which finds it by a selector.
const freshConverting = (cards, sessions) => { fresh(cards, sessions); h.ctx.CSS = { escape: s => s }; };

for (const view of ['maxId', 'openId']) {
  test(`a scan bringing the session goes in while the item is the card on show (${view})`, () => {
    freshConverting({ item: waitingItem() }, [S('s1', 'One')]);
    h.ev(`${view}='item'`);
    assert.equal(h.ev(`paused()`), true);
    h.ev(`onSessions(${JSON.stringify([S('s1', 'One'), newSess()])})`);
    assert.equal(h.ev(`pending`), null);
    assert.equal(h.ev(`'item' in store.cards`), false);
    assert.equal(h.ev(view), 'newsess');                // still on show, now as the session
    assert.equal(h.ev(`store.cards.newsess.notes`), 'n');
  });
}

test('a card on show still holds a scan that brings no session for it', () => {
  freshConverting({ item: waitingItem(), s1: { bucket: 'b0', tags: [], description: 'x', notes: '', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ev(`maxId='s1'`);                                      // a different card is maximised
  h.ev(`onSessions(${JSON.stringify([S('s1', 'One'), newSess()])})`);
  assert.notEqual(h.ev(`pending`), null);
  assert.equal(h.ev(`'item' in store.cards`), true);
  h.ev(`maxId='item'`);                                    // and with nothing new on disk
  h.ev(`pending=null; onSessions(${JSON.stringify([S('s1', 'One')])})`);
  assert.notEqual(h.ev(`pending`), null);
});

test('a focused editor holds the scan; leaving it lets the conversion in', async () => {
  freshConverting({ item: waitingItem() }, [S('s1', 'One')]);
  h.ev(`maxId='item'; editorFocused=true;`);
  h.ev(`onSessions(${JSON.stringify([S('s1', 'One'), newSess()])})`);
  assert.notEqual(h.ev(`pending`), null);
  assert.equal(h.ev(`'item' in store.cards`), true);
  h.ev(`editorFocused=false; flushPending();`);
  assert.equal(h.ev(`'item' in store.cards`), true);       // not inside the blur itself
  await new Promise(r => setTimeout(r, 5));
  assert.equal(h.ev(`pending`), null);
  assert.equal(h.ev(`maxId`), 'newsess');
});

// ---- B10: card shape repair ----
test('normaliseStore repairs malformed cards instead of letting render throw', () => {
  fresh({ s1: { bucket: 'nope', description: 5, hidden: 1, notes: null }, junk: 'string', arr: [] }, [S('s1', 'One'), S('junk', 'J'), S('arr', 'A')]);
  const c = h.ev(`store.cards.s1`);
  assert.deepEqual([...c.tags], []); assert.equal(c.bucket, 'b0'); assert.equal(c.description, ''); assert.equal(c.notes, ''); assert.equal(c.hidden, true); assert.equal(c.deleted, false);
  assert.equal(h.ev(`'junk' in store.cards || 'arr' in store.cards`), false);
});

test('normaliseStore keeps a status-note line count the divider could have set, drops anything else', () => {
  for (const n of [1, 6, 500]) {
    h.ev(`store.statusNoteLines=${n}; normaliseStore();`);
    assert.equal(h.ev(`statusNoteLines()`), n, String(n));
  }
  for (const n of [0, -3, 1.5, 501, '"6"', 'null', 'true']) {
    h.ev(`store.statusNoteLines=${n}; normaliseStore();`);
    assert.equal(h.ev(`'statusNoteLines' in store`), false, String(n));
    assert.equal(h.ev(`statusNoteLines()`), null, String(n));
  }
});

test('normaliseStore leaves the maximised card wrapping unless its Word wrap box was unticked', () => {
  assert.equal(h.ev(`store.maxCardWordWrap`), true);   // a store from before the box
  for (const [v, want] of [['false', false], ['true', true], ['null', true], ['0', true], ['"false"', true]]) {
    h.ev(`store.maxCardWordWrap=${v}; normaliseStore();`);
    assert.equal(h.ev(`store.maxCardWordWrap`), want, v);
    assert.equal(h.ev(`maxWordWrap()`), want, v);
  }
});

test('the maximised card has a Word wrap box; unticking it saves, and switches the open card in place', () => {
  fresh({}, [S('s1', 'Alpha')]);
  const ov = Object.assign(stubEl(), { style: {}, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'cardMaxOverlay' ? ov : stubEl());
  h.ev(`maxId='s1'; renderCardMax();`);
  assert.match(ov.innerHTML, /^<div class="cardmax">/);
  assert.match(ov.innerHTML, /<input type="checkbox" id="mx-wrap" checked> Word wrap<\/label><button id="mx-close"/);
  // Unticked: the setting, and the open card's class — no re-render.
  const cls = new Set();
  const box = { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } };
  const host = { querySelector: sel => (sel === '.cardmax' ? box : null) };
  h.ctx.host = host;
  h.ev(`setMaxWordWrap(host, false)`);
  assert.equal(h.ev(`store.maxCardWordWrap`), false);
  assert.deepEqual([...cls], ['nowrap']);
  // Every card opens that way from now on.
  h.ev(`renderCardMax();`);
  assert.match(ov.innerHTML, /^<div class="cardmax nowrap">/);
  assert.match(ov.innerHTML, /<input type="checkbox" id="mx-wrap"> Word wrap/);
  h.ev(`setMaxWordWrap(host, true)`);
  assert.equal(h.ev(`store.maxCardWordWrap`), true);
  assert.deepEqual([...cls], []);
});

// ---- P07: haystack cache and one-pass counts ----
test('match uses the cache and card edits invalidate it', () => {
  h.ev(`sessions=[${JSON.stringify(S('s1', 'Alpha title'))}]`);
  assert.equal(h.ev(`match(sessions[0],'alpha')`), true);
  assert.equal(h.ev(`match(sessions[0],'needle')`), false);
  h.ev(`setNotes('s1','the needle is here')`);
  assert.equal(h.ev(`match(sessions[0],'needle')`), true);
  h.ev(`untag('s1','x'); setDesc('s1','')`);
  assert.equal(h.ev(`match(sessions[0],'needle')`), true);
  h.ev(`setNotes('s1','')`);
  assert.equal(h.ev(`match(sessions[0],'needle')`), false);
  assert.equal(h.ev(`match(sessions[0],'zzz|alpha')`), true);
});

test('applySessions refreshes the haystack (titles can change)', () => {
  h.ev(`renderAll=()=>{}; setStatus=()=>{};`);
  h.ev(`applySessions([${JSON.stringify(S('s1', 'Old title'))}])`);
  assert.equal(h.ev(`match(sessions[0],'old')`), true);
  h.ev(`applySessions([${JSON.stringify(S('s1', 'New title'))}])`);
  assert.equal(h.ev(`match(sessions[0],'old')`), false);
  assert.equal(h.ev(`match(sessions[0],'new')`), true);
});

test('dayFilterCounts agrees with a per-button count', () => {
  const now = Date.now();
  const iso = ms => new Date(now - ms).toISOString();
  const list = [S('a', 'A', iso(5 * 60e3)), S('b', 'B', iso(3 * 3600e3)), S('c', 'C', iso(2 * 86400e3)), S('d', 'D', iso(40 * 86400e3)), S('e', 'E', null)];
  h.ev(`sessions=${JSON.stringify(list)}`);
  h.ev(`ensureCard('c').hidden=true`);
  const defs = h.ev(`dayFilterDefs()`);
  const counts = h.j(`[...dayFilterCounts(dayFilterDefs()).entries()]`);
  const expected = h.j(`dayFilterDefs().map(def=>{ const now=Date.now(); let n=0; allItems().forEach(s=>{ const c=cardOf(s.id); if(c.deleted||(c.hidden&&!showHidden)) return; if(itemMatchesDef(s,def,now)) n++; }); return [def.key,n]; })`);
  assert.deepEqual(counts, expected);
  assert.equal(counts.find(([k]) => k === null)[1], 4);   // "All" = everything but the hidden one
  assert.ok(defs.length > 3);
});

test('dayFilterCounts.selected counts the union of the selected windows, the numerator of All (n/total)', () => {
  const now = Date.now();
  const iso = ms => new Date(now - ms).toISOString();
  // 'a' is in both 15m and Today; 'b' is 1–2h old; 'c' is 40 days back; 'e' has no stamp.
  h.ev(`sessions=${JSON.stringify([S('a', 'A', iso(5 * 60e3)), S('b', 'B', iso(90 * 60e3)), S('c', 'C', iso(40 * 86400e3)), S('e', 'E', null)])}`);
  assert.equal(h.ev(`dayFilterCounts(dayFilterDefs()).selected`), 0);   // nothing selected
  h.ev(`dayFilterKeys=new Set(['m15'])`);
  assert.equal(h.ev(`dayFilterCounts(dayFilterDefs()).selected`), 1);
  h.ev(`dayFilterKeys=new Set(['m15','h2'])`);
  assert.equal(h.ev(`dayFilterCounts(dayFilterDefs()).selected`), 2);
  // 'a' sits in both 15m and Today and counts once: the numerator is what the board shows,
  // not 15m + Today. (Which cards Today holds depends on the hour, so compare with the board.)
  h.ev(`dayFilterKeys=new Set(['m15','d0'])`);
  assert.equal(h.ev(`dayFilterCounts(dayFilterDefs()).selected`), h.ev(`sessions.filter(inSelectedDay).length`));
  assert.equal(h.ev(`dayFilterCounts(dayFilterDefs()).get(null)`), 4);   // the denominator is unchanged
});

test('timestamps are cached per object and refresh when the stamp changes', () => {
  const s = S('s1', 'One', '2026-01-01T10:00:00Z');
  h.ev(`sessions=[${JSON.stringify(s)}]`);
  assert.equal(h.ev(`activityMs(sessions[0])`), Date.parse('2026-01-01T10:00:00Z'));
  h.ev(`sessions[0].latestActivityUtc='2026-02-01T10:00:00Z'`);
  assert.equal(h.ev(`activityMs(sessions[0])`), Date.parse('2026-02-01T10:00:00Z'));
  assert.ok(Number.isNaN(h.ev(`editedMs(cardOf('s1'))`)));
  h.ev(`touch('s1')`);
  assert.ok(!Number.isNaN(h.ev(`editedMs(cardOf('s1'))`)));
});

test('runtime cache keys never reach the host', () => {
  fresh({}, [], { bridge: true });
  h.ev(`sessions=[${JSON.stringify(S('s1', 'One'))}]; setNotes('s1','n'); editedMs(cardOf('s1')); flushSave();`);
  const saved = h.posted().find(m => m.type === 'save');
  assert.ok(saved.store.cards.s1.lastEditedUtc);
  assert.ok(!('_edKey' in saved.store.cards.s1) && !('_editedMs' in saved.store.cards.s1));
});

// ---- P08: render skipping ----
test('applySessions skips the render when nothing drawn changed, renders when it did', () => {
  h.ev(`var renders=0; renderAll=()=>{renders++}; setStatus=()=>{}; var ticks=0; tickAges=()=>{ticks++};`);
  const a = S('s1', 'One', '2026-01-01T10:00:00Z'), b = S('s2', 'Two', '2026-01-01T11:00:00Z');
  h.ev(`applySessions(${JSON.stringify([a, b])})`);
  assert.equal(h.ev('renders'), 1);
  h.ev(`applySessions(${JSON.stringify([{ ...a, modifiedUtc: '2026-03-01T00:00:00Z' }, b])})`);   // modifiedUtc only
  assert.equal(h.ev('renders'), 1);
  h.ev(`applySessions(${JSON.stringify([{ ...a, title: 'Renamed' }, b])})`);
  assert.equal(h.ev('renders'), 2);
  h.ev(`applySessions(${JSON.stringify([a])})`);                                                   // removed
  assert.equal(h.ev('renders'), 3);
  h.ev(`applySessions(${JSON.stringify([a, b])})`);                                                // added back
  assert.equal(h.ev('renders'), 4);
  // stamp-only change: full render in claude sort, in-place tick in user sort
  h.ev(`applySessions(${JSON.stringify([{ ...a, latestActivityUtc: '2026-01-01T12:00:00Z' }, b])})`);
  assert.equal(h.ev('renders'), 5);
  h.ev(`store.sortMode='user'; applySessions(${JSON.stringify([{ ...a, latestActivityUtc: '2026-01-01T13:00:00Z' }, b])})`);
  assert.equal(h.ev('renders'), 5);
  assert.equal(h.ev('ticks'), 1);
});

test('a stamp-only change redraws when it moves a card into or out of the day filter', () => {
  h.ev(`var renders=0; renderAll=()=>{renders++}; setStatus=()=>{}; var ticks=0; tickAges=()=>{ticks++}; store.sortMode='user';`);
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const a = S('a', 'A', iso(40 * 86400e3)), b = S('b', 'B', iso(41 * 86400e3));
  h.ev(`applySessions(${JSON.stringify([a, b])})`);
  assert.equal(h.ev('renders'), 1);
  h.ev(`dayFilterKeys=new Set(['older'])`);
  // Still in Older: nothing to move, so the stamps are patched in place.
  h.ev(`applySessions(${JSON.stringify([{ ...a, latestActivityUtc: iso(39 * 86400e3) }, b])})`);
  assert.equal(h.ev('renders'), 1);
  assert.equal(h.ev('ticks'), 1);
  // Picked up again just now: it leaves Older, so the board redraws without it.
  h.ev(`applySessions(${JSON.stringify([{ ...a, latestActivityUtc: iso(60e3) }, b])})`);
  assert.equal(h.ev('renders'), 2);
  // The other way: under 15m, a session resumed just now joins the board.
  h.ev(`dayFilterKeys=new Set(['m15'])`);
  h.ev(`applySessions(${JSON.stringify([{ ...a, latestActivityUtc: iso(30e3) }, { ...b, latestActivityUtc: iso(20e3) }])})`);
  assert.equal(h.ev('renders'), 3);
  assert.equal(h.ev('ticks'), 1);
});

test('a stamp-only patch moves the newest/oldest stamp tints without a redraw', () => {
  h.ev(`var renders=0; renderAll=()=>{renders++}; setStatus=()=>{}; store.sortMode='user';`);
  // One drawn "Claude last timestamp" row for card a, recording what the patch sets.
  // Its text sits in a span of its own, after the running-session icon.
  h.ev(`var text={textContent:''};
        var row={dataset:{actSid:'a'}, cls:new Set(), title:'', textContent:'', querySelector:sel=>sel==='.act-text' ? text : null};
        row.classList={toggle(c,on){ on ? row.cls.add(c) : row.cls.delete(c); }};
        document.querySelectorAll=sel=>sel.startsWith('.card-activity') ? [row] : [];`);
  const a = S('a', 'A', '2026-01-01T10:00:00Z'), b = S('b', 'B', '2026-01-01T11:00:00Z');
  h.ev(`applySessions(${JSON.stringify([a, b])}); computeStaleMarkers();`);
  assert.equal(h.ev('staleActId'), 'a');
  assert.equal(h.ev('freshActId'), 'b');
  h.ev(`applySessions(${JSON.stringify([{ ...a, latestActivityUtc: '2026-01-01T12:00:00Z' }, b])})`);
  assert.equal(h.ev('renders'), 1);
  assert.equal(h.ev('staleActId'), 'b');
  assert.equal(h.ev('freshActId'), 'a');
  assert.deepEqual(h.j('[...row.cls]'), ['fresh']);
  assert.ok(h.ev('row.title').includes('the most recent of the cards showing'));   // then, on a line of its own, that no process holds it
  assert.ok(h.ev('text.textContent').startsWith('Claude last timestamp: '));
  assert.equal(h.ev('row.textContent'), '');                                      // the icon beside it is left alone
});

// ---- B10: Markdown sentinels, esc ----
test('Markdown renders with control characters in the source and code/links intact', () => {
  const html = h.ev(`mdToHtml('a \\u0000 b \\u0001 c \`code_x\` and **bold** https://example.com/p_q')`);
  assert.ok(html.includes('<code>code_x</code>'));
  assert.ok(html.includes('<strong>bold</strong>'));
  assert.ok(html.includes('href="https://example.com/p_q"'));
  assert.ok(!html.includes(' ') && !html.includes('undefined') && !html.includes(''));
  assert.equal(h.ev(`esc(0)`), '0');
  assert.equal(h.ev(`esc(null)`), '');
  assert.equal(h.ev(`esc('<a>&"')`), '&lt;a&gt;&amp;&quot;');
});

// ---- B03: flushSave ----
test('flushSave sends a pending save immediately and reports whether one was pending', () => {
  fresh({}, [], { bridge: true });
  assert.equal(h.ev(`flushSave()`), false);
  h.ev(`save()`);
  assert.deepEqual(h.posted().map(m => m.type), []);
  assert.equal(h.ev(`flushSave()`), true);
  assert.deepEqual(h.posted().map(m => m.type), ['save']);
  assert.equal(h.ev(`flushSave()`), false);
});

// ---- B16: find scope ----
test('findCandidateIds applies the board filters', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B'), S('c', 'C')])}`);
  h.ev(`ensureCard('b').hidden=true; ensureCard('c').deleted=true;`);
  assert.deepEqual(h.j(`findCandidateIds(false, 0, 0)`), ['a']);
  assert.deepEqual(h.j(`findCandidateIds(true, 0, 0)`).sort(), ['a', 'b']);
  h.ev(`store.typeFilter='items'`);
  assert.deepEqual(h.j(`findCandidateIds(true, 0, 0)`), []);
});

test('the Find results offer one search for every session listed, and it lands all their short ids in the box', () => {
  const A = 'aaaa1111-0000-4000-8000-000000000001', B = 'bbbb2222-0000-4000-8000-000000000002';
  h.ev(`sessions=${JSON.stringify([S(A, 'First'), S(B, 'Second')])}`);
  const box = Object.assign(stubEl(), { innerHTML: '' });
  const search = Object.assign(stubEl(), { value: '' });
  const modal = Object.assign(stubEl(), { style: { display: 'flex' } });
  h.ctx.document.getElementById = id => (id === 'findResults' ? box : id === 'search' ? search : id === 'findModal' ? modal : stubEl());
  const results = groups => h.ev(`renderFindResults(${JSON.stringify({ query: 'x', filesSearched: groups.length, totalMatches: groups.length, groups })})`);
  results([
    { id: A, matches: [{ line: 3, col: 1, snippet: 'x marks', role: 'you', timestamp: '2026-01-01T10:00:00Z' }] },
    { id: B, matches: [{ line: 9, col: 4, snippet: 'and x again', role: 'claude', timestamp: '2026-01-01T11:00:00Z' }] },
  ]);
  // The button sits above the first group and carries every session in the list,
  // pipe-joined, so the markup says what the click will do.
  const all = box.innerHTML.match(/data-sid-search-all="([^"]*)"/);
  assert.ok(all, 'no all-sessions button in the results');
  assert.equal(all[1], `${A}|${B}`);
  assert.ok(box.innerHTML.indexOf('data-sid-search-all=') < box.innerHTML.indexOf('class="find-group"'));
  assert.ok(box.innerHTML.includes('Show all 2 sessions on the board'));
  // The per-session glasses are still there underneath, one each.
  assert.deepEqual([...box.innerHTML.matchAll(/data-sid-search="([^"]*)"/g)].map(m => m[1]), [A, B]);

  // Clicking it goes through runSidListSearch: the dialog closes and the box holds
  // the SHORT ids with | between them — the search's OR, the shape "Find all
  // parent/children" writes. A repeat and a blank in the list leave no trace.
  h.ev(`runSidListSearch(${JSON.stringify([A, B, A, ''])})`);
  assert.equal(search.value, 'aaaa1111|bbbb2222');
  assert.equal(modal.style.display, 'none');
  // An empty list is a no-op, not an empty search.
  search.value = 'kept'; modal.style.display = 'flex';
  h.ev(`runSidListSearch([])`);
  assert.equal(search.value, 'kept');
  assert.equal(modal.style.display, 'flex');

  // With one session in the list the label reads singular.
  results([{ id: A, matches: [{ line: 3, col: 1, snippet: 'x' }] }]);
  assert.ok(box.innerHTML.includes('Show this session on the board'));
});

// ---- the Recent filter ----
const inRecent = () => h.j(`allItems().filter(inRecentOpen).map(s=>s.id)`).sort();

test('the Recent filter keeps every card never resumed from the board, items included', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B'), S('c', 'C')])}`);
  h.ev(`Object.assign(ensureCard('i'),{nonClaude:true,title:'Item'})`);
  h.ev(`recordVsCodeOpen('a'); recordVsCodeOpen('b');`);   // <1/> b, <2/> a
  assert.deepEqual(inRecent(), ['a', 'b', 'c', 'i']);       // Off: everything
  h.ev(`store.recentOpenFilter=1`);
  assert.deepEqual(inRecent(), ['b', 'c', 'i']);            // a was resumed, and is outside the window
  h.ev(`recordVsCodeOpen('c')`);
  assert.deepEqual(inRecent(), ['c', 'i']);                 // c is resumed now, so it takes the window like any other
});

test('a parked card sits out the oldest badge and the oldest activity tint, but not the newest', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A', '2026-01-01T08:00:00Z'), S('b', 'B', '2026-01-01T09:00:00Z'), S('c', 'C', '2026-01-01T10:00:00Z')])}`);
  h.ev(`recordVsCodeOpen('a'); recordVsCodeOpen('b'); recordVsCodeOpen('c');`);   // <3/> a, <2/> b, <1/> c
  const marks = () => h.j(`(computeStaleMarkers(), {seq:staleSeq, old:staleActId, new:freshActId})`);
  const park = (id, tag) => h.ev(`Object.assign(ensureCard('${id}'),{tags:['${tag}'],parkedTags:['${tag}']})`);
  assert.deepEqual(marks(), { seq: 3, old: 'a', new: 'c' });
  // Park a, the oldest on both clocks: the badge and the oldest stamp both move to b.
  park('a', 'alpha');
  assert.deepEqual(marks(), { seq: 2, old: 'b', new: 'c' });
  // Park c, the newest: it keeps the newest-stamp blue.
  park('c', 'beta');
  assert.deepEqual(marks(), { seq: 2, old: 'b', new: 'c' });
  // Everything parked: no badge and no stamp takes the oldest tint.
  park('b', 'beta');
  assert.deepEqual(marks(), { seq: 0, old: '', new: 'c' });
  // A tag carried in the parked list but no longer on the card doesn't park it.
  h.ev(`ensureCard('a').tags=[]`);
  assert.deepEqual(marks(), { seq: 3, old: 'a', new: 'c' });
});

test('with the parked filter showing only parked cards, yellow and blue go to the oldest and newest of those', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A', '2026-01-01T08:00:00Z'), S('b', 'B', '2026-01-01T09:00:00Z'), S('c', 'C', '2026-01-01T10:00:00Z'), S('d', 'D', '2026-01-01T11:00:00Z')])}`);
  h.ev(`recordVsCodeOpen('a'); recordVsCodeOpen('b'); recordVsCodeOpen('c'); recordVsCodeOpen('d');`);   // <4/> a, <3/> b, <2/> c, <1/> d
  h.ev(`Object.assign(ensureCard('a'),{tags:['alpha'],parkedTags:['alpha']}); Object.assign(ensureCard('b'),{tags:['alpha'],parkedTags:['alpha'],bucket:'b1'});`);
  const marks = () => h.j(`(computeStaleMarkers(), {seq:staleSeq, bucket:staleSeqBucket, recent:recentSeq, recentBucket:recentSeqBucket, old:staleActId, new:freshActId})`);
  const title = id => h.ev(`titleRowHtml(sessions.find(s=>s.id==='${id}'), false, false)`);
  const btn = id => h.ev(`vscodeBtnHtml(sessions.find(s=>s.id==='${id}'), false)`);
  // Filter off: the parked a and b sit out the yellow, and <1/> d is the blue.
  assert.deepEqual(marks(), { seq: 2, bucket: 'b0', recent: 1, recentBucket: 'b0', old: 'c', new: 'd' });
  assert.match(title('c'), /class="card-title stale"/);
  assert.match(title('d'), /class="card-title recent"/);
  assert.doesNotMatch(btn('d'), /seqlabel recent/);        // <1/> keeps its own .active styling
  assert.match(btn('a'), /parked, so it never takes the colour/);
  // Only parked cards: a and b are all that's showing, so the oldest of them takes
  // the yellow and the newest the blue (badge, title and column title alike).
  h.ev(`parkedFilter=true`);
  assert.deepEqual(marks(), { seq: 4, bucket: 'b0', recent: 3, recentBucket: 'b1', old: 'a', new: 'b' });
  assert.match(title('a'), /class="card-title stale"/);
  assert.match(title('b'), /class="card-title recent"/);
  assert.match(title('b'), /most recently opened of the cards showing/);
  assert.match(btn('a'), /seqlabel stale/);
  assert.match(btn('b'), /seqlabel recent/);
  assert.doesNotMatch(btn('a'), /parked, so it never takes the colour/);
  // Parked cards off the board: back to the usual rules, <1/> blue.
  h.ev(`parkedFilter=false`);
  assert.deepEqual(marks(), { seq: 2, bucket: 'b0', recent: 1, recentBucket: 'b0', old: 'c', new: 'd' });
  // Nothing with a badge showing: no blue anywhere.
  h.ev(`parkedFilter=true; store.vsCodeMru=[];`);
  assert.deepEqual(marks(), { seq: 0, bucket: '', recent: 0, recentBucket: '', old: 'a', new: 'b' });
  assert.doesNotMatch(title('b'), /card-title recent/);
});

test('a session that drops off the end of the resume history stays out of the Recent window', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B')])}; store.recentOpenFilter=5;`);
  h.ev(`recordVsCodeOpen('a'); for(let i=0;i<VSCODE_MRU_MAX;i++) recordVsCodeOpen('x'+i);`);
  assert.equal(h.ev(`vsCodeSeq('a')`), 0);                  // no badge any more...
  assert.deepEqual(inRecent(), ['b']);                      // ...but it was resumed, so it isn't new work
});

test('a session started while the board is open takes <1/> without being clicked, once', () => {
  h.ev(`renderAll=()=>{}; setStatus=()=>{};`);
  const at = t => ({ ...S('x', 'X'), firstActivityUtc: t });
  const old = { ...S('old', 'Old', '2026-01-01T09:00:00Z') };
  // Before the opening state there is nothing to measure against: nothing is taken.
  h.ev(`applySessions(${JSON.stringify([old, { ...at('2026-01-01T12:30:00Z'), id: 'b' }])})`);
  assert.deepEqual(h.j(`store.vsCodeMru`), []);
  h.ev(`newSessionsSince=Date.parse('2026-01-01T12:00:00Z')`);
  // Two started since, in one scan: the newer one ends up <1/>. A file that turned up
  // late with an old first turn, and one with no turn yet, are not taken.
  const list = [old, { ...at('2026-01-01T12:30:00Z'), id: 'b' }, { ...at('2026-01-01T12:10:00Z'), id: 'c' },
    { ...at('2026-01-01T08:00:00Z'), id: 'late' }, { ...at(null), id: 'blank' }];
  h.ev(`applySessions(${JSON.stringify(list)})`);
  assert.deepEqual(h.j(`store.vsCodeMru`), ['b', 'c']);
  // Resuming another demotes them, and the next scan doesn't put them back in front.
  h.ev(`recordVsCodeOpen('old')`);
  h.ev(`applySessions(${JSON.stringify(list)})`);
  assert.deepEqual(h.j(`store.vsCodeMru`), ['old', 'b', 'c']);
  // The blank one gets its first prompt: now it has started, and takes <1/>.
  list[4] = { ...at('2026-01-01T12:40:00Z'), id: 'blank' };
  h.ev(`applySessions(${JSON.stringify(list)})`);
  assert.deepEqual(h.j(`store.vsCodeMru`), ['blank', 'old', 'b', 'c']);
  // A fork of b carries b's first turn, which is after the board opened — but its
  // card says it's a fork, so it waits for its own </> like any other.
  h.ev(`seedForkCard(${JSON.stringify(list[1])}, 'fork')`);
  h.ev(`applySessions(${JSON.stringify([...list, { ...list[1], id: 'fork' }])})`);
  assert.deepEqual(h.j(`store.vsCodeMru`), ['blank', 'old', 'b', 'c']);
});

test('the opening state sets the moment new sessions are measured from', () => {
  fresh({}, [], { bridge: true });
  h.ev(`store=null; newSessionsSince=0; renderAll=()=>{}; setStatus=()=>{}; renderRoots=()=>{};`);
  const before = Date.now();
  h.ctx.chrome.webview.listeners.forEach(fn => fn({ data: { type: 'state', payload: { sessions: [], store: { buckets: [], tags: [], cards: {} } } } }));
  assert.ok(h.ev(`newSessionsSince`) >= before);
});

test('normaliseStore marks what is already in the resume history, so a store from before the flag carries over', () => {
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B')])}; store.vsCodeMru=['a','gone']; normaliseStore();`);
  assert.equal(h.ev(`store.cards.a.vsCodeOpened`), true);
  assert.equal(h.ev(`'gone' in store.cards`), false);       // the flag is not content: no card for a session off disk
  assert.equal(h.ev(`!!cardOf('b').vsCodeOpened`), false);
  h.ev(`store.vsCodeMru=[]; store.recentOpenFilter=5;`);    // a drops off the history later
  assert.deepEqual(inRecent(), ['b']);
});

// ---- E10: tag merge ----
test('renaming a tag onto an existing one merges (askModal auto-confirmed)', async () => {
  h.ev(`askModal=async()=>'Beta'; renderAll=()=>{};`);
  h.ev(`ensureCard('s1').tags=['alpha']; ensureCard('s2').tags=['alpha','beta'];`);
  await h.ev(`renameTag('alpha')`);
  assert.deepEqual(h.j(`store.tags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s1.tags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s2.tags`), ['beta']);
});

// ---- tag bar reordering ----
test('moveTag drops a tag before or after another; undo puts just that tag back', () => {
  h.ev(`renderTagbar=()=>{}; renderAll=()=>{}; store.tags=['a','b','c','d'];`);
  h.ev(`moveTag('a','c',false)`);
  assert.deepEqual(h.j(`store.tags`), ['b', 'c', 'a', 'd']);
  h.ev(`moveTag('d','b',true)`);
  assert.deepEqual(h.j(`store.tags`), ['d', 'b', 'c', 'a']);
  // a tag made in between survives the undo
  h.ev(`store.tags.push('e')`);
  h.ev(`undo()`);
  assert.deepEqual(h.j(`store.tags`), ['b', 'c', 'a', 'd', 'e']);
  // let go where it already sits: no change, nothing pushed to undo
  const n = h.ev(`undoStack.length`);
  h.ev(`moveTag('c','a',true)`);
  h.ev(`moveTag('c','c',false)`);
  assert.deepEqual(h.j(`store.tags`), ['b', 'c', 'a', 'd', 'e']);
  assert.equal(h.ev(`undoStack.length`), n);
});

test("the card's tag list follows the tag bar order", () => {
  h.ev(`renderTagbar=()=>{}; store.tags=['a','b','c']; ensureCard('s1').tags=['b'];`);
  h.ev(`moveTag('c','a',true)`);
  h.ev(`tagListCtx={cardId:'s1', input:{value:''}}`);
  assert.deepEqual(h.j(`tagListRows().map(r=>r.tag)`), ['c', 'a']);
});

// ---- deleting a tag from the bar ----
test('deleting a tag takes it off the bar only: its cards keep it and search still finds them', async () => {
  h.ev(`askModal=async()=>true; renderAll=()=>{}; renderTagbar=()=>{}; renderCards=()=>{};`);
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two')])}; ensureCard('s1').tags=['alpha']; ensureCard('s2').tags=['beta'];`);
  h.ev(`tagFilter.set('alpha', true)`);
  await h.ev(`deleteTag('alpha')`);
  assert.deepEqual(h.j(`store.tags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s1.tags`), ['alpha']);
  assert.equal(h.ev(`tagFilter.has('alpha')`), false);   // its chip is gone, and the chip's filter with it
  assert.deepEqual(h.j(`sessions.filter(s=>match(s,'alpha')).map(s=>s.id)`), ['s1']);
  // the card still carries a tag, so the untagged-only filter still hides it
  h.ev(`taggedFilter=false`);
  assert.equal(h.ev(`passesTagFilter(cardOf('s1'))`), false);
  h.ev(`taggedFilter=null`);
  // making the tag again brings the chip back, already counting the card that kept it
  h.ev(`addCardTag('s2','alpha',true)`);
  assert.deepEqual(h.j(`store.tags`), ['beta', 'alpha']);
  assert.equal(h.ev(`tagCounts().alpha`), 2);
});

// ---- tag counts follow the other filters ----
test('tag counts follow every filter outside the tag bar, and only then drop the chips left at 0', () => {
  const search = stubEl();
  h.ctx.document.getElementById = id => (id === 'search' ? search : stubEl());
  h.ev(`sessions=${JSON.stringify([S('s1', 'Etienne report'), S('s2', 'Other'), S('s3', 'Etienne again')])}`);
  h.ev(`ensureCard('s1').tags=['alpha']; ensureCard('s2').tags=['alpha','beta']; ensureCard('s3').tags=['alpha']; ensureCard('s3').hidden=true;`);
  assert.deepEqual(h.j(`tagCounts()`), { alpha: 2, beta: 1 });
  assert.equal(h.ev(`nonTagFilterActive()`), false);
  assert.equal(h.ev(`tagChipShown('gamma', 0, nonTagFilterActive())`), true);   // nothing else filtering: the 0s stay
  search.value = 'etien';
  assert.deepEqual(h.j(`tagCounts()`), { alpha: 1 });
  assert.equal(h.ev(`nonTagFilterActive()`), true);
  assert.equal(h.ev(`tagChipShown('beta', 0, true)`), false);
  h.ev(`tagFilter.set('beta', false)`);
  assert.equal(h.ev(`tagChipShown('beta', 0, true)`), true);   // a crossed chip stays, so it can be clicked off
  h.ev(`tagFilter.clear()`);
  // hidden cards count while the Hidden panel is open, still through the search
  h.ev(`showHidden=true`);
  assert.deepEqual(h.j(`tagCounts()`), { alpha: 2 });
  // the tagged checkbox narrows nothing
  search.value = '';
  h.ev(`showHidden=false; taggedFilter=false;`);
  assert.deepEqual(h.j(`tagCounts()`), { alpha: 2, beta: 1 });
  assert.equal(h.ev(`tagCountsNarrowed()`), false);
  h.ev(`store.typeFilter='items'`);
  assert.deepEqual(h.j(`tagCounts()`), {});
  assert.equal(h.ev(`nonTagFilterActive()`), true);
});

test('with AND a ticked chip recounts the others as the cards carrying both; with OR it narrows nothing; a cross takes its cards out of either', () => {
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two'), S('s3', 'Three'), S('s4', 'Four')])}`);
  h.ev(`ensureCard('s1').tags=['sharni','waiting']; ensureCard('s2').tags=['sharni','paula']; ensureCard('s3').tags=['waiting','paula']; ensureCard('s4').tags=['kelly'];`);
  const all = { sharni: 2, waiting: 2, paula: 2, kelly: 1 };
  // OR: ticking another chip only adds its cards, so a tick changes no count and keeps the 0s
  h.ev(`tagFilter.set('sharni', true)`);
  assert.deepEqual(h.j(`tagCounts()`), all);
  assert.equal(h.ev(`tagCountsNarrowed()`), false);
  // AND: every other chip counts the cards carrying it and every ticked one
  h.ev(`store.tagFilterMode='and'`);
  assert.deepEqual(h.j(`tagCounts()`), { sharni: 2, waiting: 1, paula: 1 });
  assert.equal(h.ev(`tagCountsNarrowed()`), true);
  h.ev(`tagFilter.set('paula', true)`);
  assert.deepEqual(h.j(`tagCounts()`), { sharni: 1, paula: 1 });
  // crossed, in either mode: its cards leave every other count, and its own count is what ticking it would show
  h.ev(`tagFilter.clear(); tagFilter.set('paula', false)`);
  assert.deepEqual(h.j(`tagCounts()`), { sharni: 1, waiting: 1, paula: 2, kelly: 1 });
  assert.equal(h.ev(`tagCountsNarrowed()`), true);
  h.ev(`store.tagFilterMode='or'`);
  assert.deepEqual(h.j(`tagCounts()`), { sharni: 1, waiting: 1, paula: 2, kelly: 1 });
  assert.equal(h.ev(`tagCountsNarrowed()`), true);
});

test('refreshTagCounts writes each chip its count and hides the 0s only while another filter is on', () => {
  const search = stubEl();
  const chip = t => { const c = stubEl(), n = stubEl(); c.dataset.tag = t; c.querySelector = () => n; c.n = n; return c; };
  const chips = [chip('alpha'), chip('beta')];
  h.ctx.document.getElementById = id => (id === 'search' ? search : stubEl());
  h.ctx.document.querySelectorAll = sel => (sel === '#tagbar .chip' ? chips : []);
  h.ev(`sessions=${JSON.stringify([S('s1', 'Etienne'), S('s2', 'Other')])}; ensureCard('s1').tags=['alpha']; ensureCard('s2').tags=['beta'];`);
  h.ev(`refreshTagCounts()`);
  assert.deepEqual(chips.map(c => [c.n.textContent, c.hidden]), [['(1)', false], ['(1)', false]]);
  search.value = 'etien';
  h.ev(`refreshTagCounts()`);
  assert.deepEqual(chips.map(c => [c.n.textContent, c.hidden]), [['(1)', false], ['(0)', true]]);
});

test('with the ☰ menu\'s Tags at 0 set to Grey, the chips the bar would hide stay on it greyed out instead, in OR and AND alike', () => {
  const search = stubEl();
  const chip = t => {
    const c = stubEl(), n = stubEl(), cls = new Set();
    c.dataset.tag = t; c.querySelector = () => n; c.n = n;
    c.classList = { toggle: (k, on) => (on ? cls.add(k) : cls.delete(k)), contains: k => cls.has(k) };
    return c;
  };
  const chips = [chip('sharni'), chip('waiting'), chip('kelly')];
  const state = () => chips.map(c => [c.dataset.tag, c.n.textContent, c.hidden, c.classList.contains('unmatched')]);
  h.ctx.document.getElementById = id => (id === 'search' ? search : stubEl());
  h.ctx.document.querySelectorAll = sel => (sel === '#tagbar .chip' ? chips : []);
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two')])}; ensureCard('s1').tags=['sharni','waiting']; ensureCard('s2').tags=['kelly'];`);
  assert.equal(h.ev(`store.zeroTagChips`), 'hide');                                 // the default
  h.ev(`store.tagFilterMode='and'; tagFilter.set('sharni', true); refreshTagCounts();`);
  const hidden = [['sharni', '(1)', false, false], ['waiting', '(1)', false, false], ['kelly', '(0)', true, false]];
  assert.deepEqual(state(), hidden);                                               // Hide: kelly leaves the bar, as always
  h.ev(`setZeroTagChips('grey')`);
  const greyed = [['sharni', '(1)', false, false], ['waiting', '(1)', false, false], ['kelly', '(0)', false, true]];
  assert.deepEqual(state(), greyed);                                               // Grey: the same chip, kept and greyed
  h.ev(`store.tagFilterMode='or'; tagFilter.clear(); store.typeFilter='items'; refreshTagCounts();`);
  assert.deepEqual(state().map(c => c.slice(2)), [[false, true], [false, true], [false, true]]);   // OR, another filter at 0 for all: every one greyed
  h.ev(`store.typeFilter='all'; refreshTagCounts();`);
  assert.deepEqual(state().map(c => c.slice(2)), [[false, false], [false, false], [false, false]]); // nothing narrowing: all plain again
  h.ev(`setZeroTagChips('hide'); store.typeFilter='items'; refreshTagCounts();`);
  assert.deepEqual(state().map(c => c.slice(2)), [[true, false], [true, false], [true, false]]);    // and back to hiding
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  assert.match(html, /\.chip\.unmatched\{background:#d3d1ca;\}/);                  // filled grey, text left black
  assert.match(html, /\[data-theme="dark"\] \.chip\.unmatched\{background:#8c8a83;\}/);   // a darker grey in the dark theme
});

test('the Tags at 0 setting is saved, and anything but hide or grey reads back as hide', () => {
  fresh({}, [], { bridge: true });
  h.ev(`setZeroTagChips('grey')`);
  assert.equal(h.ev(`flushSave()`), true);
  assert.equal(h.posted().at(-1).store.zeroTagChips, 'grey');
  h.ev(`setZeroTagChips('sideways')`);
  assert.equal(h.ev(`store.zeroTagChips`), 'hide');
  h.ev(`store.zeroTagChips='weird'; normaliseStore();`);
  assert.equal(h.ev(`store.zeroTagChips`), 'hide');
});

test('a chip whose name the search matches stays on the bar at 0, in any case', () => {
  h.ev(`store.typeFilter='items'`);   // another filter on, so the 0s would otherwise go
  assert.equal(h.ev(`tagChipShown('Standup', 0, true, 'stand')`), true);
  assert.equal(h.ev(`tagChipShown('Standup', 0, true, 'ndu')`), true);
  assert.equal(h.ev(`tagChipShown('Standup', 0, true, 'kelly|stand')`), true);   // a piped search, as the cards read it
  assert.equal(h.ev(`tagChipShown('Standup', 0, true, 'etien')`), false);
  assert.equal(h.ev(`tagChipShown('Standup', 0, true, '')`), false);
  // through the chips themselves: the search box's text is trimmed and lowercased first
  const search = stubEl();
  const chip = t => { const c = stubEl(), n = stubEl(); c.dataset.tag = t; c.querySelector = () => n; return c; };
  const chips = [chip('Standup'), chip('Kelly')];
  h.ctx.document.getElementById = id => (id === 'search' ? search : stubEl());
  h.ctx.document.querySelectorAll = sel => (sel === '#tagbar .chip' ? chips : []);
  search.value = ' STAND ';
  h.ev(`refreshTagCounts()`);
  assert.deepEqual(chips.map(c => c.hidden), [false, true]);
});

test('undoing a tag delete puts it back in its slot, keeps a tag made since, and never doubles one made again', async () => {
  h.ev(`askModal=async()=>true; renderAll=()=>{}; store.tags=['a','b','c'];`);
  await h.ev(`deleteTag('a')`);
  h.ev(`store.tags.push('d')`);
  h.ev(`undo()`);
  assert.deepEqual(h.j(`store.tags`), ['a', 'b', 'c', 'd']);
  await h.ev(`deleteTag('b')`);
  h.ev(`store.tags.push('b')`);   // made again before the undo
  h.ev(`undo()`);
  assert.deepEqual(h.j(`store.tags`), ['a', 'c', 'd', 'b']);
});

test('renaming a tag onto the name of one deleted from the bar leaves each card carrying it once', async () => {
  h.ev(`askModal=async()=>true; renderAll=()=>{};`);
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two')])}; ensureCard('s1').tags=['alpha','beta']; ensureCard('s2').tags=['alpha'];`);
  await h.ev(`deleteTag('beta')`);
  h.ev(`askModal=async()=>'beta'`);
  await h.ev(`renameTag('alpha')`);
  assert.deepEqual(h.j(`store.tags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s1.tags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s2.tags`), ['beta']);
  assert.equal(h.ev(`tagCounts().beta`), 2);
});

// ---- E04: undo ----
test('undo restores a hidden card, a deleted tag and a deleted bucket', () => {
  h.ev(`renderAll=()=>{}; renderTagbar=()=>{}; renderCards=()=>{}; render=()=>{}; renumberStacks=()=>{};`);
  h.ev(`sessions=[${JSON.stringify(S('s1', 'One'))}]; ensureCard('s1').tags=['alpha']; ensureCard('s1').bucket='b1';`);
  h.ev(`hideCard('s1')`);
  assert.equal(h.ev(`store.cards.s1.hidden`), true);
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.s1.hidden`), false);
  h.ev(`askModal=async()=>true;`);
  return h.ev(`deleteTag('alpha')`).then(() => {
    assert.deepEqual(h.j(`store.tags`), ['beta']);
    assert.deepEqual(h.j(`store.cards.s1.tags`), ['alpha']);   // the card keeps it
    h.ev(`undo()`);
    assert.deepEqual(h.j(`store.tags`), ['alpha', 'beta']);
    assert.deepEqual(h.j(`store.cards.s1.tags`), ['alpha']);
    h.ev(`delBucket('b1')`);
    assert.deepEqual(h.j(`store.buckets.map(b=>b.id)`), ['b0']);
    assert.equal(h.ev(`store.cards.s1.bucket`), 'b0');
    h.ev(`undo()`);
    assert.deepEqual(h.j(`store.buckets.map(b=>b.id)`), ['b0', 'b1']);
    assert.equal(h.ev(`store.cards.s1.bucket`), 'b1');
    assert.equal(h.ev(`undoStack.length`), 0);
  });
});

test('a new bucket goes on top of the first column and keeps that column\'s width', () => {
  h.ev(`render=()=>{}; store.buckets[0].width=600;`);
  h.ev(`addBucket()`);
  assert.deepEqual(h.j(`stackGroups().map(g=>g.buckets.map(b=>b.id))`), [['b2', 'b0'], ['b1']]);
  assert.equal(h.ev(`store.buckets[0].name`), 'New bucket');
  assert.equal(h.ev(`bucketWidth(stackGroups()[0].buckets[0])`), 600);
});

test('undo stack is capped and cleared on a state push', () => {
  h.ev(`renderAll=()=>{}; sessions=[${JSON.stringify(S('s1', 'One'))}];`);
  for (let i = 0; i < 25; i++) h.ev(`hideCard('s1'); restoreCard('s1');`);
  assert.equal(h.ev(`undoStack.length`), 20);
  h.ev(`undoStack.length=0`);
  assert.equal(h.ev(`undoStack.length`), 0);
});

// ---- E09 / R05 / R06 ----
test('sortKey honours the tokens mode and fmtTok formats compactly', () => {
  const s1 = { ...S('a', 'A'), usage: { outputTokens: 5000, inputTokens: 1 } }, s2 = S('b', 'B');
  assert.equal(h.ev(`sortKey(${JSON.stringify(s1)},'tokens')`), 5000);
  assert.equal(h.ev(`sortKey(${JSON.stringify(s2)},'tokens')`), 0);
  assert.equal(h.ev(`fmtTok(999)`), '999');
  assert.equal(h.ev(`fmtTok(12345)`), '12.3k');
  assert.equal(h.ev(`fmtTok(2500000)`), '2.5M');
  assert.equal(h.ev(`sumUsage([${JSON.stringify(s1)},${JSON.stringify(s2)}]).outputTokens`), 5000);
  assert.equal(h.ev(`sumUsage([${JSON.stringify(s2)}])`), null);
});

test('date helpers keep their original shapes', () => {
  const iso = '2026-03-04T05:06:07Z';
  const d = new Date(iso), p = n => String(n).padStart(2, '0');
  const dc = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][d.getDay()];
  assert.equal(h.ev(`formatEdited('${iso}')`), `${dc} ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`);
  assert.equal(h.ev(`formatCreated('${iso}')`), `${dc} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`);
  assert.equal(h.ev(`fullTimestamp('${iso}')`), `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
  assert.equal(h.ev(`formatFindTime('${iso}')`), `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
  assert.equal(h.ev(`formatEdited('garbage')`), '');
});

test('message tables name themselves', () => {
  const msg = h.j(`MSG`), push = h.j(`PUSH`);
  for (const [k, v] of Object.entries(msg)) assert.equal(k, v);
  for (const [k, v] of Object.entries(push)) assert.equal(k, v);
  assert.ok('saveTextFile' in msg && 'usage' in push);
});

// ---- E03: span highlighting ----
test('highlightSpans wraps exactly the host-reported spans', () => {
  assert.equal(h.ev(`highlightSpans('abc JOBX def JOBY', [[4,4],[13,4]])`), 'abc <span class="find-hit">JOBX</span> def <span class="find-hit">JOBY</span>');
  assert.equal(h.ev(`highlightSpans('<b>', [[0,3]])`), '<span class="find-hit">&lt;b&gt;</span>');
  assert.equal(h.ev(`highlightSpans('plain', [])`), 'plain');
});

// ---- E02: Markdown export ----
test('reportMarkdown groups by bucket, links sessions and marks unloaded conversations', () => {
  h.ev(`sessions=[${JSON.stringify(S('s1', 'Session One', '2026-01-01T10:00:00Z'))}]; ensureCard('s1').bucket='b1'; ensureCard('s1').tags=['alpha']; ensureCard('s1').description='status'; ensureCard('s1').notes='long notes';`);
  h.ev(`store.cards.item={bucket:'b0',tags:[],description:'',notes:'',hidden:true,deleted:false,nonClaude:true,title:'An item'};`);
  const md = h.ev(`reportMarkdown(allItems())`);
  assert.ok(md.startsWith('# Report — '));
  assert.ok(md.indexOf('## Doing') < md.indexOf('## Hidden/Closed'));
  assert.ok(md.includes('### [Session One](vscode://anthropic.claude-code/open?session=s1)'));
  assert.ok(md.includes('Tags: `alpha`'));
  assert.ok(md.includes('\nstatus\n'));
  assert.ok(md.includes('_(conversation not loaded)_'));
  assert.ok(md.includes('### An item'));
  const card = h.ev(`reportMarkdown([sessions[0]], {fullNotes:true, heading:'Session One'})`);
  assert.ok(card.includes('#### Summary notes') && card.includes('long notes') && !card.includes('conversation not loaded'));
  h.ev(`reportEx.s1={state:'ok', exchanges:[{prompt:'Q?', reply:'A.', replyTimestampUtc:'2026-01-01T10:01:00Z'}]}; reportShown.add('s1');`);
  const withEx = h.ev(`reportMarkdown([sessions[0]])`);
  assert.ok(withEx.includes('**You asked**') && withEx.includes('> Q?') && withEx.includes('A.'));
});

test('reportMarkdown lifts the checklists out of the notes; a card export leaves them in the notes', () => {
  h.ev(`sessions=[${JSON.stringify(S('s1', 'Session One'))}, ${JSON.stringify(S('s2', 'Session Two'))}]; ensureCard('s1').notes='intro\\n- [x] Done thing\\n  - [ ] Nested\\n\\ntext\\n\\n- [ ] Second list';`);
  const md = h.ev(`reportMarkdown(allItems())`);
  assert.ok(md.includes('#### Checklist\n\n- [x] Done thing\n  - [ ] Nested\n\n- [ ] Second list\n'), md);
  assert.equal(md.split('#### Checklist').length, 2);              // the card without one gets none
  assert.ok(!md.includes('intro'));                                 // ...and the rest of the notes stay out
  const card = h.ev(`reportMarkdown([sessions[0]], {fullNotes:true, heading:'Session One'})`);
  assert.ok(!card.includes('#### Checklist') && card.includes('- [x] Done thing'));
});

test('the report’s third copy button adds each card’s checklist under a Checklist point', () => {
  fresh({ s1: { bucket: 'b1', tags: [], description: 'status line', notes: '- [x] Done thing\n  - [ ] Nested\n\n- [ ] Second list', hidden: false, deleted: false },
          s2: { bucket: 'b1', tags: [], description: '', notes: '', hidden: false, deleted: false } },
        [S('s1', 'One', '2026-01-02T10:00:00Z'), S('s2', 'Two', '2026-01-01T10:00:00Z')]);
  h.ev(`openReport()`);
  assert.equal(h.ev(`reportCopyNotesText`), '• Doing\n\t• One\n\t\t• status line\n\t• Two');
  assert.equal(h.ev(`reportCopyChecklistText`),
    '• Doing\n\t• One\n\t\t• status line\n\t\t• Checklist\n\t\t\t• ☑️ Done thing\n\t\t\t\t• ⬜ Nested\n\t\t\t• ⬜ Second list\n\t• Two');
});

test('a report on one session asks for the higher ceiling, and the note names the ceiling it got', () => {
  fresh({}, [S('s1', 'One'), S('s2', 'Two')], { bridge: true });
  h.ctx.CSS = { escape: s => s };                            // folding a section finds it by a selector; the ids here need no escaping
  const reads = () => h.posted().filter(m => m.type === 'getExchanges');

  h.ev(`openReport('s1')`);                                  // opens unfolded, so it reads straight away
  assert.equal(reads().at(-1).oneSession, true);
  h.ev(`onExchanges({id:'s1', found:true, exchanges:[{prompt:'Q', reply:'A'}], omitted:3, maxChars:5000000})`);
  const one = h.ev(`reportExHtml('s1')`);
  assert.ok(one.includes('3 older exchanges not shown — a report shows at most 5,000,000 characters of a session.'), one);

  h.ev(`closeReport(); openReport(); toggleReportEx('s2')`);  // a section among many keeps the low ceiling
  assert.equal(reads().at(-1).oneSession, false);
  h.ev(`onExchanges({id:'s2', found:true, exchanges:[{prompt:'Q', reply:'A'}], omitted:1, maxChars:250000})`);
  const many = h.ev(`reportExHtml('s2')`);
  assert.ok(many.includes('1 older exchange not shown — a report on several sessions shows at most 250,000 characters of each.'), many);
  assert.ok(many.includes('(⋯ → Report on this session) shows far more'), many);
});

// ---- the report footer's chevrons ----
// A report body laid out in content coordinates: every element's rect follows
// scrollTop the way a real one does, and scrollTop clamps to what the content
// (runway included) lets it reach — which is the whole reason the runway exists.
// `null` is an element in a folded section: no box.
function reportNavRig({ items, heads, content, view = 500 }) {
  const TOP = 100, els = {};
  const body = stubEl(), runway = stubEl(), ov = stubEl();
  let top = 0;
  Object.defineProperty(runway, 'offsetHeight', { get: () => parseInt(runway.style.height, 10) || 0 });
  runway.getBoundingClientRect = () => ({ top: TOP + content - top, height: runway.offsetHeight });
  Object.defineProperty(body, 'scrollHeight', { get: () => content + runway.offsetHeight });
  Object.defineProperty(body, 'scrollTop', { get: () => top, set: v => { top = Math.max(0, Math.min(v, body.scrollHeight - view)); } });
  body.clientHeight = view;
  body.getBoundingClientRect = () => ({ top: TOP, bottom: TOP + view, height: view });
  const at = y => { const e = stubEl(); e.getBoundingClientRect = () => (y === null ? { top: 0, height: 0 } : { top: TOP + y - top, height: 18 }); return e; };
  const all = { '.rep-item': items.map(at), '.rep-xhead': heads.map(at) };
  body.querySelectorAll = sel => all[sel] || [];
  body.querySelector = sel => (sel === '.rep-runway' ? runway : stubEl());
  ov.querySelector = sel => (sel === '.report-body' ? body : stubEl());
  h.ctx.document.getElementById = id => (id === 'reportOverlay' ? ov : (els[id] ??= stubEl()));
  h.ctx.getComputedStyle = () => ({ paddingTop: '12px' });
  return { body, runway, els, heads: all['.rep-xhead'], top: el => el.getBoundingClientRect().top - TOP };
}

test('the report’s single chevrons step one showing exchange at a time and land it at the top — the last one too', () => {
  const r = reportNavRig({ items: [12, 900], heads: [60, 400, null, 700, 950, 1850], content: 2000 });
  const x = d => h.ev(`stepReportExchange(${d})`), at = () => r.body.scrollTop;
  h.ev(`updateReportNav()`);
  assert.equal(r.els['rep-xprev'].disabled, true);    // nothing above the top
  assert.equal(r.els['rep-xnext'].disabled, false);
  x(1); assert.equal(at(), 54);                       // its heading 6px under the edge, "You asked" below it
  x(1); assert.equal(at(), 394);
  x(1); assert.equal(at(), 694);                      // the folded section's heading is no stop
  x(-1); assert.equal(at(), 394);
  x(1); x(1); assert.equal(at(), 944);                // straight on into the next session
  // Too near the end for the body to scroll it up on its own: the runway makes the room.
  x(1); assert.equal(at(), 1844);
  assert.equal(r.runway.style.height, '344px');
  assert.equal(r.top(r.heads[5]), 6);
  assert.equal(r.els['rep-xnext'].disabled, true);
  x(1); assert.equal(at(), 1844);
  // A press that needs no runway takes it away again.
  x(-1); assert.equal(at(), 944);
  assert.equal(r.runway.style.height, '0px');
});

test('the report’s double chevrons step one session — its own top first — and end at the report’s top and bottom', () => {
  const r = reportNavRig({ items: [12, 900], heads: [60, 950], content: 2000 });
  const s = d => h.ev(`stepReportSession(${d})`), at = () => r.body.scrollTop;
  h.ev(`updateReportNav()`);
  assert.equal(r.els['rep-sprev'].disabled, true);
  assert.equal(r.els['rep-snext'].disabled, false);
  s(1); assert.equal(at(), 888);                      // the second title where the first sat, 12px down
  s(1); assert.equal(at(), 1500);                     // past the last one: the bottom
  assert.equal(r.runway.style.height, '0px');         // ...of the content itself, no runway
  assert.equal(r.els['rep-snext'].disabled, true);
  s(-1); assert.equal(at(), 888);
  r.body.scrollTop = 1000;                            // partway down the second session
  s(-1); assert.equal(at(), 888);                     // its own top first
  s(-1); assert.equal(at(), 0);
  assert.equal(r.els['rep-sprev'].disabled, true);
});

test('the report’s runway folds away once it is scrolled up out of view', () => {
  const r = reportNavRig({ items: [12], heads: [60, 1850], content: 2000 });
  h.ev(`stepReportExchange(1); stepReportExchange(1)`);
  assert.equal(r.runway.style.height, '344px');
  r.body.scrollTop = 1700; h.ev(`onReportScroll()`);
  assert.equal(r.runway.style.height, '344px');       // still showing: leave it
  r.body.scrollTop = 1400; h.ev(`onReportScroll()`);
  assert.equal(r.runway.style.height, '0px');
  assert.equal(r.body.scrollTop, 1400);               // it was below the view, so nothing moved
});

test('on a report of one session the double chevrons are its top and bottom', () => {
  fresh({}, [S('s1', 'One', '2026-01-02T10:00:00Z'), S('s2', 'Two')]);
  const ov = stubEl();
  h.ctx.document.getElementById = id => (id === 'reportOverlay' ? ov : stubEl());
  h.ctx.CSS = { escape: s => s };
  h.ev(`openReport()`);
  assert.match(ov.innerHTML, /id="rep-sprev"[^>]*title="Previous session/);
  assert.match(ov.innerHTML, /id="rep-snext"[^>]*title="Next session/);
  h.ev(`openReport('s1')`);
  assert.match(ov.innerHTML, /id="rep-sprev"[^>]*title="Top of the session"/);
  assert.match(ov.innerHTML, /id="rep-snext"[^>]*title="Bottom of the session"/);
});

// ---- tag combo: the list on an untouched card ----
test('tagListRows offers every tag for a session with no store entry yet', () => {
  fresh({}, [S('s1', 'Session One')]);
  h.ev(`tagListCtx={cardId:'s1', input:{value:''}}`);
  assert.equal(h.ev(`JSON.stringify(tagListRows().map(r=>r.tag))`), '["alpha","beta"]');
  assert.equal(h.ev(`Object.keys(store.cards).length`), 0);   // reading the list creates nothing
  h.ev(`ensureCard('s1').tags=['alpha']`);
  assert.equal(h.ev(`JSON.stringify(tagListRows().map(r=>r.tag))`), '["beta"]');
});

// ---- images lifted out of a transcript ----
// The board is handed a file path and has to draw a picture from it: imgSrc is the
// whole of that translation, and the only thing standing between a path typed into
// a note and the rest of the disk.
const IMG_ROOT = 'file:///C:/Users/x/AppData/Roaming/ClaudeSessionOrganiser/Images/';
function withImages() { h.ev(`imagesRoot=${JSON.stringify(IMG_ROOT)}; imagesBase='https://img.local/';`); }

test('imgSrc maps a cached file URI onto the image host and refuses anything else', () => {
  withImages();
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT + 's1/ab12.png')})`), 'https://img.local/s1/ab12.png');
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT.toUpperCase() + 's1/ab12.PNG')})`), 'https://img.local/s1/ab12.PNG');
  // outside the cache, an unknown extension, a traversal, a web address
  assert.equal(h.ev(`imgSrc('file:///C:/Windows/System32/config/SAM.png')`), null);
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT + 's1/ab12.bin')})`), null);
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT + '../../secrets.png')})`), null);
  assert.equal(h.ev(`imgSrc('https://example.com/x.png')`), null);
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT)})`), null);
  // demo mode: no host, no cache, nothing to draw
  h.ev(`imagesRoot=''; imagesBase='';`);
  assert.equal(h.ev(`imgSrc(${JSON.stringify(IMG_ROOT + 's1/ab12.png')})`), null);
});

test('imgFilePath gives Explorer back a Windows path', () => {
  assert.equal(h.ev(`imgFilePath('file:///C:/tmp/a%20b/x.png')`), 'C:\\tmp\\a b\\x.png');
  assert.equal(h.ev(`imgFilePath('file://server/share/x.png')`), '\\\\server\\share\\x.png');
  assert.equal(h.ev(`imgFilePath('https://example.com/x.png')`), '');
});

test('Markdown renders a cached image as a picture and leaves any other one alone', () => {
  withImages();
  const html = h.ev(`mdToHtml('before ![image 1](${IMG_ROOT}s1/ab12.png) after')`);
  assert.ok(html.includes('<img class="md-img"'), html);
  assert.ok(html.includes('src="https://img.local/s1/ab12.png"'), html);
  assert.ok(html.includes('alt="image 1"'), html);
  assert.ok(html.includes('data-path="C:\\Users\\x\\AppData\\Roaming\\ClaudeSessionOrganiser\\Images\\s1\\ab12.png"'), html);
  assert.ok(html.includes('before') && html.includes('after'));
  // An image the board can't resolve is not invented into an <img>.
  assert.ok(!h.ev(`mdToHtml('![shot](file:///D:/elsewhere/x.png)')`).includes('<img'));
  assert.ok(!h.ev(`mdToHtml('![shot](https://example.com/x.png)')`).includes('<img'));
});

test('an image src is not chewed up by the emphasis passes', () => {
  withImages();
  const html = h.ev(`mdToHtml('![a_b](${IMG_ROOT}s1/a_b_c.png)')`);
  assert.ok(html.includes('src="https://img.local/s1/a_b_c.png"'), html);
  assert.ok(!html.includes('<em>'), html);
});

test('the report prompt shows its screenshots and still linkifies the text around them', () => {
  withImages();
  const html = h.ev(`promptHtml('see C:\\\\build\\\\x.sql and https://example.com\\n\\n![image 1](${IMG_ROOT}s1/ab12.png) ![image 2](${IMG_ROOT}s1/cd34.png)')`);
  assert.equal((html.match(/<img /g) || []).length, 2, html);
  assert.ok(html.includes('href="https://example.com"'), html);
  assert.ok(html.includes('data-path="C:\\build\\x.sql"'), html);
  // A prompt with no images is what it always was.
  assert.equal(h.ev(`promptHtml('plain text')`), h.ev(`linkify(esc('plain text'))`));
  // Markdown in a prompt is still not rendered — only the image references are.
  assert.ok(!h.ev(`promptHtml('# not a heading **not bold**')`).includes('<strong>'));
});

// The full-size view's overlay and picture, as far as its code can tell: an element
// it writes its innerHTML into, a window of vw×vh, and a picture the thumbnail has
// already loaded (or, with `complete: false`, one still on its way — its load and
// error handlers land in img.on). The default sizes make the fitted scale exactly ½:
// 2000×1000 into 1000×800 once the 28px margin is off each side.
function imgViewDom({ nw = 2000, nh = 1000, vw = 1056, vh = 856, complete = true } = {}) {
  const img = Object.assign(stubEl(), { tagName: 'IMG', complete, naturalWidth: complete ? nw : 0, naturalHeight: complete ? nh : 0, isConnected: true, on: {} });
  img.addEventListener = (type, fn) => { img.on[type] = fn; };
  const cap = stubEl();
  const cls = new Set();
  const ov = Object.assign(stubEl(), { clientWidth: vw, clientHeight: vh, style: { display: 'none' } });
  ov.classList = { add: c => cls.add(c), remove: (...cs) => cs.forEach(c => cls.delete(c)), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) };
  ov.querySelector = sel => (sel === 'img' ? img : sel === '.img-cap' ? cap : null);
  h.ctx.document.getElementById = id => (id === 'imgOverlay' ? ov : stubEl());
  h.ev(`openImgView('https://img.local/s1/ab12.png','image 1')`);
  return { ov, img, cap, cls };
}
const imgV = () => h.j('imgView');
// A mouse event as the view's handlers read one: the left button, the first click
// of its sequence.
const mouse = (target, x, y, extra = {}) => ({ button: 0, buttons: 1, detail: 1, clientX: x, clientY: y, target, type: 'mousedown', preventDefault() {}, ...extra });
const imgPressAt = (target, x, y, extra) => h.ev('onImgPress')(mouse(target, x, y, extra));
const imgMoveTo = (target, x, y, extra) => h.ev('onImgDrag')(mouse(target, x, y, { type: 'mousemove', ...extra }));
const imgReleaseAt = (target, x, y) => h.ev('onImgRelease')(mouse(target, x, y, { type: 'mouseup', buttons: 0 }));
const imgClick = (target, x, y) => { imgPressAt(target, x, y); imgReleaseAt(target, x, y); };
const imgDblClick = (target, x, y) => h.ev('onImgDblClick')({ target, clientX: x, clientY: y, preventDefault() {} });

test('the full-size image view opens fitted and centred, and closes', () => {
  withImages();
  const { ov, img, cap } = imgViewDom();
  assert.equal(h.ev(`imgViewOpen`), true);
  assert.equal(ov.style.display, 'block');
  assert.ok(ov.innerHTML.includes('src="https://img.local/s1/ab12.png"'));
  assert.ok(ov.innerHTML.includes('draggable="false"'));
  assert.deepEqual([imgV().scale, imgV().fitted], [0.5, true]);
  assert.deepEqual([img.style.width, img.style.height, img.style.transform, img.style.visibility], ['1000px', '500px', 'translate(28px,178px)', 'visible']);
  assert.equal(cap.textContent, 'image 1 — 50% · scroll to zoom, double-click for full resolution · click outside it, or press Escape, to close');
  h.ev(`closeImgView()`);
  assert.equal(h.ev(`imgViewOpen`), false);
  assert.equal(ov.style.display, 'none');
  assert.equal(ov.innerHTML, '');
  assert.equal(h.ev(`imgView`), null);
});

test('a picture still loading is placed when it arrives, and one that never does says so', () => {
  withImages();
  const { img } = imgViewDom({ complete: false });
  assert.equal(img.style.visibility, undefined);          // hidden by the stylesheet until it's placed
  Object.assign(img, { complete: true, naturalWidth: 2000, naturalHeight: 1000 });
  img.on.load();
  assert.equal(imgV().scale, 0.5);
  assert.equal(img.style.visibility, 'visible');
  const gone = imgViewDom({ complete: false });
  gone.img.on.error();
  assert.equal(gone.cap.textContent, "image 1 — couldn't be loaded · click anywhere, or press Escape, to close");
  imgClick(gone.ov, 500, 400);
  assert.equal(h.ev('imgViewOpen'), false);
});

test('the image view never blows a small picture up, and its 100% is one screen pixel to a pixel', () => {
  assert.equal(h.ev('imgFitScale(2000, 1000, 1056, 856)'), 0.5);
  assert.equal(h.ev('imgFitScale(160, 90, 1056, 856)'), 1);
  assert.equal(h.ev('imgFullScale()'), 1);
  h.ctx.devicePixelRatio = 1.5;                           // 150% display scaling, or 125% with the board at 120%
  assert.equal(h.ev('imgFullScale()'), 1 / 1.5);
  // Centred on an axis the picture fits; held at the edges on one it doesn't.
  assert.equal(h.ev('imgClampAxis(0, 500, 856)'), 178);
  assert.equal(h.ev('imgClampAxis(100, 2000, 1056)'), 0);
  assert.equal(h.ev('imgClampAxis(-5000, 2000, 1056)'), -944);
  // The wheel's limits, and its stops: a step past either lands on it, the nearer
  // one first, and exactly — not a hair off, which a notch back out would be.
  assert.equal(h.ev('imgWheelScale(8, -100, 0, 0.5, 1)'), 8);
  assert.equal(h.ev('imgWheelScale(0.5, 100, 0, 0.5, 1)'), 0.5);
  assert.equal(h.ev('imgWheelScale(0.9, -300, 0, 0.5, 1)'), 1);
  assert.equal(h.ev('imgWheelScale(1, 300, 0, 0.6, 0.8)'), 0.8);
  assert.equal(h.ev('imgWheelScale(1.2, 100, 0, 0.5, 1)'), 1);
  // Three lines of a line-mode wheel are a notch, near enough.
  assert.ok(Math.abs(h.ev('imgWheelScale(2, -3, 1, 0.5, 1)') - 2.4) < 0.01);
});

test('the wheel zooms the image view about the pointer, stopping on full resolution and on fitted', () => {
  withImages();
  const { img, cap } = imgViewDom();
  let taken = 0;
  const wheel = (dy, extra = {}) => h.ev('onImgWheel')({ deltaY: dy, deltaMode: 0, clientX: 300, clientY: 300, target: img, preventDefault: () => taken++, ...extra });
  // The point under the pointer: (300-28)/0.5 = 544 pixels into the picture.
  const under = () => (300 - imgV().x) / imgV().scale;
  const scales = [];
  for (let i = 0; i < 4; i++) {
    wheel(-100);
    scales.push(+imgV().scale.toFixed(4));
    assert.ok(Math.abs(under() - 544) < 1e-9, `drifted to ${under()}`);
  }
  // Twenty per cent a notch, and the fourth, which would pass 100%, stops on it.
  assert.deepEqual(scales, [0.6, 0.72, 0.864, 1]);
  assert.equal(cap.textContent, 'image 1 — 100% · scroll to zoom, drag to move, double-click to fit · click outside it, or press Escape, to close');
  // Ctrl+wheel is the picture's zoom too, and never the board's: every wheel is taken.
  wheel(-100, { ctrlKey: true });
  assert.equal(+imgV().scale.toFixed(4), 1.2);
  assert.equal(taken, 5);
  for (let i = 0; i < 30; i++) wheel(-100);
  assert.equal(imgV().scale, 8);
  // All the way back out lands on fitted, centred again.
  for (let i = 0; i < 30; i++) wheel(100);
  assert.deepEqual([imgV().scale, imgV().fitted, img.style.transform], [0.5, true, 'translate(28px,178px)']);
});

test('a double-click on the picture goes to full resolution where it was clicked, and back to fitted', () => {
  withImages();
  h.ctx.devicePixelRatio = 1.25;                          // full resolution is 0.8 CSS pixels a pixel
  const { ov, img, cap } = imgViewDom();
  // Not before a click has begun in the view: that's a double-click on the
  // thumbnail finishing, and it only opened the view.
  imgDblClick(img, 428, 328);
  assert.equal(imgV().scale, 0.5);
  imgClick(img, 428, 328);
  imgDblClick(img, 428, 328);
  // (428-28)/0.5 = 800 pixels across stays under the pointer; the picture is 800
  // high now, which fits the 856 of the window, so that axis centres.
  assert.deepEqual([imgV().scale, imgV().x, imgV().y, imgV().fitted], [0.8, -212, 28, false]);
  assert.equal(img.style.transform, 'translate(-212px,28px)');
  assert.ok(cap.textContent.startsWith('image 1 — 100% · '), cap.textContent);
  // On the backdrop it's nothing (the first click of it would have closed the view).
  imgDblClick(ov, 20, 20);
  assert.equal(imgV().scale, 0.8);
  imgDblClick(img, 100, 100);
  assert.deepEqual([imgV().scale, imgV().x, imgV().y, imgV().fitted], [0.5, 28, 178, true]);
});

test('zoomed past the window the picture drags, and only a click on the backdrop closes the view', () => {
  withImages();
  const { ov, img, cls } = imgViewDom();
  assert.equal(cls.has('img-pannable'), false);
  // Fitted, it has nowhere to go.
  imgPressAt(img, 500, 400); imgMoveTo(img, 400, 300); imgReleaseAt(img, 400, 300);
  assert.deepEqual([imgV().x, imgV().y], [28, 178]);
  imgClick(img, 528, 428);
  imgDblClick(img, 528, 428);
  assert.deepEqual([imgV().scale, imgV().x, imgV().y], [1, -472, -72]);
  assert.equal(cls.has('img-pannable'), true);
  imgPressAt(img, 500, 500);
  assert.equal(cls.has('img-panning'), true);
  imgMoveTo(img, 400, 450);
  assert.deepEqual([imgV().x, imgV().y], [-572, -122]);
  // Never so far that a gap opens at an edge.
  imgMoveTo(img, -2000, 2000);
  assert.deepEqual([imgV().x, imgV().y], [-944, 0]);
  // Let go outside the picture: still a drag, not a click on the backdrop.
  imgReleaseAt(ov, -2000, 2000);
  assert.equal(cls.has('img-panning'), false);
  assert.equal(h.ev('imgViewOpen'), true);
  // A button let go where the page never heard of it ends the drag at the next move.
  imgPressAt(img, 500, 500);
  imgMoveTo(img, 600, 500, { buttons: 0 });
  imgMoveTo(img, 700, 500);
  assert.deepEqual([imgV().x, h.ev('imgPress')], [-944, null]);
  // A drag that wanders across the backdrop, and the second press of a
  // double-click, aren't a click on it either.
  imgPressAt(ov, 10, 10); imgMoveTo(ov, 30, 10); imgReleaseAt(ov, 30, 10);
  imgPressAt(ov, 10, 10, { detail: 2 }); imgReleaseAt(ov, 10, 10);
  assert.equal(h.ev('imgViewOpen'), true);
  // A plain click is, with a pixel or two of wobble allowed.
  imgPressAt(ov, 10, 10); imgMoveTo(ov, 12, 11); imgReleaseAt(ov, 12, 11);
  assert.equal(h.ev('imgViewOpen'), false);
});

// ---- pictures pasted or dropped into the summary notes ----
// A textarea, as far as the paste and drop code can tell: a value, a selection, and
// an `input` event that does what the field's own handler does — save the notes.
function fakeTextarea(value, onInput) {
  const t = Object.assign(stubEl(), { value, selectionStart: value.length, selectionEnd: value.length, isConnected: true, tagName: 'TEXTAREA' });
  t.setSelectionRange = (a, b) => { t.selectionStart = a; t.selectionEnd = b; };
  t.dispatchEvent = () => { if (onInput) onInput(t.value); return true; };
  t.matches = sel => /textarea/.test(sel);
  return t;
}
// One open card whose summary notes are being edited, a bridge, and a FileReader
// that hands back each file's canned base64 — enough to drive a paste or a drop
// from the event to the host's answer. Returns the notes editor.
function pasteBoard(notes) {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes, hidden: false, deleted: false } }, [S('s1', 'One')], { bridge: true });
  withImages();
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  h.ctx.FileReader = class { readAsDataURL(f) { this.result = 'data:' + f.type + ';base64,' + (f.b64 || 'QUJD'); setTimeout(() => this.onload(), 0); } };
  h.ctx.CSS = { escape: s => s };
  const ed = fakeTextarea(notes, v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  h.ctx.document.getElementById = id => (id === 'ed-notes' ? ed : stubEl());
  h.ev(`openId='s1'; cardEditing.notes='s1'; maxId=null;`);
  return ed;
}
const tick = () => new Promise(r => setTimeout(r, 5));
const savesSent = () => h.posted().filter(m => m.type === 'saveImage');
const fileSavesSent = () => h.posted().filter(m => m.type === 'saveFile');
const PDF = (extra = {}) => ({ type: 'application/pdf', size: 3, name: 'spec.pdf', ...extra });
const PNG = (extra = {}) => ({ type: 'image/png', size: 3, name: 'image.png', ...extra });
const pasteEv = (files, text = '') => ({ clipboardData: { files, items: [], getData: t => (t === 'text/plain' ? text : '') }, prevented: false, preventDefault() { this.prevented = true; } });
// The status line, readable; and its self-clearing timer stopped, so it doesn't
// hold the test run open for the seconds it would otherwise wait.
function statusLine() {
  const el = Object.assign(stubEl(), { classList: { toggle() {}, remove() {}, add() {}, contains: () => false } });
  const gid = h.ctx.document.getElementById;
  h.ctx.document.getElementById = id => (id === 'status' ? el : gid(id));
  return el;
}
const stopNotice = () => h.ev('clearTimeout(noticeTimer); noticeTimer=null;');

test('clipboardImages keeps the pictures the board can draw, and nothing else', () => {
  const pick = dt => h.ev('clipboardImages')(dt).length;
  assert.equal(pick({ files: [PNG(), { type: 'image/svg+xml' }, { type: 'application/pdf' }], items: [] }), 1);
  // A source that only offers the picture through `items`.
  const item = { kind: 'file', type: 'image/jpeg', getAsFile: () => ({ type: 'image/jpeg', size: 5 }) };
  assert.equal(pick({ files: [], items: [item, { kind: 'string', type: 'text/plain' }] }), 1);
  assert.equal(pick({ files: [], items: [] }), 0);
  assert.equal(pick(null), 0);
});

test('a pasted screenshot goes in at the caret as a placeholder, then as the reference the host hands back', async () => {
  const ed = pasteBoard('Before  after');
  ed.selectionStart = ed.selectionEnd = 7;
  const ev = pasteEv([PNG({ b64: 'AAAA' })]);
  h.ev('onNotesPaste')(ev, 's1', ed);
  assert.equal(ev.prevented, true);
  assert.match(ed.value, /^Before !\[Saving image…\]\(#saving-[^)]+\) after$/);
  assert.equal(h.ev('store.cards.s1.notes'), ed.value);            // saved as it went in
  await tick();
  const sent = savesSent().at(-1);
  assert.deepEqual([sent.id, sent.mediaType, sent.base64], ['s1', 'image/png', 'AAAA']);
  // Typing carries on in front of it while it saves: the placeholder, not an
  // offset, is what marks the spot.
  ed.value = 'X' + ed.value; h.ev(`setNotes('s1', ${JSON.stringify(ed.value)})`);
  h.ev('onImageSaved')({ token: sent.token, id: 's1', ok: true, uri: IMG_ROOT + 's1/ab12.png' });
  assert.equal(ed.value, `XBefore ![image](${IMG_ROOT}s1/ab12.png) after`);
  assert.equal(h.ev('store.cards.s1.notes'), ed.value);
  assert.equal(h.ev('imgJobs.size'), 0);
  // ...and what went in is exactly what the Preview draws.
  assert.ok(h.ev(`mdToHtml(store.cards.s1.notes)`).includes('src="https://img.local/s1/ab12.png"'));
});

test('a picture that will not save comes back out of the notes, and the status line says why', async () => {
  const ed = pasteBoard('Notes');
  const status = statusLine();
  h.ev('onNotesPaste')(pasteEv([PNG()]), 's1', ed);
  await tick();
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, id: 's1', ok: false, uri: null, error: 'it is over 32 MB' });
  assert.equal(ed.value, 'Notes');
  assert.equal(h.ev('store.cards.s1.notes'), 'Notes');
  assert.equal(status.textContent, "Couldn't save the image — it is over 32 MB.");
  stopNotice();
});

test('a placeholder deleted while its picture saved stays deleted', async () => {
  const ed = pasteBoard('');
  h.ev('onNotesPaste')(pasteEv([PNG()]), 's1', ed);
  await tick();
  ed.value = 'never mind'; h.ev(`setNotes('s1', 'never mind')`);
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, ok: true, uri: IMG_ROOT + 's1/ab12.png' });
  assert.equal(ed.value, 'never mind');
  assert.equal(h.ev('store.cards.s1.notes'), 'never mind');
});

test('an answer that arrives after the editor has closed goes straight into the card', async () => {
  const ed = pasteBoard('x');
  h.ev('onNotesPaste')(pasteEv([PNG()]), 's1', ed);
  await tick();
  h.ev(`cardEditing.notes=null`);                                  // clicked away: the editor put itself away
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, ok: true, uri: IMG_ROOT + 's1/ab12.png' });
  assert.equal(h.ev('store.cards.s1.notes'), `x![image](${IMG_ROOT}s1/ab12.png)`);
});

test('a paste that is both text and a picture asks which, and each answer does what it says', async () => {
  const clip = () => pasteEv([PNG()], 'A\tB');
  const answer = a => h.ev(`var asked=null; askModal = o => { asked = o; return Promise.resolve(${JSON.stringify(a)}); };`);

  let ed = pasteBoard('[]'); ed.selectionStart = ed.selectionEnd = 1;
  answer(true);
  await h.ev('onNotesPaste')(clip(), 's1', ed);
  assert.deepEqual(h.j('[asked.okLabel, asked.altLabel]'), ['Paste text', 'Paste image']);
  assert.equal(ed.value, '[A\tB]');                                // Enter: what a plain paste would have done
  assert.equal(savesSent().length, 0);

  ed = pasteBoard('[]'); ed.selectionStart = ed.selectionEnd = 1;
  answer('alt');
  await h.ev('onNotesPaste')(clip(), 's1', ed);
  assert.match(ed.value, /^\[!\[Saving image…\]\(#saving-[^)]+\)\]$/);
  await tick();
  assert.equal(savesSent().length, 1);
  h.ev('onImageSaved')({ token: savesSent()[0].token, ok: true, uri: IMG_ROOT + 's1/cd34.png' });
  assert.equal(ed.value, `[![image](${IMG_ROOT}s1/cd34.png)]`);

  ed = pasteBoard('[]'); ed.selectionStart = ed.selectionEnd = 1;
  answer(null);
  await h.ev('onNotesPaste')(clip(), 's1', ed);
  assert.equal(ed.value, '[]');
  assert.equal(savesSent().length, 0);
});

test('the open card editor the question closed comes back, and the paste lands where it was made', async () => {
  const ed = pasteBoard('[]'); ed.selectionStart = ed.selectionEnd = 1;
  // The dialog takes the focus, and an open card's editor puts itself away on blur;
  // the editor that comes back is a new element.
  const ed2 = fakeTextarea('[]', v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  let focused = false; ed2.focus = () => { focused = true; };
  h.ctx.document.getElementById = id => (id === 'ed-notes' ? (ed.isConnected ? ed : ed2) : stubEl());
  h.ctx.blurNotes = () => { ed.isConnected = false; };
  h.ev(`askModal = o => { cardEditing.notes = null; blurNotes(); return Promise.resolve(true); };`);
  await h.ev('onNotesPaste')(pasteEv([PNG()], 'A\tB'), 's1', ed);
  assert.equal(h.ev('cardEditing.notes'), 's1');
  assert.equal(focused, true);
  assert.equal(ed2.value, '[A\tB]');
  assert.equal(h.ev('store.cards.s1.notes'), '[A\tB]');
});

test('in demo mode a paste is left to the browser — there is nowhere to save a picture', () => {
  fresh({}, [S('s1', 'One')]);
  const ev = pasteEv([PNG()]);
  h.ev('onNotesPaste')(ev, 's1', fakeTextarea(''));
  assert.equal(ev.prevented, false);
});

test('files dropped on the read-only notes go at the end on a line of their own — a picture as itself, anything else as a link', async () => {
  pasteBoard('Some notes');
  h.ev(`cardEditing.notes=null`);                                  // the notes are showing read-only
  const status = statusLine();
  h.ev('dropNoteFiles')('s1', [PNG({ name: 'diagram [v2].png' }), PDF({ b64: 'UERG' })], null);
  // One insert, one spot: the file's placeholder names it.
  assert.match(h.ev('store.cards.s1.notes'), /^Some notes\n\n!\[Saving image…\]\(#saving-[^)]+\)\n\[Saving spec\.pdf…\]\(#saving-[^)]+\)$/);
  await tick();
  const img = savesSent().at(-1), doc = fileSavesSent().at(-1);
  assert.equal(savesSent().length, 1);
  // The document goes by its name, and with no media type to be judged by.
  assert.deepEqual([doc.id, doc.name, doc.base64, 'mediaType' in doc], ['s1', 'spec.pdf', 'UERG', false]);
  h.ev('onImageSaved')({ token: doc.token, ok: true, uri: IMG_ROOT + 's1/0123456789abcdef/spec.pdf' });
  h.ev('onImageSaved')({ token: img.token, ok: true, uri: IMG_ROOT + 's1/ef56.png' });
  // A dropped picture keeps its name as the alt text, brackets taken out; a document
  // keeps it as the link's text.
  assert.equal(h.ev('store.cards.s1.notes'),
    `Some notes\n\n![diagram v2.png](${IMG_ROOT}s1/ef56.png)\n[spec.pdf](${IMG_ROOT}s1/0123456789abcdef/spec.pdf)`);
  assert.equal(status.textContent, '');                            // nothing was left out

  h.ev('dropNoteFiles')('s1', [PDF({ size: 40 * 1024 * 1024, name: 'huge.zip' })], null);
  assert.equal(status.textContent, 'Too big for the notes (over 32 MB): huge.zip');
  assert.equal(fileSavesSent().length, 1);
  stopNotice();
});

test('a dropped file that will not save comes back out, and the status line names it', async () => {
  const ed = pasteBoard('Notes');
  const status = statusLine();
  h.ev('dropNoteFiles')('s1', [PDF({ name: 'a [draft].docx' })], { el: ed, start: 5, end: 5 });
  assert.match(ed.value, /^Notes\[Saving a draft\.docx…\]\(#saving-[^)]+\)$/);
  await tick();
  h.ev('onImageSaved')({ token: fileSavesSent().at(-1).token, ok: false, uri: null, error: 'it arrived garbled' });
  assert.equal(ed.value, 'Notes');
  assert.equal(status.textContent, "Couldn't save a draft.docx — it arrived garbled.");
  stopNotice();
});

test('a folder dropped with the files is left out, and said so', () => {
  const entry = isDirectory => ({ kind: 'file', webkitGetAsEntry: () => ({ isDirectory }) });
  const r = h.ev('droppedFiles')({ files: [{ name: 'a.txt' }, { name: 'Stuff' }, { name: 'b.txt' }], items: [entry(false), entry(true), entry(false)] });
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { files: [{ name: 'a.txt' }, { name: 'b.txt' }], folders: 1 });
  // With no entries to go by, everything that came is taken for a file.
  assert.equal(h.ev('droppedFiles')({ files: [{ name: 'a.txt' }] }).folders, 0);
  assert.equal(h.ev('droppedFiles')(null).files.length, 0);

  pasteBoard('');
  const status = statusLine();
  h.ev('dropNoteFiles')('s1', [], null, 1);
  assert.equal(status.textContent, 'Left out a folder — drop the files in it instead.');
  h.ev('dropNoteFiles')('s1', [], null, 2);
  assert.equal(status.textContent, 'Left out 2 folders — drop the files in them instead.');
  assert.equal(h.ev('store.cards.s1.notes'), '');
  stopNotice();
});

test('a link to a dropped file renders as a path that Ctrl+clicks to Explorer, its name left alone', () => {
  const uri = IMG_ROOT + 's1/0123456789abcdef/__init__%20copy.py';
  const html = h.ev(`mdToHtml(${JSON.stringify('See [__init__ copy.py](' + uri + ') here')})`);
  assert.ok(html.includes(`data-path="${uri}"`), html);
  assert.ok(html.includes('>__init__ copy.py</a>'), html);
  assert.ok(!html.includes('<strong>'), html);                    // a file name is not prose
  assert.ok(!html.includes('href='), html);                        // nothing for the WebView to navigate to
  assert.ok(html.startsWith('<p>See ') && html.endsWith(' here</p>'), html);
  // A web link is still a web link.
  assert.ok(h.ev(`mdToHtml('[site](https://example.com/x)')`).includes('href="https://example.com/x"'));
  // The card's plain-text face finds the same file between the parentheses.
  const plain = h.ev(`linkify(esc(${JSON.stringify('[spec.pdf](' + uri + ')')}))`);
  assert.ok(plain.includes(`data-path="${uri}"`), plain);
  assert.ok(plain.endsWith('</a>)'), plain);
});

test('the notes take a file drag, outlined while it is over them, and a drop into an editor goes in at its caret', async () => {
  const ed = pasteBoard('0123');
  ed.selectionStart = ed.selectionEnd = 2;
  const panel = Object.assign(stubEl(), { handlers: {}, lit: false, matches: () => false, querySelector: sel => (sel === 'textarea' ? ed : null) });
  panel.addEventListener = (t, fn) => { panel.handlers[t] = fn; };
  panel.classList = { toggle: (c, on) => { if (c === 'img-drop') panel.lit = on; }, add() {}, remove() {}, contains: () => false };
  h.ev('wireNotesDrop')(panel, 's1');
  const drag = (files = [], types = ['Files']) => ({ dataTransfer: { types, files, dropEffect: 'none' }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } });

  let e = drag(); panel.handlers.dragenter(e);
  assert.ok(e.prevented && e.stopped, 'taken here, not by the column or the refuser');
  assert.equal(e.dataTransfer.dropEffect, 'copy');
  assert.equal(panel.lit, true);
  e = drag(); panel.handlers.dragover(e); assert.ok(e.prevented);
  panel.handlers.dragleave(drag()); assert.equal(panel.lit, false);
  // Text dragged in isn't the notes' to take — it's left to the browser.
  e = drag([], ['text/plain']); panel.handlers.dragover(e); assert.equal(e.prevented, false);

  panel.handlers.dragenter(drag());
  panel.handlers.drop(drag([PNG({ name: 'shot.png' })]));
  assert.equal(panel.lit, false);
  assert.match(ed.value, /^01!\[Saving image…\]\(#saving-[^)]+\)23$/);
  await tick();
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, ok: true, uri: IMG_ROOT + 's1/aa11.png' });
  assert.equal(ed.value, `01![shot.png](${IMG_ROOT}s1/aa11.png)23`);
});

test('a drag from outside that nothing took is refused, so WebView2 never opens it in a window of its own', () => {
  const refuse = h.ev('refuseExternalDrop');
  const drag = (types, target = stubEl(), taken = false) => ({ dataTransfer: { types, dropEffect: 'copy' }, target, defaultPrevented: taken, prevented: false, preventDefault() { this.prevented = true; } });
  const field = Object.assign(stubEl(), { closest: sel => (/textarea/.test(sel) ? field : null) });

  let e = drag(['Files']); refuse(e);
  assert.equal(e.prevented, true);
  assert.equal(e.dataTransfer.dropEffect, 'none');
  e = drag(['Files'], field); refuse(e);                           // files only go into the summary notes
  assert.equal(e.prevented, true);
  e = drag(['text/uri-list', 'text/plain']); refuse(e);            // a link would be followed
  assert.equal(e.prevented, true);
  e = drag(['text/plain'], field); refuse(e);                      // text into a text field: the browser's
  assert.equal(e.prevented, false);
  e = drag(['Files'], stubEl(), true); refuse(e);                  // a notes field took it already
  assert.equal(e.dataTransfer.dropEffect, 'copy');
  h.ev('dragging=true');                                           // our own card drag
  e = drag(['id']); refuse(e);
  assert.equal(e.prevented, false);
});

test('the pointer only turns to "working" once a save has taken long enough to notice', async () => {
  const ed = pasteBoard('');
  const cls = new Set();
  h.ctx.document.documentElement = Object.assign(stubEl(), { classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle() {} } });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // Answered at once: no flicker.
  h.ev('onNotesPaste')(pasteEv([PNG()]), 's1', ed);
  await tick();
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, ok: true, uri: IMG_ROOT + 's1/q1.png' });
  await wait(250);
  assert.equal(cls.has('img-busy'), false);
  // Slow: it turns, and turns back with the answer.
  h.ev('onNotesPaste')(pasteEv([PNG()]), 's1', ed);
  await wait(250);
  assert.equal(cls.has('img-busy'), true);
  h.ev('onImageSaved')({ token: savesSent().at(-1).token, ok: true, uri: IMG_ROOT + 's1/q2.png' });
  assert.equal(cls.has('img-busy'), false);
});

test('the ask dialog can offer a second answer, and Enter presses whichever button has the focus', async () => {
  const els = {};
  const el = id => (els[id] ||= Object.assign(stubEl(), { id, tagName: 'BUTTON', style: {}, click() { if (this.onclick) this.onclick(); } }));
  h.ctx.document.getElementById = el;
  el('askModal').contains = x => Object.values(els).includes(x);
  const enter = () => el('askModal').onkeydown({ key: 'Enter', shiftKey: false, stopPropagation() {}, preventDefault() {} });

  let p = h.ev('askModal')({ title: 'T', okLabel: 'Paste text', altLabel: 'Paste image' });
  assert.equal(el('askAlt').style.display, '');
  assert.equal(el('askAlt').textContent, 'Paste image');
  el('askAlt').onclick();
  assert.equal(await p, 'alt');

  p = h.ev('askModal')({ title: 'T', altLabel: 'Other' });
  h.ctx.document.activeElement = el('askAlt');
  enter();
  assert.equal(await p, 'alt');

  p = h.ev('askModal')({ title: 'T', altLabel: 'Other' });
  h.ctx.document.activeElement = stubEl();
  enter();
  assert.equal(await p, true);

  // Without an altLabel the second button stays out of sight.
  p = h.ev('askModal')({ title: 'T' });
  assert.equal(el('askAlt').style.display, 'none');
  el('askCancel').onclick();
  assert.equal(await p, null);
});

// ---- oldest/newest "Claude last timestamp" highlight ----
test('the oldest and newest activity stamps on screen are marked, and only of the cards drawn', () => {
  const list = [S('a', 'A', '2026-01-01T10:00:00Z'), S('b', 'B', '2026-03-01T10:00:00Z'), S('c', 'C', '2026-02-01T10:00:00Z')];
  h.ev(`sessions=${JSON.stringify(list)}`);
  h.ev(`computeStaleMarkers()`);
  assert.equal(h.ev(`staleActId`), 'a');
  assert.equal(h.ev(`freshActId`), 'b');
  // The oldest wins when one card is both ends of the range.
  h.ev(`sessions=[${JSON.stringify(S('a', 'A'))}]; computeStaleMarkers();`);
  assert.equal(h.ev(`staleActId`), 'a');
  assert.equal(h.ev(`freshActId`), 'a');
  assert.ok(h.ev(`actRowHtml(sessions[0])`).includes('card-activity stale'));
  // Hide the oldest and the mark moves to the oldest still drawn; a collapsed
  // bucket takes its cards out of the running the same way.
  h.ev(`sessions=${JSON.stringify(list)}`);
  h.ev(`ensureCard('a').hidden=true; computeStaleMarkers();`);
  assert.equal(h.ev(`staleActId`), 'c');
  h.ev(`ensureCard('c').bucket='b1'; store.buckets[1].collapsed=true; computeStaleMarkers();`);
  assert.equal(h.ev(`staleActId`), 'b');
  assert.equal(h.ev(`freshActId`), 'b');
  // A non-Claude item and a session with no stamp never win either end.
  h.ev(`store.cards.item1={bucket:'b0',tags:[],nonClaude:true,title:'Item'}; sessions=[${JSON.stringify(S('z', 'Z', null))}]; computeStaleMarkers();`);
  assert.equal(h.ev(`staleActId`), '');
  assert.equal(h.ev(`freshActId`), '');
});

// ---- parked tags ----
test('a card with a parked tag sits out the coloured <n/> badge, and its column title with it', () => {
  h.ev(`renderCards=()=>{};`);
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B'), S('c', 'C')])}; store.vsCodeMru=['a','b','c'];`);
  h.ev(`ensureCard('c').tags=['alpha','beta']; ensureCard('c').bucket='b1'; ensureCard('b').tags=['alpha'];`);
  h.ev(`computeStaleMarkers()`);
  assert.equal(h.ev(`staleSeq`), 3);
  assert.equal(h.ev(`staleSeqBucket`), 'b1');
  // Park one of c's tags: the colour passes to b, the next furthest back, and the column tint goes with it.
  h.ev(`store.cards.c.lastEditedUtc='2026-01-01T00:00:00.000Z'; toggleParkedTag('c','beta'); computeStaleMarkers();`);
  assert.deepEqual(h.j(`store.cards.c.parkedTags`), ['beta']);
  assert.equal(h.ev(`staleSeq`), 2);
  assert.equal(h.ev(`staleSeqBucket`), 'b0');
  assert.equal(h.ev(`store.cards.c.lastEditedUtc`), '2026-01-01T00:00:00.000Z');   // not an edit
  assert.doesNotMatch(h.ev(`vscodeBtnHtml(sessions[2], false)`), /seqlabel stale/);
  assert.match(h.ev(`vscodeBtnHtml(sessions[2], false)`), /parked/);
  assert.match(h.ev(`cardChipHtml(store.cards.c,'beta',false)`), /class="chip parked"/);
  assert.doesNotMatch(h.ev(`cardChipHtml(store.cards.c,'alpha',false)`), /class="chip parked"/);
  // Any number of cards can be parked; the colour keeps moving to the next one back.
  h.ev(`toggleParkedTag('b','alpha'); computeStaleMarkers();`);
  assert.equal(h.ev(`staleSeq`), 1);
  // The same right-click unparks, and an empty list leaves the card altogether.
  h.ev(`toggleParkedTag('c','beta'); computeStaleMarkers();`);
  assert.equal(h.ev(`'parkedTags' in store.cards.c`), false);
  assert.equal(h.ev(`staleSeq`), 3);
  // A tag the card doesn't carry can't be parked, and asking makes no card for it.
  h.ev(`toggleParkedTag('a','alpha')`);
  assert.equal(h.ev(`'a' in store.cards`), false);
});

test('a parked tag goes where its tag goes: renamed, merged, untagged (and undone), or hand-edited away', async () => {
  h.ev(`renderAll=()=>{}; renderTagbar=()=>{}; renderCards=()=>{}; render=()=>{}; renumberStacks=()=>{};`);
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two')])}; ensureCard('s1').tags=['alpha','beta']; ensureCard('s2').tags=['alpha','beta'];`);
  h.ev(`toggleParkedTag('s1','alpha'); toggleParkedTag('s2','alpha'); toggleParkedTag('s2','beta');`);
  h.ev(`askModal=async()=>'gamma'`);
  await h.ev(`renameTag('alpha')`);
  assert.deepEqual(h.j(`store.cards.s1.parkedTags`), ['gamma']);
  assert.deepEqual(h.j(`store.cards.s2.parkedTags`), ['gamma', 'beta']);
  h.ev(`askModal=async()=>'Beta'`);                       // onto an existing tag: a merge
  await h.ev(`renameTag('gamma')`);
  assert.deepEqual(h.j(`store.cards.s1.parkedTags`), ['beta']);
  assert.deepEqual(h.j(`store.cards.s2.parkedTags`), ['beta']);
  h.ev(`untag('s2','beta')`);
  assert.equal(h.ev(`'parkedTags' in store.cards.s2`), false);
  h.ev(`undo()`);
  assert.deepEqual(h.j(`store.cards.s2.parkedTags`), ['beta']);
  // A hand-edited list keeps only the card's own tags, once each; nothing left, no list.
  h.ev(`store.cards.s1.parkedTags=['beta','beta','zeta',7]; store.cards.s2.parkedTags=null; normaliseStore();`);
  assert.deepEqual(h.j(`store.cards.s1.parkedTags`), ['beta']);
  assert.equal(h.ev(`'parkedTags' in store.cards.s2`), false);
});

test('the parked checkbox cycles off → only parked cards → no parked cards → off, and Clear / Reapply carry it', () => {
  h.ev(`render=()=>{}; renderHidden=()=>{};`);
  h.ev(`sessions=${JSON.stringify([S('a', 'A'), S('b', 'B'), S('c', 'C')])}; ensureCard('a').tags=['alpha']; ensureCard('b').tags=['alpha'];`);
  h.ev(`toggleParkedTag('a','alpha')`);
  const shown = () => h.j(`sessions.filter(s=>passesViewFilters(s,cardOf(s.id))).map(s=>s.id)`);
  assert.deepEqual(shown(), ['a', 'b', 'c']);
  assert.equal(h.ev(`anyFilterActive()`), false);
  h.ev(`cycleParkedFilter()`);
  assert.deepEqual(shown(), ['a']);
  assert.equal(h.ev(`anyFilterActive()`), true);
  h.ev(`cycleParkedFilter()`);
  assert.deepEqual(shown(), ['b', 'c']);
  // Parking a card takes it out of the filter straight away (the board holds it,
  // dashed, until a click away: see the kept-card tests).
  h.ev(`toggleParkedTag('b','alpha')`);
  assert.deepEqual(shown(), ['c']);
  assert.match(h.ev(`describeFilters(snapshotFilters())`), /no parked cards/);
  h.ev(`clearAllFilters()`);
  assert.equal(h.ev(`parkedFilter`), null);
  assert.deepEqual(shown(), ['a', 'b', 'c']);
  h.ev(`clearAllFilters()`);                               // now "Reapply filters"
  assert.equal(h.ev(`parkedFilter`), false);
  h.ev(`cycleParkedFilter()`);
  assert.equal(h.ev(`parkedFilter`), null);
});

test('the double chevron leaves its bucket the only one open in its stack, and touches no other column', () => {
  h.ev(`store.buckets=[{id:'b0',name:'Backlog',stack:0,collapsed:false},{id:'b1',name:'Doing',stack:0,collapsed:false},
    {id:'b2',name:'Waiting',stack:0,collapsed:true},{id:'b3',name:'Done',stack:1,collapsed:false}]`);
  const collapsed = () => h.j(`store.buckets.map(b=>b.collapsed)`);
  // On an open bucket it collapses the others and keeps this one open.
  h.ev(`soloInStack('b0')`);
  assert.deepEqual(collapsed(), [false, true, true, false]);
  // Again changes nothing: it never collapses the bucket it's on.
  h.ev(`soloInStack('b0')`);
  assert.deepEqual(collapsed(), [false, true, true, false]);
  // On a collapsed bucket it opens that one and collapses the rest.
  h.ev(`soloInStack('b2')`);
  assert.deepEqual(collapsed(), [true, true, false, false]);
  // The single chevron still leaves the stack-mates alone.
  h.ev(`toggleCollapse('b0'); toggleCollapse('b1')`);
  assert.deepEqual(collapsed(), [false, false, false, false]);
});

// ---- the branches & worktrees report ----
// A tree with every field the board's code reaches for, so a test only has to
// name the part it is about.
const TREE = o => Object.assign({
  path:'', name:'', committedBranches:[], createdBranches:[], commitShas:{}, commitDates:{},
  branchCreated:{}, repoRoot:null, isWorktree:false, live:true, records:1,
}, o);
const WT = (name, branch, extra={}) => TREE(Object.assign({
  path:'C:\\build\\_wt\\'+name, name, repoRoot:'C:\\build\\MyApp.Api', isWorktree:true,
  committedBranches:[branch], commitDates:{[branch]:'2026-09-20T09:00:00Z'},
}, extra));
const CLONE = extra => TREE(Object.assign({
  path:'C:\\build\\MyApp.Api', name:'MyApp.Api', repoRoot:'C:\\build\\MyApp.Api',
}, extra));

function branchBoard(){
  h = load();
  h.ev(`store=${JSON.stringify({
    buckets:[{id:'b0',name:'Doing',stack:0},{id:'b1',name:'Done',stack:1},{id:'b2',name:'Icebox',stack:2,collapsed:true}],
    tags:[], cards:{}, autoRefresh:true })}`);
  const list=[
    S('s1','Fix sideways thumbnails','2026-09-20T10:00:00Z',[
      WT('api-412','fix/api-412-rotation'),
      CLONE({committedBranches:['main'], commitDates:{main:'2026-09-19T09:00:00Z'}}),
    ]),
    S('s2','Upload retry','2026-09-21T10:00:00Z',[
      WT('upload-retry','fix/upload-retry'),
      TREE({path:'C:\\build\\_wt\\gone', name:'gone', repoRoot:null, isWorktree:true, live:false,
            committedBranches:['fix/orphan']}),
    ]),
    S('s3','Committed nothing anywhere','2026-09-22T10:00:00Z',[
      TREE({path:'C:\\build\\Other', name:'Other', repoRoot:'C:\\build\\Other'}),
    ]),
    S('s4','Tucked in the icebox','2026-09-18T10:00:00Z',[ WT('ice','feat/ice') ]),
    S('s5','Closed weeks ago','2026-09-17T10:00:00Z',[ WT('old','feat/old') ]),
  ];
  h.ev(`sessions=${JSON.stringify(list)}; normaliseStore();`);
  h.ev(`ensureCard('s2').bucket='b1'; ensureCard('s4').bucket='b2'; ensureCard('s5').hidden=true;`);
}
// The script below its header. The header explains `branch -d`, `worktree remove`
// and `--force` in prose, so anything counting commands has to look past it.
const scriptBody = sc => sc.slice(sc.indexOf('# ---- '));
const groupShape = () => h.j(`branchReportGroups().map(g=>({name:g.name, cards:g.items.map(i=>i.session.title), rows:g.items.map(i=>i.rows.map(r=>r.branch))}))`);

test('the branches report groups by bucket in board order, and drops what the board is not drawing', () => {
  branchBoard();
  const g = groupShape();
  assert.deepEqual(g.map(x=>x.name), ['Doing','Done']);
  // s3 claims no branch anywhere, so it contributes nothing; s4 sits in a
  // collapsed bucket, which draws no cards at all; s5 is hidden and the panel
  // is shut.
  assert.deepEqual(g[0].cards, ['Fix sideways thumbnails']);
  assert.deepEqual(g[1].cards, ['Upload retry']);
  assert.equal(h.ev(`branchReportCollapsedOut()`), 1);
  // Newest row first within a card — the order the card's own branch list uses.
  assert.deepEqual(g[0].rows[0], ['fix/api-412-rotation','main']);
  // Open the Hidden panel and the hidden card joins, under its own heading, last.
  h.ev(`showHidden=true`);
  const withHidden = groupShape();
  assert.deepEqual(withHidden.map(x=>x.name), ['Doing','Done','Hidden/Closed']);
  assert.deepEqual(withHidden[2].cards, ['Closed weeks ago']);
});

test('the branches report copy text is a dot-point outline: bucket, card, then its rows', () => {
  branchBoard();
  const txt = h.ev(`buildBranchCopy(branchReportGroups())`).split('\n');
  assert.equal(txt[0], '\u2022 Doing');
  assert.equal(txt[1], '\t\u2022 Fix sideways thumbnails');
  assert.equal(txt[2], '\t\t\u2022 fix/api-412-rotation \u2014 worktree api-412 (MyApp.Api)');
  assert.equal(txt[3], '\t\t\u2022 main \u2014 main clone (MyApp.Api)');
  assert.equal(txt[4], '\u2022 Done');
  // A tree that has left the disk still earns a line — it says so instead.
  assert.ok(txt.some(l=>l.includes('fix/orphan') && l.includes('removed from disk')));
});

test('the branches delete script puts worktrees first, names the card above every line, and disarms a trunk', () => {
  branchBoard();
  const sc = h.ev(`buildBranchScript(branchReportGroups())`);
  const lines = sc.split('\n');
  assert.ok(lines[0].startsWith('# Delete script \u2014 branches & worktrees, '));
  assert.ok(sc.includes('# 2 worktrees and 3 branches, from 2 cards in 2 buckets.'));
  // Every command in it is the form git can still refuse, and the header says how
  // to force each one \u2014 the same bargain the buttons make.
  assert.ok(sc.includes('# Every line is the SAFE form, so git can still say no:'));
  assert.ok(sc.includes('Swap in -D'));
  assert.ok(sc.includes('--force to lose them'));
  assert.ok(sc.includes('switch --detach'));
  assert.ok(sc.includes('worktree prune'));
  assert.ok(sc.indexOf('# ---- worktrees ----') < sc.indexOf('# ---- branches ----'));
  const body = scriptBody(sc);
  assert.ok(body.indexOf('worktree remove') < body.indexOf('branch -d'));
  // Every command sits directly under a comment naming its card and its bucket.
  let cmds = 0;
  lines.forEach((l,i)=>{
    if(!/^#? ?git /.test(l)) return;
    cmds++;
    assert.match(lines[i-1], /^# .+ \u2014 (Doing|Done)/);
  });
  assert.equal(cmds, 5);
  assert.ok(sc.includes('# Fix sideways thumbnails \u2014 Doing\ngit -C "C:\\build\\MyApp.Api" worktree remove "C:\\build\\_wt\\api-412"'));
  // main earns a row like any other, but never an armed line.
  assert.ok(sc.includes('trunk branch \u2014 left disarmed on purpose'));
  assert.ok(sc.includes('\n# git -C "C:\\build\\MyApp.Api" branch -d "main"'));
  // The removed worktree and the branch inside it can't be addressed, so they are
  // counted in the header rather than quietly dropped.
  assert.ok(sc.includes('1 worktree already off disk'));
  assert.ok(sc.includes('1 branch row whose clone could not be resolved'));
  assert.ok(!sc.includes('fix/orphan'));
  // Nothing to delete means no script, which is what disables the button.
  assert.equal(h.ev(`buildBranchScript([])`), '');
});

test('two cards on one branch produce one delete line, with both cards named above it', () => {
  h = load();
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  // The same worktree and branch under two sessions — and one of them created the
  // branch back in the clone, which is still the same branch to delete.
  const shared = WT('shared','feat/shared');
  const clone = CLONE({createdBranches:['feat/shared'], branchCreated:{'feat/shared':'2026-09-19T08:00:00Z'}});
  h.ev(`sessions=${JSON.stringify([S('a','Card A','2026-09-20T10:00:00Z',[shared]), S('b','Card B','2026-09-21T10:00:00Z',[shared, clone])])}; normaliseStore();`);
  const full = h.ev(`buildBranchScript(branchReportGroups())`);
  const sc = scriptBody(full);
  assert.equal(sc.split('worktree remove').length-1, 1);
  assert.equal(sc.split('branch -d').length-1, 1);
  assert.ok(sc.includes('# Card B \u2014 Doing  ;  Card A \u2014 Doing'));
  assert.ok(full.includes('# 1 worktree and 1 branch, from 2 cards in 1 bucket.'));
});

test('the branches report renders into its own overlay, pauses the board, and puts itself away', () => {
  branchBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  assert.equal(h.ev(`branchReportOpen`), true);
  assert.equal(ov.style.display, 'flex');
  assert.ok(ov.innerHTML.includes('Branches &amp; worktrees'));
  assert.ok(ov.innerHTML.includes('id="brep-copy"') && ov.innerHTML.includes('id="brep-copyscript"'));
  assert.ok(ov.innerHTML.includes('>Doing<') && ov.innerHTML.includes('>Done<'));
  assert.ok(ov.innerHTML.includes('fix/api-412-rotation'));
  assert.ok(ov.innerHTML.includes('worktree: api-412'));
  assert.ok(ov.innerHTML.includes('not a worktree — the main clone'));
  // A collapsed bucket keeping a card out is said out loud, so a short list never
  // reads as a wrong one.
  assert.ok(ov.innerHTML.includes('1 card left out by a collapsed bucket'));
  // Both copy buttons were handed something, and the board stands down while the
  // snapshot is up.
  assert.ok(h.ev(`branchCopyText`).length > 0);
  assert.ok(h.ev(`branchScriptText`).length > 0);
  assert.equal(h.ev(`paused()`), true);
  h.ev(`closeBranchReport()`);
  assert.equal(h.ev(`branchReportOpen`), false);
  assert.equal(ov.style.display, 'none');
  assert.equal(ov.innerHTML, '');
});

// A board holding one live worktree, two that have left the disk, and a detached
// HEAD \u2014 everything the head's toggle and the branch click have to tell apart.
function goneBoard(){
  h = load({ bridge: true });
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  const list=[
    S('s1','Sideways thumbnails','2026-09-20T10:00:00Z',[
      WT('live-one','fix/live',{commitShas:{'fix/live':'abc1234'}}),
      WT('gone-one','fix/gone',{live:false}),
      CLONE({committedBranches:[''], commitDates:{'':'2026-09-15T09:00:00Z'}}),
    ]),
    S('s2','Every tree already pruned','2026-09-21T10:00:00Z',[ WT('gone-two','fix/also-gone',{live:false}) ]),
  ];
  h.ev(`sessions=${JSON.stringify(list)}; normaliseStore();`);
}

test('hiding what is gone from disk drops the rows, the cards and the buckets left empty \u2014 copy text and script with them', () => {
  goneBoard();
  const all = h.j(`branchReportGroups().map(g=>g.items.map(i=>i.rows.map(r=>[r.branch, r.live])))`);
  assert.equal(h.ev(`branchGoneCount(branchReportGroups())`), 2);
  assert.equal(all.flat(2).length, 4);
  // The filter copies rather than edits: the unfiltered list is still countable
  // afterwards, which is what the head's "(2)" is drawn from.
  const kept = h.j(`branchDropGone(branchReportGroups()).map(g=>({cards:g.items.map(i=>i.session.title), rows:g.items.map(i=>i.rows.map(r=>r.branch))}))`);
  assert.equal(h.ev(`branchGoneCount(branchReportGroups())`), 2);
  // s2's only tree is gone, so the card goes with it.
  assert.deepEqual(kept.map(g=>g.cards), [['Sideways thumbnails']]);
  assert.deepEqual(kept[0].rows, [['fix/live','']]);
  // Both copy buttons follow the toggle, because they are built from the same list.
  h.ev(`store.branchReportHideGone=true`);
  const copy = h.ev(`buildBranchCopy(branchDropGone(branchReportGroups()))`);
  assert.ok(copy.includes('fix/live') && !copy.includes('fix/gone') && !copy.includes('fix/also-gone'));
  assert.ok(!copy.includes('Every tree already pruned'));
  const sc = h.ev(`buildBranchScript(branchDropGone(branchReportGroups()))`);
  assert.equal(scriptBody(sc).split('worktree remove').length-1, 1);
  // The header stops owning up to the worktrees it can no longer see, because
  // they are not in the list any more — but the live clone's detached-HEAD row
  // still is, and still can't be turned into a command, so that one stays.
  assert.ok(!sc.includes('already off disk'));
  assert.ok(sc.includes('# Left out: 1 row on a detached HEAD'));
});

test('the branches report head carries the toggle, counts what it is hiding, and remembers it', () => {
  goneBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  assert.ok(ov.innerHTML.includes('id="brep-hidegone"'));
  assert.ok(!ov.innerHTML.includes('id="brep-hidegone" checked'));
  // The count beside the toggle is of the FULL list, so it still says what is
  // being hidden once it is hidden.
  assert.ok(ov.innerHTML.includes('<span class="brep-count">(2)</span>'));
  assert.ok(h.ev(`branchCopyText`).includes('fix/also-gone'));
  h.ev(`setBranchHideGone(true)`);
  assert.equal(h.ev(`store.branchReportHideGone`), true);
  assert.ok(ov.innerHTML.includes('id="brep-hidegone" checked'));
  assert.ok(ov.innerHTML.includes('<span class="brep-count">(2)</span>'));
  assert.ok(ov.innerHTML.includes('2 rows gone from disk, hidden'));
  assert.ok(!ov.innerHTML.includes('Every tree already pruned'));
  assert.ok(h.ev(`branchCopyText`).includes('fix/live'));
  assert.ok(!h.ev(`branchCopyText`).includes('fix/also-gone'));
});

test('a branch name in the branches report looks its PR up; a detached HEAD has nothing to look up', () => {
  goneBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  // One indexed row per row drawn, and the index in the markup addresses it.
  assert.equal(h.ev(`brepRows.length`), 4);
  const drawn = h.j(`brepRows.map(r=>r.branch)`);
  [...ov.innerHTML.matchAll(/data-brep-pr="(\\d+)"[^>]*>([^<]*)</g)].forEach(m=>{
    assert.equal(drawn[+m[1]], m[2]);
  });
  // The detached-HEAD row is drawn, but plainly — there is no branch to query.
  assert.ok(ov.innerHTML.includes('<span class="brep-branch">detached HEAD</span>'));
  assert.equal(ov.innerHTML.split('data-brep-pr=').length-1, 3);
  // The lookup carries the same four facts the card's branch submenu sends: the
  // clone to run in, the tree, the branch, and the session's sha on it.
  const i = drawn.indexOf('fix/live');
  h.ev(`(r=>send(MSG.findPr,{repoRoot:r.repoRoot, path:r.path, branch:r.branch, sha:r.sha||''}))(brepRows[${i}])`);
  const sent = h.posted().at(-1);
  assert.equal(sent.type, 'findPr');
  assert.equal(sent.branch, 'fix/live');
  assert.equal(sent.sha, 'abc1234');
  assert.ok(sent.repoRoot.endsWith('MyApp.Api'));
  assert.ok(sent.path.endsWith('live-one'));
});

// One card on the board and two hidden, one of whose worktrees has been pruned \u2014
// enough to tell the two head toggles apart and to compose them.
function hiddenOnlyBoard(){
  h = load();
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  const list=[
    S('s1','On the board','2026-09-20T10:00:00Z',[ WT('board-one','fix/board') ]),
    S('s2','Closed last week','2026-09-21T10:00:00Z',[ WT('closed-one','fix/closed') ]),
    S('s3','Closed and pruned','2026-09-19T10:00:00Z',[ WT('closed-two','fix/closed-gone',{live:false}) ]),
  ];
  h.ev(`sessions=${JSON.stringify(list)}; normaliseStore();`);
  h.ev(`ensureCard('s2').hidden=true; ensureCard('s3').hidden=true;`);
}

test('hidden-only reports on the hidden cards alone, without waiting for the Hidden panel', () => {
  hiddenOnlyBoard();
  // Panel shut, toggle off: the board's own card, and nothing else.
  assert.deepEqual(h.j(`branchReportItems().map(s=>s.title)`), ['On the board']);
  // Panel still shut, toggle on: the hidden cards, and only those. A tick box
  // that returned nothing until an unrelated panel was opened would be a trap.
  h.ev(`store.branchReportHiddenOnly=true`);
  assert.equal(h.ev(`showHidden`), false);
  const g = h.j(`branchReportGroups().map(x=>({name:x.name, cards:x.items.map(i=>i.session.title)}))`);
  assert.deepEqual(g.map(x=>x.name), ['Hidden/Closed']);
  assert.deepEqual(g[0].cards.sort(), ['Closed and pruned','Closed last week']);
  // A collapsed bucket has nothing to say about cards that are in no column.
  h.ev(`store.buckets[0].collapsed=true`);
  assert.equal(h.ev(`branchReportCollapsedOut()`), 0);
  assert.equal(h.ev(`branchReportItems().length`), 2);
  // Both copy buttons are built from that list, so both follow it.
  const copy = h.ev(`buildBranchCopy(branchReportGroups())`);
  assert.ok(copy.startsWith('\u2022 Hidden/Closed'));
  assert.ok(copy.includes('fix/closed') && !copy.includes('fix/board'));
  const sc = h.ev(`buildBranchScript(branchReportGroups())`);
  assert.ok(!sc.includes('fix/board') && !sc.includes('board-one'));
  assert.ok(sc.includes('# Closed last week \u2014 Hidden/Closed'));
  // The pruned worktree earns no removal, but its branch still lives in the
  // clone, so the branch delete stands.
  assert.ok(!sc.includes('worktree remove "C:\\build\\_wt\\closed-two"'));
  assert.ok(sc.includes('branch -d "fix/closed-gone"'));
});

test('the two head toggles compose, and the head says which are on', () => {
  hiddenOnlyBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  assert.ok(ov.innerHTML.includes('id="brep-hiddenonly"') && ov.innerHTML.includes('id="brep-hidegone"'));
  assert.ok(!ov.innerHTML.includes('id="brep-hiddenonly" checked'));
  h.ev(`setBranchHiddenOnly(true)`);
  assert.equal(h.ev(`store.branchReportHiddenOnly`), true);
  assert.ok(ov.innerHTML.includes('id="brep-hiddenonly" checked'));
  assert.ok(ov.innerHTML.includes('2 hidden cards'));
  assert.ok(ov.innerHTML.includes('hidden cards only'));
  // Bucket counting is dropped in this mode: everything is in the one group, so
  // "in 1 bucket" would be saying something about a distinction that isn't there.
  assert.ok(!ov.innerHTML.includes('in 1 bucket'));
  // Stack the other toggle on top and the pruned card goes too.
  h.ev(`setBranchHideGone(true)`);
  assert.ok(ov.innerHTML.includes('1 hidden card'));
  assert.ok(ov.innerHTML.includes('1 row gone from disk, hidden'));
  assert.ok(h.ev(`branchCopyText`).includes('Closed last week'));
  assert.ok(!h.ev(`branchCopyText`).includes('Closed and pruned'));
  // Both on and nothing left says which one to untick.
  h.ev(`ensureCard('s2').hidden=false; renderBranchReport();`);
  assert.ok(ov.innerHTML.includes('untick <em>Hide what\u2019s gone from disk</em>'));
  h.ev(`setBranchHideGone(false)`);
  assert.ok(h.ev(`branchCopyText`).includes('Closed and pruned'));
});

// A feature branch beside a commit straight onto main, and a card whose only row
// is master \u2014 the two shapes the trunk toggle has to tell apart.
function trunkBoard(){
  h = load();
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  const list=[
    S('s1','Feature work','2026-09-20T10:00:00Z',[
      WT('feat-one','fix/feature'),
      CLONE({committedBranches:['main'], commitDates:{main:'2026-09-19T09:00:00Z'}}),
    ]),
    S('s2','Hotfix straight on master','2026-09-21T10:00:00Z',[
      TREE({path:'C:\\build\\Other', name:'Other', repoRoot:'C:\\build\\Other',
            committedBranches:['master'], commitDates:{master:'2026-09-21T09:00:00Z'}}),
    ]),
  ];
  h.ev(`sessions=${JSON.stringify(list)}; normaliseStore();`);
}

test('hiding trunk branches drops those rows, and the cards that had nothing else', () => {
  trunkBoard();
  assert.equal(h.ev(`branchTrunkCount(branchReportGroups())`), 2);
  const kept = h.j(`branchDropTrunk(branchReportGroups()).map(g=>({cards:g.items.map(i=>i.session.title), rows:g.items.map(i=>i.rows.map(r=>r.branch))}))`);
  assert.deepEqual(kept.map(g=>g.cards), [['Feature work']]);
  assert.deepEqual(kept[0].rows, [['fix/feature']]);
  // The box hides exactly the rows the script refuses to arm, so ticking it makes
  // the disarmed lines disappear rather than leaving both to be read.
  const armedBefore = h.ev(`buildBranchScript(branchReportGroups())`);
  assert.ok(armedBefore.includes('# git -C "C:\\build\\Other" branch -d "master"'));
  const after = h.ev(`buildBranchScript(branchDropTrunk(branchReportGroups()))`);
  assert.ok(!after.includes('branch -d "master"') && !after.includes('branch -d "main"'));
  assert.ok(!after.includes('trunk branch'));
  assert.ok(after.includes('branch -d "fix/feature"'));
  // Copy text follows the same list.
  const copy = h.ev(`buildBranchCopy(branchDropTrunk(branchReportGroups()))`);
  assert.ok(copy.includes('fix/feature') && !copy.includes('Hotfix straight on master'));
  // Every name the disarm rule knows is a name the box hides \u2014 one judgement, not two.
  assert.deepEqual(h.j(`BRANCH_TRUNKS.filter(b=>!isTrunkBranch(b))`), []);
  assert.equal(h.ev(`isTrunkBranch('MAIN')`), true);      // case doesn't save it
  assert.equal(h.ev(`isTrunkBranch('fix/main')`), false); // a branch merely named after it is not one
});

test('all three head toggles compose, and an emptied report names the box to untick', () => {
  trunkBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  assert.ok(ov.innerHTML.includes('id="brep-hiddenonly"') && ov.innerHTML.includes('id="brep-hidetrunk"') && ov.innerHTML.includes('id="brep-hidegone"'));
  h.ev(`setBranchHideTrunk(true)`);
  assert.equal(h.ev(`store.branchReportHideTrunk`), true);
  assert.ok(ov.innerHTML.includes('id="brep-hidetrunk" checked'));
  assert.ok(ov.innerHTML.includes('2 trunk rows hidden'));
  assert.ok(ov.innerHTML.includes('Hide trunk branches <span class="brep-count">(2)</span>'));
  assert.ok(!ov.innerHTML.includes('Hotfix straight on master'));
  // Stack Hidden only on top: s1 is the hidden one, and its trunk row is still cut.
  h.ev(`ensureCard('s1').hidden=true;`);
  h.ev(`setBranchHiddenOnly(true)`);
  assert.equal(h.ev(`branchCopyText`), '\u2022 Hidden/Closed\n\t\u2022 Feature work\n\t\t\u2022 fix/feature \u2014 worktree feat-one (MyApp.Api)');
  // Take the last non-trunk row away and the empty state says which box did it.
  h.ev(`sessions[0].trees=[sessions[0].trees[1]]; renderBranchReport();`);
  assert.ok(ov.innerHTML.includes('untick <em>Hide trunk branches</em>'));
  assert.equal(h.ev(`branchCopyText`), '');
  assert.equal(h.ev(`branchScriptText`), '');
});

// A clone holding two branches of which git still has one, a worktree, and a
// second clone git can't be asked about \u2014 the three answers the check has to
// handle. Windows spellings on the board, git's forward slashes in the reply.
const API_ROOT = 'C:\\build\\MyApp.Api';
const API_WT = 'C:\\build\\_wt\\wt-alive';
function gitBoard(){
  h = load({ bridge: true });
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  const list=[
    S('s1','Investigate slow search','2026-09-20T10:00:00Z',[
      TREE({path:API_ROOT, name:'MyApp.Api', repoRoot:API_ROOT,
            committedBranches:['fix/still-here','fix/long-gone'],
            commitDates:{'fix/still-here':'2026-09-20T09:00:00Z','fix/long-gone':'2026-09-10T09:00:00Z'}}),
      TREE({path:API_WT, name:'wt-alive', repoRoot:API_ROOT, isWorktree:true,
            committedBranches:['fix/in-a-tree'], commitDates:{'fix/in-a-tree':'2026-09-19T09:00:00Z'}}),
    ]),
    S('s2','Unknowable repo','2026-09-21T10:00:00Z',[
      TREE({path:'C:\\build\\Mystery', name:'Mystery', repoRoot:'C:\\build\\Mystery', committedBranches:['fix/unknown']}),
    ]),
  ];
  h.ev(`sessions=${JSON.stringify(list)}; normaliseStore();`);
}
// git's answer, spelled the way git spells it: forward slashes.
const GIT_OK = { root: API_ROOT, ok: true, branches: ['fix/still-here','main'], worktrees: [{path:'C:/build/MyApp.Api', branch:'main'}, {path:'C:/build/_wt/wt-alive', branch:'fix/in-a-tree'}] };
const GIT_FAIL = { root: 'C:\\build\\Mystery', ok: false, error: 'not a git repository' };

test('checking against git drops the branches git no longer has \u2014 and keeps the ones it could not be asked about', () => {
  gitBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  const shown = () => [...ov.innerHTML.matchAll(/class="brep-branch[^"]*"[^>]*>([^<]*)</g)].map(m=>m[1]);
  h.ev(`openBranchReport()`);
  // Off by default, and nothing is asked of git until it is ticked.
  assert.equal(h.posted().filter(m=>m.type==='gitInventory').length, 0);
  assert.deepEqual(shown().sort(), ['fix/in-a-tree','fix/long-gone','fix/still-here','fix/unknown']);

  h.ev(`setBranchVerifyGit(true)`);
  const asked = h.posted().filter(m=>m.type==='gitInventory');
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].roots.slice().sort(), ['C:\\build\\MyApp.Api','C:\\build\\Mystery']);
  // While the answer is outstanding the list is left alone \u2014 a report showing
  // nothing while it waits reads as a report with nothing in it \u2014 and the head
  // says what it is waiting for.
  assert.equal(shown().length, 4);
  assert.ok(ov.innerHTML.includes('asking git about 2 clones'));

  h.ev(`onGitInventory(${JSON.stringify({repos:[GIT_OK, GIT_FAIL]})})`);
  // fix/long-gone lives only in a reflog now, so out it goes. fix/unknown belongs
  // to the clone git couldn't answer for and stays: no answer is not a no.
  assert.deepEqual(shown().sort(), ['fix/in-a-tree','fix/still-here','fix/unknown']);
  assert.ok(ov.innerHTML.includes('1 row git no longer has, hidden'));
  assert.ok(ov.innerHTML.includes('1 clone git couldn\u2019t answer for'));
  // Both copy buttons follow, as ever.
  assert.ok(!h.ev(`branchCopyText`).includes('fix/long-gone'));
  assert.ok(!h.ev(`branchScriptText`).includes('fix/long-gone'));
  assert.ok(h.ev(`branchScriptText`).includes('branch -d "fix/unknown"'));
  assert.equal(h.ev(`store.branchReportVerifyGit`), true);
  // Asked once: a second render must not re-ask for clones already answered for.
  h.ev(`renderBranchReport()`);
  assert.equal(h.posted().filter(m=>m.type==='gitInventory').length, 1);
});

test('git paths are matched blind to slash direction and case, and a live worktree keeps its row', () => {
  gitBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  const shown = () => [...ov.innerHTML.matchAll(/class="brep-branch[^"]*"[^>]*>([^<]*)</g)].map(m=>m[1]);
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  // git answers in its own spelling — forward slashes, and here a different case
  // than the board holds. Neither may decide whether two paths are the same place.
  h.ev(`onGitInventory(${JSON.stringify({repos:[
    { root: 'c:/BUILD/myapp.api', ok: true, branches: [], worktrees: [{path:'C:/Build/_WT/WT-Alive', branch:'fix/in-a-tree'}] },
  ]})})`);
  // Every branch is gone from the clone, but the worktree is still attached — so
  // the row in it survives: there is still a folder to remove.
  assert.deepEqual(shown().sort(), ['fix/in-a-tree','fix/unknown']);
  assert.ok(h.ev(`branchScriptText`).includes('worktree remove'));
  // A trailing separator, and the Windows spelling, both normalise away.
  assert.equal(h.ev(`pathKey(${JSON.stringify(API_WT + '\\')})`), 'c:/build/_wt/wt-alive');
});

test('the branches report copies a card\u2019s whole list, and each row on its own', () => {
  gitBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  h.ev(`openBranchReport()`);
  // A card's button hands over every branch and worktree on it, one per line —
  // the things you paste into a git command, not the decorated line on screen.
  const cardCopies = [...ov.innerHTML.matchAll(/data-brep-copy="([^"]*)" title="Copy every/g)].map(m=>m[1]);
  assert.equal(cardCopies.length, 2);
  const wf = cardCopies.find(t=>t.includes('fix/still-here')).split('\n');
  assert.deepEqual(wf, ['fix/still-here','fix/in-a-tree','C:\\build\\_wt\\wt-alive','fix/long-gone']);
  // ...and each row carries its own: the branch name, plus the path when the work
  // happened in a linked worktree.
  const rowCopies = [...ov.innerHTML.matchAll(/data-brep-copy="([^"]*)" title="Copy the (?:branch name|worktree)/g)].map(m=>m[1]);
  assert.deepEqual(rowCopies.sort(), ['C:\\build\\_wt\\wt-alive','fix/in-a-tree','fix/long-gone','fix/still-here','fix/unknown']);
  // A main-clone row offers no path, because there is no worktree to remove.
  assert.equal(h.j(`branchCopyables([{branch:'b', isWorktree:false, path:'C:/x'}])`).join('|'), 'b');
  assert.equal(h.j(`branchCopyables([{branch:'', isWorktree:true, path:'C:/x'}])`).join('|'), 'C:/x');
  // The same worktree under two rows is offered once.
  assert.equal(h.j(`branchCopyables([{branch:'a',isWorktree:true,path:'C:/x'},{branch:'b',isWorktree:true,path:'C:/x'}])`).join('|'), 'a|C:/x|b');
});

test('every card in the branches report offers a search by session id, and it is the short id that lands in the box', () => {
  gitBoard();
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  const search = Object.assign(stubEl(), { value: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : id === 'search' ? search : stubEl());
  h.ev(`openBranchReport()`);
  // One glass per card, carrying the session's id — not its title, which is
  // neither unique nor stable under a rename.
  const ids = [...ov.innerHTML.matchAll(/data-sid-search="([^"]*)"/g)].map(m=>m[1]);
  assert.deepEqual(ids.sort(), ['s1','s2']);
  // It sits with the card's copy button, on the heading — not down among the rows,
  // which are branches and have no session of their own.
  assert.equal(ov.innerHTML.split('</button><button data-sid-search=').length - 1, 2);

  // Clicking it goes through runSidSearch: the report closes and the board's
  // search box holds the FIRST GUID SEGMENT only — the whole GUID is not what
  // anything else (the ⋯ menu's Copy ID, a branch name) writes down.
  h.ev(`runSidSearch('1b28f4c9-77aa-4d61-9c1b-0f2e33a41b55')`);
  assert.equal(search.value, '1b28f4c9');
  assert.equal(h.ev(`branchReportOpen`), false);
});

// ---- deleting from the branches report ----
// One worktree holding two branches, one of which it has checked out, plus a
// commit on main in the clone. The shape from the screenshot that prompted all
// this, and every state the two delete buttons have to distinguish.
const DEL_ROOT = 'C:\\build\\MyApp.Web';
const DEL_WT = 'C:\\build\\_worktrees\\album-types';
const B25 = 'feature/api-425-album-types';
const B27 = 'feature/api-427-album-types';
function deleteBoard(){
  h = load({ bridge: true });
  h.ev(`store=${JSON.stringify({buckets:[{id:'b0',name:'Doing',stack:0}], tags:[], cards:{}, autoRefresh:true})}`);
  h.ev(`sessions=${JSON.stringify([ S('s1','Seed the default album types','2026-09-21T10:00:00Z',[
    TREE({path:DEL_WT, name:'album-types', repoRoot:DEL_ROOT, isWorktree:true,
          committedBranches:[B25], createdBranches:[B27],
          branchCreated:{[B25]:'2026-09-21T05:36:00Z', [B27]:'2026-09-21T05:36:00Z'}}),
    TREE({path:DEL_ROOT, name:'MyApp.Web', repoRoot:DEL_ROOT,
          committedBranches:['main'], commitDates:{main:'2026-09-20T09:00:00Z'}}),
  ])])}; normaliseStore();`);
  h.ev(`askModal=async o=>{ globalThis.__ask=o; return true; };`);   // auto-confirm, and keep what was asked
  const ov = Object.assign(stubEl(), { style: { display: 'none' }, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'branchOverlay' ? ov : stubEl());
  return ov;
}
// git's answer: `branches` is what still exists; the worktree has B27 checked out.
const gitSays = branches => h.ev(`onGitInventory(${JSON.stringify({repos:[{root:DEL_ROOT, ok:true, branches,
  worktrees:[{path:'C:/build/MyApp.Web', branch:'main'},
             {path:'C:/build/_worktrees/album-types', branch:B27}]}]})})`);
// Every delete button drawn, as {kind, branch, off, why}.
const delButtons = ov => [...ov.innerHTML.matchAll(/data-brep-del="(branch|worktree)" data-brep-row="(\d+)"( aria-disabled="true")? title="([^"]*)"/g)]
  .map(m => ({ kind:m[1], branch:h.ev(`brepRows[${m[2]}].branch`), off:!!m[3], why:m[4] }));
const pick = (ov, kind, branch) => delButtons(ov).find(b => b.kind===kind && b.branch===branch);

test('the delete buttons are always there and always say why they are off', () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport()`);
  // Not verified: every button present, every one disabled, one reason.
  assert.equal(delButtons(ov).length, 5);          // 2 branch + 2 worktree in the tree, 1 branch on main
  assert.ok(delButtons(ov).every(b=>b.off));
  assert.ok(pick(ov,'branch',B25).why.includes('Check against git'));
  // main is refused on its own grounds, verified or not.
  assert.ok(pick(ov,'branch','main').why.includes('trunk branch'));
  assert.equal(delButtons(ov).filter(b=>b.kind==='worktree' && b.branch==='main').length, 0);

  h.ev(`setBranchVerifyGit(true)`);
  assert.ok(pick(ov,'branch',B25).why.includes('Still asking git'));
  // A clone git couldn't answer for is a reason of its own, never a licence.
  h.ev(`onGitInventory(${JSON.stringify({repos:[{root:DEL_ROOT, ok:false, error:'not a git repository'}]})})`);
  assert.ok(pick(ov,'branch',B25).why.includes('not a git repository'));
});

test('a branch checked out in a worktree is not offered, and says which worktree holds it', () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);
  // The loose branch can go.
  assert.equal(pick(ov,'branch',B25).off, false);
  // The checked-out one can't, and the reason is the way out of the dead end.
  assert.equal(pick(ov,'branch',B27).off, true);
  assert.ok(pick(ov,'branch',B27).why.includes('Checked out in album-types'));
  assert.ok(pick(ov,'branch',B27).why.includes('remove that worktree'));
  assert.ok(pick(ov,'branch',B27).why.includes('switch --detach'));
  // ...and the worktree can go right now: git removes a folder whenever it is
  // clean, whatever branches exist. Nothing here waits for the branches.
  assert.equal(pick(ov,'worktree',B25).off, false);
});

test('deleting a branch frees the worktree, and removing the worktree frees its branch', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);

  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  // The confirmation names the exact command \u2014 no mystery about what will run.
  const ask = h.j(`__ask`);
  assert.ok(ask.title.includes(B25));
  assert.ok(ask.body.includes(`git -C "${DEL_ROOT}" branch -d "${B25}"`));
  assert.ok(ask.body.includes('Lower-case -d'));
  assert.ok(ask.body.includes('before anything is forced'));
  assert.equal(ask.danger, true);
  const sent = h.posted().filter(m=>m.type==='gitDelete').at(-1);
  assert.deepEqual([sent.kind, sent.root, sent.branch], ['branch', DEL_ROOT, B25]);

  h.ev(`onGitDelete(${JSON.stringify({ok:true, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT, command:'git …'})})`);
  // The row stays \u2014 it carries the worktree button \u2014 but stops looking live.
  assert.ok(ov.innerHTML.includes('branch deleted'));
  assert.ok(pick(ov,'branch',B25).why.includes('git no longer has this branch'));
  // The worktree was removable all along; nothing here waited for a branch.
  assert.equal(pick(ov,'worktree',B25).off, false);
  assert.ok(ov.innerHTML.includes('Deleted '+B25));

  // git refuses the removal: the refusal lands on the row, not just in the footer.
  await h.ev(`brepDelete('worktree', brepRows.find(r=>r.isWorktree))`);
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'worktree', root:DEL_ROOT, branch:'', path:DEL_WT,
        command:'git …', error:"'"+DEL_WT+"' contains modified or untracked files, use --force to delete it"})})`);
  assert.ok(ov.innerHTML.includes('git refused: '));
  assert.ok(ov.innerHTML.includes('contains modified or untracked files'));

  // Second time it works, and B27 stops being checked out anywhere.
  h.ev(`onGitDelete(${JSON.stringify({ok:true, kind:'worktree', root:DEL_ROOT, branch:'', path:DEL_WT, command:'git …'})})`);
  assert.equal(pick(ov,'branch',B27).off, false);
  assert.equal(delButtons(ov).filter(b=>b.kind==='worktree' && !b.off).length, 0);
  // The whole tree has gone from git, so its deleted row goes with it.
  assert.equal(h.j(`brepRows.map(r=>r.branch)`).includes(B25), false);
});

test('only one delete runs at a time, and a fresh opening forgets the last one', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 1);
  // While it is in flight nothing else may start, and every button says so.
  assert.ok(delButtons(ov).every(b=>b.off));
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B27)}))`);
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 1);
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT, command:'git …', error:'nope'})})`);
  assert.equal(h.ev(`brepBusy`), null);
  // Reopening starts clean: no stale refusal, no stale footer, git asked again.
  h.ev(`openBranchReport()`);
  assert.equal(h.j(`Object.keys(brepFailed)`).length, 0);
  assert.equal(h.ev(`brepMsg`), null);
  // The cached answer is thrown away and asked again — that is the whole point of
  // re-opening after a delete, so the clone is back to 'loading', not to nothing.
  assert.equal(h.posted().filter(m=>m.type==='gitInventory').length, 2);
  assert.deepEqual(h.j(`Object.values(gitInv).map(v=>v.state)`), ['loading']);
});

test('a row says on its face that it is the branch its own worktree is sitting on', () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport()`);
  // Unverified, the board has no way to know, so it doesn't claim to.
  assert.ok(!ov.innerHTML.includes('checked out here'));
  h.ev(`setBranchVerifyGit(true)`);
  gitSays(['main', B25, B27]);
  // Every row git names, and only those \u2014 this is the fact that greys out the bin
  // beside it, so it belongs on the row and not only in a tooltip. main is checked
  // out in the clone, and says so too.
  const rows = ov.innerHTML.split('<div class="brep-row').slice(1);
  const onIt = rows.filter(r=>r.includes('checked out here'))
                   .map(r=>/class="brep-branch[^"]*"[^>]*>([^<]*)</.exec(r)[1]);
  assert.deepEqual(onIt.sort(), [B27, 'main'].sort());
  assert.ok(h.ev(`branchIsCheckedOutHere(brepRows.find(r=>r.branch===${JSON.stringify(B27)}))`));
  assert.ok(!h.ev(`branchIsCheckedOutHere(brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`));
  // ...and the advice matches where it is held: a linked worktree can be removed
  // from here, the clone can only be switched, which is not this app's to do.
  assert.ok(pick(ov,'branch',B27).why.includes('remove that worktree'));
  h.ev(`sessions[0].trees[1].committedBranches=['feature/held-in-clone']`);
  h.ev(`onGitInventory(${JSON.stringify({repos:[{root:DEL_ROOT, ok:true, branches:['feature/held-in-clone'],
        worktrees:[{path:'C:/build/MyApp.Web', branch:'feature/held-in-clone'}]}]})})`);
  assert.ok(pick(ov,'branch','feature/held-in-clone').why.includes('switch it to another branch first'));
});

test('a worktree\u2019s refusal belongs to the worktree \u2014 once, whichever row it was tried from', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);
  const err = "fatal: '"+DEL_WT+"' contains modified or untracked files, use --force to delete it";
  // Both rows of the tree carry the button; press it on each.
  for (const i of [0, 1]) {
    await h.ev(`brepDelete('worktree', brepRows.filter(r=>r.isWorktree)[${i}])`);
    h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'worktree', root:DEL_ROOT, branch:'', path:DEL_WT, command:'git \u2026', error:err})})`);
  }
  // One fact, kept once and drawn once \u2014 and named as the worktree's, so it can't
  // be read as "this branch wouldn't delete".
  assert.equal(h.j(`Object.keys(brepFailed)`).length, 1);
  assert.equal((ov.innerHTML.match(/class="brep-err"/g)||[]).length, 1);
  assert.ok(ov.innerHTML.includes('worktree album-types \u2014 git refused: '));
  // A branch's own refusal is a separate slot, on the branch, unlabelled.
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT, command:'git \u2026', error:'nope'})})`);
  assert.equal(h.j(`Object.keys(brepFailed)`).length, 2);
  assert.equal((ov.innerHTML.match(/class="brep-err"/g)||[]).length, 2);
  assert.ok(ov.innerHTML.includes('>git refused: nope<'));
});

test('forcing is a second, informed ask \u2014 never the first attempt, and never without git\u2019s reasons', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);

  // First go is always the safe form.
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  let sent = h.posted().filter(m=>m.type==='gitDelete').at(-1);
  assert.equal(sent.force, false);
  assert.ok(h.j(`__ask`).body.includes(`branch -d "${B25}"`));

  // git refuses in a way it says forcing would get past. That is NOT recorded as
  // a failure \u2014 it becomes the second ask, carrying git's own words.
  const merged = "error: The branch '"+B25+"' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D "+B25+"'.";
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT,
        command:'git \u2026', error:'error: The branch is not fully merged.', canForce:true, detail:merged})})`);
  await new Promise(r=>setTimeout(r,0));
  const ask = h.j(`__ask`);
  assert.ok(ask.title.includes('Force-delete'));
  assert.ok(ask.body.includes('not fully merged'));            // git's reason, verbatim
  assert.ok(ask.body.includes(`branch -D "${B25}"`));          // and what forcing runs
  assert.equal(ask.okLabel, 'Delete anyway');
  assert.equal(ask.danger, true);
  // Saying yes is the only thing in the app that sets force.
  sent = h.posted().filter(m=>m.type==='gitDelete').at(-1);
  assert.equal(sent.force, true);
  h.ev(`onGitDelete(${JSON.stringify({ok:true, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT, command:'git \u2026', forced:true})})`);
  assert.ok(ov.innerHTML.includes('Deleted '+B25+' (forced)'));

  // A dirty worktree does the same, and the ask lists what would be lost.
  await h.ev(`brepDelete('worktree', brepRows.find(r=>r.isWorktree))`);
  assert.ok(h.j(`__ask`).body.includes('worktree remove'));
  assert.ok(!h.j(`__ask`).body.includes('--force'));
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'worktree', root:DEL_ROOT, branch:'', path:DEL_WT,
        command:'git \u2026', error:"fatal: '"+DEL_WT+"' contains modified or untracked files",
        canForce:true, detail:' M src/a.sql\n?? notes.txt'})})`);
  await new Promise(r=>setTimeout(r,0));
  const ask2 = h.j(`__ask`);
  assert.ok(ask2.title.includes('Force-remove'));
  assert.ok(ask2.body.includes('src/a.sql') && ask2.body.includes('notes.txt'));
  assert.ok(ask2.body.includes('worktree remove --force'));
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').at(-1).force, true);
});

test('declining the force leaves git\u2019s refusal on the row, and forces nothing', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);
  h.ev(`askModal=async o=>{ globalThis.__ask=o; return null; };`);   // decline everything
  // The first ask is declined too, so nothing is even attempted.
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 0);

  // Now let the first ask through, and decline only the force.
  let n=0;
  h.ev(`askModal=async o=>{ globalThis.__ask=o; return (globalThis.__n=(globalThis.__n||0)+1)===1 ? true : null; };`);
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 1);
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT,
        command:'git \u2026', error:'error: The branch is not fully merged.', canForce:true, detail:'not fully merged'})})`);
  await new Promise(r=>setTimeout(r,0));
  // No second send, and the refusal is now written down where the row shows it.
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 1);
  assert.ok(ov.innerHTML.includes('git refused: error: The branch is not fully merged.'));
  assert.equal(h.ev(`brepBusy`), null);
});

test('a failure git says forcing would not help is never escalated', async () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport(); setBranchVerifyGit(true);`);
  gitSays(['main', B25, B27]);
  await h.ev(`brepDelete('branch', brepRows.find(r=>r.branch===${JSON.stringify(B25)}))`);
  h.ev(`onGitDelete(${JSON.stringify({ok:false, kind:'branch', root:DEL_ROOT, branch:B25, path:DEL_WT,
        command:'git \u2026', error:'fatal: not a git repository', canForce:false})})`);
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.posted().filter(m=>m.type==='gitDelete').length, 1);
  assert.ok(!h.j(`__ask`).title.includes('Force'));
  assert.ok(ov.innerHTML.includes('git refused: fatal: not a git repository'));
});

test('a blocked delete button stays hoverable, and the report draws its own tooltip', () => {
  const ov = deleteBoard();
  h.ev(`openBranchReport()`);
  // Chromium dispatches no pointer event to a `disabled` control, so its title is
  // unreachable \u2014 and that title is the whole "why can't I press this" answer.
  // aria-disabled keeps the button hoverable and focusable; the click handler is
  // what refuses.
  assert.ok(ov.innerHTML.includes('aria-disabled="true"'));
  assert.ok(!/data-brep-del="[^"]*" data-brep-row="\d+" disabled/.test(ov.innerHTML));

  // The text is drawn by the report, not the browser: no second-long wait, and no
  // timing out halfway through reading a command.
  const anchor = { _t:'why not', getAttribute(){ return this._t; },
                   getBoundingClientRect(){ return {left:100, top:100, right:120, bottom:118, width:20, height:18}; } };
  h.ctx.__anchor = anchor;
  h.ev(`brepTipShow(__anchor)`);
  assert.equal(h.ev(`brepTipEl.textContent`), 'why not');
  assert.equal(h.ev(`brepTipEl.style.display`), 'block');
  h.ev(`brepTipHide()`);
  assert.equal(h.ev(`brepTipEl.style.display`), 'none');
  assert.equal(h.ev(`brepTipFor`), null);
  // Nothing to say, nothing shown.
  anchor._t = '';
  h.ev(`brepTipShow(__anchor)`);
  assert.equal(h.ev(`brepTipEl.style.display`), 'none');
});

// ---- P06 (lite): the save message ----
test('a save carries the store without the host-owned root, window and worktrees', async () => {
  fresh({}, [], { bridge: true });
  h.ev(`store.root='C:\\\\r'; store.window={left:1}; store.worktrees={'C:\\\\x':{branch:'b'}}; store.zoom=1.5; save();`);
  await new Promise(r => setTimeout(r, 450));
  const msg = h.posted().find(m => m.type === 'save');
  assert.ok(msg, 'a save was posted');
  assert.equal(msg.store.root, undefined);
  assert.equal(msg.store.window, undefined);
  assert.equal(msg.store.worktrees, undefined);
  assert.equal(msg.store.zoom, 1.5);
  assert.ok(Array.isArray(msg.store.buckets));
  assert.equal(h.ev(`store.worktrees['C:\\\\x'].branch`), 'b');     // the board keeps its own copy
});

test('flushSave sends the pending save at once, stripped the same way', () => {
  fresh({}, [], { bridge: true });
  h.ev(`store.worktrees={'C:\\\\x':{branch:'b'}}; save();`);
  assert.equal(h.ev(`flushSave()`), true);
  const msg = h.posted().find(m => m.type === 'save');
  assert.ok(msg);
  assert.equal(msg.store.worktrees, undefined);
  assert.equal(h.ev(`flushSave()`), false);                              // nothing pending any more
});

// ---- E05: store maintenance ----
test('deleted and orphaned cards are picked out; restore and remove are undoable', () => {
  fresh({
    live: { bucket: 'b1', notes: 'kept' },
    gone: { bucket: 'b0', notes: 'orphan with notes', tags: ['alpha'] },
    flagged: { bucket: 'b1', deleted: true, notes: 'x', lastEditedUtc: '2026-01-02T00:00:00Z' },
    older: { bucket: 'b0', deleted: true, lastEditedUtc: '2026-01-01T00:00:00Z' },
    item1: { bucket: 'b0', nonClaude: true, title: 'An item' },
  }, [S('live', 'Live'), S('flagged', 'Flagged'), S('older', 'Older')]);
  assert.deepEqual(h.j(`orphanCards()`), ['gone']);                          // items are never orphans
  assert.deepEqual(h.j(`deletedCards()`), ['flagged', 'older']);             // most recently touched first
  assert.equal(h.ev(`cardLabel('flagged')`), 'flagged - Flagged');
  assert.equal(h.ev(`cardLabel('item1')`), 'An item');                        // an item is its title
  assert.equal(h.ev(`cardLabel('gone')`), 'gone');
  assert.equal(h.ev(`fmtBytes(852293)`), '832 KB');
  assert.equal(h.ev(`fmtBytes(5*1048576)`), '5.0 MB');

  h.ev(`restoreDeleted('flagged')`);
  assert.equal(h.ev(`store.cards.flagged.deleted`), false);
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.flagged.deleted`), true);

  h.ev(`removeCards(['gone','older'], 'cards')`);
  assert.equal(h.ev(`'gone' in store.cards`), false);
  assert.equal(h.ev(`'older' in store.cards`), false);
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.gone.notes`), 'orphan with notes');
  assert.equal(h.ev(`store.cards.older.deleted`), true);
});

test('the maintenance panel renders the counts and lists', () => {
  fresh({ gone: { bucket: 'b0', notes: 'n' }, flagged: { bucket: 'b0', deleted: true } }, [S('flagged', 'Flagged')]);
  let html = '';
  h.ctx.document.getElementById = id => { const e = stubEl(); if (id === 'maintBody') Object.defineProperty(e, 'innerHTML', { set(v) { html = v; }, get() { return html; } }); return e; };
  h.ev(`renderMaintenance()`);
  assert.match(html, /Sessions on disk<\/td><td>1</);
  assert.match(html, /Flagged deleted <span class="hint">1</);
  assert.match(html, /Orphaned cards <span class="hint">1</);
  assert.match(html, /data-restore="flagged"/);
  assert.match(html, /data-purge-one="gone"/);
  assert.match(html, /measuring/);
  h.ev(`onStoreStats({storeBytes: 2048, storePath: 'C:/s/organiser.json', snapshotCount: 3, snapshotBytes: 6144, backupDirectory: 'C:/s/Backups', imageCount: 0, imageBytes: 0, logBytes: 10})`);
  h.ev(`renderMaintenance()`);
  assert.match(html, /2 KB/);
  assert.match(html, /3 \(6 KB\)/);
});

// ---- E08: several sessions folders ----
const P1 = 'C:\\p\\C--build', P2 = 'C:\\p\\c--other';
function twoProjects() {
  fresh({ item1: { bucket: 'b0', nonClaude: true, title: 'An item' } },
        [{ ...S('a1', 'A one'), root: P1, project: 'C--build' }, { ...S('a2', 'A two'), root: P1, project: 'C--build' }, { ...S('b1', 'B one'), root: P2, project: 'c--other' }]);
  h.ev(`renderRoots(${JSON.stringify([P1, P2])})`);
}

test('the project filter narrows to one folder and lets items through', () => {
  twoProjects();
  assert.deepEqual(h.j(`sessionRoots`), [P1, P2]);
  assert.equal(h.ev(`projectCounts().get(${JSON.stringify(P1)})`), 2);
  assert.equal(h.ev(`sessions.every(s => inProjectFilter(s))`), true);
  h.ev(`setProjectFilter(${JSON.stringify(P2)})`);
  assert.equal(h.ev(`projectFilter`), P2);
  assert.deepEqual(h.j(`sessions.filter(s => inProjectFilter(s)).map(s => s.id)`), ['b1']);
  assert.equal(h.ev(`inProjectFilter(nonClaudeItems()[0])`), true);
  assert.equal(h.ev(`anyFilterActive()`), true);
  assert.match(h.ev(`describeFilters(snapshotFilters())`), /project c--other/);
  h.ev(`setProjectFilter('C:\\\\nowhere')`);                                  // an unknown folder means no filter
  assert.equal(h.ev(`projectFilter`), '');
  h.ev(`setProjectFilter(${JSON.stringify(P1)}); applyFilters(null)`);        // Clear filters clears it too
  assert.equal(h.ev(`projectFilter`), '');
});

test('a single folder hides the control and drops the filter', () => {
  twoProjects();
  h.ev(`setProjectFilter(${JSON.stringify(P2)})`);
  h.ev(`renderRoots([${JSON.stringify(P1)}])`);
  assert.equal(h.ev(`projectFilter`), '');
  assert.equal(h.ev(`sessionRoots.length`), 1);
});

test('the folders list names each folder with its session count and what is missing', () => {
  twoProjects();
  h.ev(`lastDiagnostic={roots:[{path:${JSON.stringify(P1)}, exists:true, matchedFiles:2},{path:${JSON.stringify(P2)}, exists:false, matchedFiles:0}]}`);
  let html = '';
  h.ctx.document.getElementById = id => { const e = stubEl(); if (id === 'foldersBody') Object.defineProperty(e, 'innerHTML', { set(v) { html = v; }, get() { return html; } }); return e; };
  h.ev(`renderFolders()`);
  assert.match(html, /<strong>C--build<\/strong>/);
  assert.match(html, /2 sessions/);
  assert.match(html, /<strong>c--other<\/strong>/);
  assert.match(html, /not found/);
  assert.match(html, /data-remove-root="C:\\p\\c--other"/);
  assert.match(html, /Add all projects/);
});

test('a non-Claude item is labelled by its title alone', () => {
  fresh({ 'item-1700000000000-1': { bucket: 'b0', nonClaude: true, title: 'Buy milk' }, 'item-1700000000000-2': { bucket: 'b0', nonClaude: true } }, []);
  assert.equal(h.ev(`cardLabel('item-1700000000000-1')`), 'Buy milk');
  assert.equal(h.ev(`cardLabel('item-1700000000000-2')`), 'item-1700000000000-2');
});

// ---- toolbar: Expand all removed ----
test('the Expand-all mode is gone: no flag, no toggle, no button, and a card opens one at a time', () => {
  fresh({}, [S('a', 'A'), S('b', 'B')]);
  assert.equal(h.ev(`typeof toggleExpandAll`), 'undefined');
  assert.equal(h.ev(`typeof updateExpandBtn`), 'undefined');
  assert.equal(h.ev(`typeof expandAll`), 'undefined');
  h.ev(`openId='a'`);
  assert.equal(h.ev(`isOpen('a')`), true);
  assert.equal(h.ev(`isOpen('b')`), false);
  assert.equal(h.ev(`paused()`), true);                  // an open card still holds refreshes
  h.ev(`openId=null`);
  assert.equal(h.ev(`paused()`), false);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const bar = html.slice(html.indexOf('<div class="bar">'), html.indexOf('id="hiddenPanel"'));
  assert.doesNotMatch(bar, /Expand all|toggleExpandAll|expandbtn/);
});

// ---- toolbar: Browse… removed; the folders label and the banner take over ----
test('with no folder the label invites a click, and the banner offers Add folder… and Add all projects', () => {
  fresh({}, []);
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  h.ev(`renderRoots([])`);
  assert.equal(els.root.textContent, 'No sessions folder — click to add one');
  assert.match(els.root.title, /click to add one/);
  h.ev(`lastDiagnostic={rootSet:false, rootExists:false, matchedFiles:0, otherFiles:0}; renderEmptyState()`);
  assert.match(els.emptyState.innerHTML, /No sessions folder selected/);
  assert.match(els.emptyState.innerHTML, /send\(MSG\.browse\)/);
  assert.match(els.emptyState.innerHTML, /send\(MSG\.addAllProjects\)/);
  h.ev(`lastDiagnostic={rootSet:true, rootExists:false, matchedFiles:0, otherFiles:0}; renderEmptyState()`);
  assert.match(els.emptyState.innerHTML, /folders label above/);
  h.ev(`lastDiagnostic={rootSet:true, rootExists:true, matchedFiles:0, otherFiles:0}; renderEmptyState()`);
  assert.match(els.emptyState.innerHTML, /folders label above/);
  for (const k of Object.keys(els)) assert.doesNotMatch(String(els[k].innerHTML) + String(els[k].title), /Browse/);
  // ...and the bar itself no longer carries the button; the folders list still sends the same message.
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const bar = html.slice(html.indexOf('<div class="bar">'), html.indexOf('id="hiddenPanel"'));
  assert.doesNotMatch(bar, /Browse/);
  h.ev(`renderRoots(['C:/p/one'])`);
  assert.equal(els.root.textContent, 'C:/p/one');
  assert.match(els.root.title, /click to manage/);
});

// ---- toolbar: the ☰ menu ----
function menuMarkup() {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const start = html.indexOf('<div id="appMenu"'), end = html.indexOf('</div>\n', html.lastIndexOf('User manual'));
  return { menu: html.slice(start, end), bar: html.slice(html.indexOf('<div class="bar">'), html.indexOf('id="hiddenPanel"')) };
}
test('the ☰ menu carries the settings and utilities the bar gave up, wired to the same functions', () => {
  const { menu, bar } = menuMarkup();
  for (const needle of ['id="auto"', 'onchange="toggleAuto()"', 'id="theme-system"', 'id="theme-light"', 'id="theme-dark"',
                        'onclick="send(MSG.openStoreFolder)"', 'onclick="flushSave(); send(MSG.reloadStore)"', 'onclick="openMaintenance()"',
                        'onclick="openUsageJson()"', 'onclick="send(MSG.openDocs)"', 'onclick="openRecentSizes()"',
                        'id="refbtn"', 'onclick="manualRefresh()"', 'id="badge"',
                        'onclick="setZeroTagChips(\'hide\')"', 'onclick="setZeroTagChips(\'grey\')"'])
    assert.ok(menu.includes(needle), `menu lacks ${needle}`);
  for (const gone of ['id="auto"', 'id="thememode"', 'Open CSO db folder', 'Reload db', 'openMaintenance', 'openUsageJson', 'MSG.openDocs',
                      'id="refbtn"', 'manualRefresh', 'id="badge"'])
    assert.ok(!bar.includes(gone), `bar still has ${gone}`);
  assert.ok(bar.includes('id="appMenuBtn"') && bar.includes('onclick="toggleAppMenu(this)"'));
  assert.ok(bar.includes('id="reportbtn"') && bar.includes('zoomFit()') && bar.includes('id="status"'));   // what stays out
  // Refresh sits on the Auto-refresh row, to the right of the box, as a command
  const auto = menu.slice(menu.indexOf('appmenu-auto'), menu.indexOf('appmenu-theme'));
  assert.ok(auto.indexOf('id="auto"') < auto.indexOf('id="refbtn"'), 'Refresh is not after the Auto-refresh box');
  assert.match(auto, /id="refbtn" class="iconbtn appmenu-cmd"/);
  // with the Refresh button out of sight, the ☰ button carries the pending badge too
  const btn = bar.slice(bar.indexOf('id="appMenuBtn"'), bar.indexOf('</button>', bar.indexOf('id="appMenuBtn"')));
  assert.match(btn, /id="menubadge" class="badge"/);
  // the three setting rows stay open; the command rows close
  assert.equal((menu.match(/cardmenu-item stay/g) || []).length, 3);
  assert.equal((menu.match(/role="menuitem"/g) || []).length, 6);
});
test('the ☰ menu opens under its button, closes on a command, Escape or a press elsewhere, and the arrows walk its rows', () => {
  fresh();
  const els = {};
  const btn = stubEl(); btn.getBoundingClientRect = () => ({ left: 1200, top: 10, right: 1240, bottom: 30, width: 40, height: 20 });
  const menu = stubEl(); menu.offsetWidth = 232; menu.offsetHeight = 300;
  const items = [stubEl(), stubEl(), stubEl()]; let focused = null;
  items.forEach((it, i) => { it.focus = () => { focused = i; h.ctx.document.activeElement = it; }; });
  menu.querySelectorAll = () => items; menu.contains = el => items.includes(el);
  h.ctx.document.getElementById = id => id === 'appMenu' ? menu : id === 'appMenuBtn' ? btn : (els[id] ??= stubEl());
  assert.equal(h.ev(`appMenuOpen()`), false);
  h.ev(`toggleAppMenu(document.getElementById('appMenuBtn'))`);
  assert.equal(h.ev(`appMenuOpen()`), true);
  assert.equal(menu.style.display, 'block');
  assert.equal(menu.style.left, (1240 - 232) + 'px');      // right-aligned under the button
  assert.equal(menu.style.top, '34px');
  assert.equal(btn.attributes['aria-expanded'], 'true');
  assert.equal(focused, 0);
  // the arrows, wrapping at both ends
  h.ev(`appMenuKey({key:'ArrowDown', preventDefault(){}})`); assert.equal(focused, 1);
  h.ev(`appMenuKey({key:'ArrowUp', preventDefault(){}})`); assert.equal(focused, 0);
  h.ev(`appMenuKey({key:'ArrowUp', preventDefault(){}})`); assert.equal(focused, 2);
  h.ev(`appMenuKey({key:'Home', preventDefault(){}})`); assert.equal(focused, 0);
  h.ev(`appMenuKey({key:'End', preventDefault(){}})`); assert.equal(focused, 2);
  h.ev(`appMenuKey({key:'a', preventDefault(){ throw new Error('a letter is not ours'); }})`);
  // a setting row keeps it open, a command row closes it and hands the focus back
  const stay = stubEl(); stay.classList.contains = c => c === 'stay';
  const row = stubEl(); row.classList.contains = () => false;
  h.ctx.__t = { closest: () => stay }; h.ev(`appMenuClick({target: __t})`); assert.equal(h.ev(`appMenuOpen()`), true);
  h.ctx.__t = { closest: () => row }; h.ev(`appMenuClick({target: __t})`); assert.equal(h.ev(`appMenuOpen()`), false);
  assert.equal(btn.attributes['aria-expanded'], 'false');
  // a command button on a setting row (Refresh, on the Auto-refresh row) is found before its row, and closes
  const cmd = stubEl(); cmd.classList.contains = () => false;
  h.ev(`openAppMenu(document.getElementById('appMenuBtn'))`);
  h.ctx.__t = { closest: sel => (sel.split(',')[0].trim() === '.appmenu-cmd' ? cmd : stay) };
  h.ev(`appMenuClick({target: __t})`); assert.equal(h.ev(`appMenuOpen()`), false);
  // the button toggles
  h.ev(`toggleAppMenu(document.getElementById('appMenuBtn'))`); assert.equal(h.ev(`appMenuOpen()`), true);
  h.ev(`toggleAppMenu(document.getElementById('appMenuBtn'))`); assert.equal(h.ev(`appMenuOpen()`), false);
  // it is not a reason to hold refreshes
  h.ev(`openAppMenu(document.getElementById('appMenuBtn'))`);
  assert.equal(h.ev(`paused()`), false);
});

test('a queued update badges the Refresh button and the ☰ button alike, and applying it clears both', () => {
  fresh({}, [S('a', 'A')]);
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  h.ev(`store.autoRefresh=false`);
  h.ev(`onSessions(${JSON.stringify([S('a', 'A'), S('b', 'B'), S('c', 'C')])})`);
  for (const id of ['badge', 'menubadge']) {
    assert.equal(els[id].style.display, 'inline-block', id);
    assert.equal(els[id].textContent, '+2', id);
  }
  h.ev(`manualRefresh()`);
  for (const id of ['badge', 'menubadge']) assert.equal(els[id].style.display, 'none', id);
  assert.deepEqual(h.j(`sessions.map(s=>s.id)`), ['a', 'b', 'c']);
});

// ---- toolbar: the top row's layout ----
test('Clear filters sits on the top row, straight after the folders label; the label is 10% narrower', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const top = html.slice(html.indexOf('<div class="row rowtop">'), html.indexOf('<div class="row rowfilter"'));
  const filters = html.slice(html.indexOf('<div class="row rowfilter"'), html.indexOf('id="hiddenPanel"'));
  assert.ok(!filters.includes('id="clearfilters"'), 'the filter row still has Clear filters');
  // the folders label, then Clear filters, then the right-anchored group — so it hugs the label, not the right edge
  const root = top.indexOf('id="root"'), clear = top.indexOf('id="clearfilters"'), end = top.indexOf('class="toolend"');
  assert.ok(root >= 0 && root < clear && clear < end, 'Clear filters is not between the folders label and the right-hand group');
  assert.match(top.slice(clear), /^id="clearfilters" onclick="clearAllFilters\(\)"/);
  assert.match(html, /\.rootlbl\{flex:0 1 398px; min-width:108px;/);
});

// ---- the Code filter's label is the card's branches icon ----
test('the Code filter is labelled with the icon a card\'s branches button carries, and the label carries its tooltip', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const lbl = html.slice(html.indexOf('<label id="codefilterlbl"'), html.indexOf('</label>', html.indexOf('<label id="codefilterlbl"')));
  assert.ok(lbl.includes(h.ev(`MENU_IC.worktree`)), 'the label does not draw MENU_IC.worktree');
  assert.doesNotMatch(lbl.replace(/<[^>]*>/g, ''), /Code/);                          // the word is gone...
  assert.match(lbl, /id="codefilter"[^>]*aria-label="Code filter"/);                // ...but a screen reader still gets it
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  h.ev(`codeFilter=null; updateCodeFilterUI()`);
  assert.match(els.codefilterlbl.title, /filter is off/);
  h.ev(`cycleCodeFilter()`);
  assert.equal(els.codefilterlbl.title, els.codefilter.title);
  assert.match(els.codefilterlbl.title, /only cards whose session committed code/);
});

// ---- the Hidden panel's heading stays put ----
test('the Hidden panel heading, with its order dropdown and close button, is pinned while the cards scroll', () => {
  fresh({ a: { bucket: 'b0', hidden: true } }, [S('a', 'A')]);
  const panel = stubEl();
  h.ctx.document.getElementById = id => (id === 'hiddenPanel' ? panel : stubEl());
  h.ev(`showHidden=true; renderHidden(true)`);
  const head = panel.innerHTML.slice(0, panel.innerHTML.indexOf('id="hiddencards"'));
  assert.match(head, /^<div class="row hidhead">/);
  assert.ok(head.includes('id="hiddenorder"') && head.includes('id="hiddenclose"'), 'the controls are not in the pinned row');
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const rule = (html.match(/#hiddenPanel \.hidhead\{[^}]*\}/) || [''])[0];
  assert.match(rule, /position:sticky; top:-8px;/);
  assert.match(rule, /background:var\(--surface\)/);                    // opaque, so cards don't show through
});

// ---- maintenance: what a row is, and opening it in VS Code ----
test('a session card remembers its title while the transcript is on disk, and only a card that exists', () => {
  fresh({ a: { bucket: 'b1', notes: 'kept' }, item1: { bucket: 'b0', nonClaude: true, title: 'An item' } }, [], { bridge: true });
  h.ev(`applySessions(${JSON.stringify([S('a', 'Title A'), S('b', 'Title B')])})`);
  assert.equal(h.ev(`store.cards.a.title`), 'Title A');
  assert.equal(h.ev(`'b' in store.cards`), false);                 // a title alone never makes a card
  assert.equal(h.ev(`store.cards.item1.title`), 'An item');        // an item's title is the user's
  assert.equal(h.ev(`flushSave()`), true);                          // the title change was saved
  h.ev(`applySessions(${JSON.stringify([S('a', 'Title A')])})`);
  assert.equal(h.ev(`flushSave()`), false);                         // same title, nothing to save
  h.ev(`applySessions(${JSON.stringify([S('a', 'Renamed')])})`);
  assert.equal(h.ev(`store.cards.a.title`), 'Renamed');
  assert.equal(h.ev(`hasUserContent({title:'Renamed', bucket:'b0', tags:[]})`), false);   // ...and is not content
  assert.equal(h.ev(`cardLabel('a')`), 'a - Renamed');
  h.ev(`sessions=[]`);
  assert.equal(h.ev(`cardLabel('a')`), 'a - Renamed');              // the remembered title outlives the file
});

test('the maintenance rows say what a card holds, and offer VS Code only while the transcript is on disk', () => {
  fresh({
    live: { bucket: 'b1', deleted: true, description: 'ask Bob about 2 missing fields', tags: ['alpha'] },
    gone: { bucket: 'b0', deleted: true, title: 'Remembered title', notes: '\n- **first** point\n- second' },
    orphan: { bucket: 'b0', description: 'call back on Monday', tags: ['alpha', 'beta'], hidden: true },
    head: { bucket: 'b0', notes: '## A heading\n\nbody' },
    item1: { bucket: 'b0', nonClaude: true, title: 'An item', deleted: true },
  }, [S('live', 'Live one')], { bridge: true });
  assert.equal(h.ev(`maintGist('live')`), 'ask Bob about 2 missing fields · tags: alpha');
  assert.equal(h.ev(`maintGist('gone')`), 'first point');            // the first line of the notes, Markdown shed
  assert.equal(h.ev(`maintGist('head')`), 'A heading');
  assert.equal(h.ev(`maintGist('orphan')`), 'call back on Monday · tags: alpha, beta');
  assert.equal(h.ev(`maintGist('nothing')`), '');
  assert.match(h.ev(`maintTip('orphan')`), /^orphan\nStatus: call back on Monday\nTags: alpha, beta$/);
  assert.equal(h.ev(`maintClip('x'.repeat(100), 90).length`), 90);
  assert.equal(h.ev(`maintClip('short', 90)`), 'short');
  assert.equal(h.ev(`cardLabel('gone')`), 'gone - Remembered title');
  let html = '';
  h.ctx.document.getElementById = id => { const e = stubEl(); if (id === 'maintBody') Object.defineProperty(e, 'innerHTML', { set(v) { html = v; }, get() { return html; } }); return e; };
  h.ev(`renderMaintenance()`);
  assert.match(html, /data-vscode-row="live"/);                                          // on disk: a live button
  assert.match(html, /<button class="iconbtn-card" disabled title="The transcript is no longer on disk/);   // gone: greyed, and it says why
  assert.doesNotMatch(html, /data-vscode-row="gone"/);
  assert.equal((html.match(/disabled title="The transcript/g) || []).length, 1);   // only the session card whose file has gone: an item never had one
  assert.match(html, /maint-vs-spacer/);
  assert.match(html, /maint-gist">ask Bob about 2 missing fields · tags: alpha</);
  assert.match(html, /Add all projects/);                                                 // the way back for a session in an unwatched folder
  h.ev(`resumeFromMaintenance('live')`);
  assert.ok(h.posted().some(m => m.type === 'openVsCode' && m.id === 'live'));
  assert.equal(h.ev(`store.vsCodeMru[0]`), 'live');
});

// One card's clickable controls, wired the way every view wires them, with each
// listener kept by attribute and event type. fire() sends one event and says
// whether its default was taken away.
function wiredControls(...attrs) {
  const on = {}, els = {};
  for (const attr of attrs) {
    const e = stubEl(); e.attributes[attr] = '';
    e.addEventListener = (t, fn) => { (on[attr] ||= {})[t] = fn; };
    els[attr] = e;
  }
  const scope = stubEl();
  scope.querySelectorAll = sel => attrs.filter(a => sel === `[${a}]`).map(a => els[a]);
  h.fn('wireSharedCardControls')(scope);
  const fire = (attr, id, type, mods = {}) => {
    els[attr].attributes[attr] = id;
    let prevented = false;
    on[attr][type]?.({ button: 0, stopPropagation() {}, preventDefault() { prevented = true; }, ...mods });
    return prevented;
  };
  return { fire, click: (attr, id, mods) => fire(attr, id, 'click', mods), middle: (attr, id) => fire(attr, id, 'auxclick', { button: 1 }) };
}

test('a card title or </> badge resumes the session; ctrl+click or a middle-click only makes it <1/>', () => {
  fresh({}, [S('a', 'A'), S('b', 'B'), S('c', 'C')], { bridge: true });
  h.ev(`recordVsCodeOpen('a'); recordVsCodeOpen('b'); recordVsCodeOpen('c');`);   // <3/> a, <2/> b, <1/> c
  const { fire, click, middle } = wiredControls('data-vscode', 'data-vscode-title');
  const opened = () => h.posted().filter(m => m.type === 'openVsCode').map(m => m.id);

  click('data-vscode-title', 'a', { ctrlKey: true });
  assert.deepEqual(h.j(`store.vsCodeMru`), ['a', 'c', 'b']);   // skipped to the front...
  assert.deepEqual(opened(), []);                              // ...without opening it
  click('data-vscode', 'b', { metaKey: true });                // ⌘ on a Mac, on the badge
  assert.deepEqual(h.j(`store.vsCodeMru`), ['b', 'a', 'c']);
  assert.deepEqual(opened(), []);
  assert.equal(h.ev(`cardOf('b').vsCodeOpened`), true);        // counts as resumed for the Recent filter

  // The mouse wheel's press, with no key held, skips the same way, on either control.
  assert.equal(fire('data-vscode', 'c', 'mousedown', { button: 1 }), true);   // no autoscroll
  assert.equal(fire('data-vscode', 'c', 'mousedown', { button: 0 }), false);  // a left press is left alone
  middle('data-vscode', 'c');
  assert.deepEqual(h.j(`store.vsCodeMru`), ['c', 'b', 'a']);
  middle('data-vscode-title', 'a');
  assert.deepEqual(h.j(`store.vsCodeMru`), ['a', 'c', 'b']);
  assert.deepEqual(opened(), []);
  fire('data-vscode-title', 'b', 'auxclick', { button: 2 });   // the right button isn't the wheel
  assert.deepEqual(h.j(`store.vsCodeMru`), ['a', 'c', 'b']);

  click('data-vscode', 'c');                                   // a plain click still resumes
  click('data-vscode-title', 'a');
  assert.deepEqual(opened(), ['c', 'a']);
  assert.deepEqual(h.j(`store.vsCodeMru`), ['a', 'c', 'b']);
  assert.match(h.ev(`vscodeBtnHtml(sessions[0], false)`), /Ctrl\+click or middle-click to make it &lt;1\/&gt; without opening it/);
  assert.match(h.ev(`titleRowHtml(sessions[0], false, false)`), /Ctrl\+click or middle-click to make it &lt;1\/&gt; without opening it/);
});

test('ctrl+click or a middle-click on "Card last edited" makes it now, and Undo puts the old stamp back', () => {
  const old = new Date(Date.now() - 3 * 86400e3).toISOString();
  fresh({ a: { bucket: 'b1', notes: 'kept', lastEditedUtc: old } }, [S('a', 'A', old)]);
  // The stamp carries the control on the card and in the maximised view.
  assert.match(h.ev(`editedStampHtml('a', cardOf('a'))`), /data-touch="a"[^>]*title="Ctrl\+click or middle-click \(or T with the card selected\) to make it now/);
  const { fire, click, middle } = wiredControls('data-touch');
  h.ev(`dayFilterKeys=new Set(['m15'])`);
  const in15m = () => h.ev(`inSelectedDay(sessions[0])`);
  assert.equal(in15m(), false);

  // A plain click is the card's, which opens it: the stamp stays and nothing stops it.
  let stopped = false;
  click('data-touch', 'a', { stopPropagation() { stopped = true; } });
  assert.equal(h.ev(`store.cards.a.lastEditedUtc`), old);
  assert.equal(stopped, false);

  click('data-touch', 'a', { ctrlKey: true });
  const now = h.ev(`store.cards.a.lastEditedUtc`);
  assert.ok(Date.now() - Date.parse(now) < 5000);
  assert.equal(in15m(), true);                                  // back under 15m
  assert.equal(h.ev(`store.cards.a.notes`), 'kept');            // nothing else changed
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.a.lastEditedUtc`), old);

  assert.equal(fire('data-touch', 'a', 'mousedown', { button: 1 }), true);
  middle('data-touch', 'a');                                    // the wheel, no key held
  assert.equal(in15m(), true);
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.a.lastEditedUtc`), old);
});

test('a card never edited says "never", and T touches the selected card, which Undo takes back', () => {
  const old = new Date(Date.now() - 3 * 86400e3).toISOString();
  fresh({ b: { bucket: 'b1', lastEditedUtc: old } }, [S('a', 'A', old), S('b', 'B', old)]);
  h.ctx.CSS = { escape: s => s };
  // 'a' has nothing in the store, so it has no stamp — but still a stamp to touch.
  assert.match(h.ev(`editedStampHtml('a', cardOf('a'))`), /data-touch="a"[^>]*>Card last edited: never</);
  h.ev(`dayFilterKeys=new Set(['m15'])`);
  const in15m = id => h.ev(`inSelectedDay(sessions.find(s=>s.id==='${id}'))`);
  const press = (key, mods = {}) => {
    const e = { key, ctrlKey: false, metaKey: false, altKey: false, target: { closest: () => null }, prevented: false, preventDefault() { this.prevented = true; }, ...mods };
    h.fn('cardKeydown')(e);
    return e;
  };

  h.ev(`selectedId='a'`);
  assert.equal(press('t').prevented, true);
  assert.equal(in15m('a'), true);
  assert.ok(h.ev(`store.cards.a.lastEditedUtc`));
  assert.match(h.ev(`editedStampHtml('a', cardOf('a'))`), /Card last edited: (?!never)/);
  h.ev(`undo()`);
  assert.equal(h.ev(`'a' in store.cards`), false);              // back to no entry at all

  h.ev(`selectedId='b'`);
  press('T');                                                   // Shift (or Caps Lock) too
  assert.equal(in15m('b'), true);
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.b.lastEditedUtc`), old);
  press('t', { ctrlKey: true });                                // Ctrl+T is not T
  assert.equal(h.ev(`store.cards.b.lastEditedUtc`), old);
});

test('the first state push names the cards of the sessions it carries', () => {
  fresh({ a: { bucket: 'b1', notes: 'kept' } }, [], { bridge: true });
  h.ev(`chrome.webview.listeners[0]({data:{type:'state', payload:{sessions:${JSON.stringify([S('a', 'Title A'), S('b', 'Title B')])}, store:store, roots:['C:/p/one'], diagnostic:null}}})`);
  assert.equal(h.ev(`store.cards.a.title`), 'Title A');
  assert.equal(h.ev(`'b' in store.cards`), false);
  assert.equal(h.ev(`flushSave()`), true);
});

// ---- tag chips: the OR/AND switch ----
test('ticked tag chips OR by default and AND when the switch says so; a crossed chip wins either way', () => {
  h.ev(`sessions=${JSON.stringify([S('s1', 'One'), S('s2', 'Two'), S('s3', 'Both'), S('s4', 'None')])}`);
  h.ev(`ensureCard('s1').tags=['alpha']; ensureCard('s2').tags=['beta']; ensureCard('s3').tags=['alpha','beta'];`);
  const passing = () => h.j(`sessions.filter(s => passesTagFilter(cardOf(s.id))).map(s => s.id)`);
  assert.equal(h.ev(`tagFilterMode()`), 'or');                                    // the default, and what an absent key reads as
  h.ev(`tagFilter.set('alpha', true); tagFilter.set('beta', true);`);
  assert.deepEqual(passing(), ['s1', 's2', 's3']);                                 // OR: either tag
  h.ev(`setTagFilterMode('and')`);
  assert.equal(h.ev(`store.tagFilterMode`), 'and');
  assert.deepEqual(passing(), ['s3']);                                             // AND: both tags on the one card
  h.ev(`tagFilter.set('beta', false)`);                                            // crossing beta hides s3 under AND too
  assert.deepEqual(passing(), ['s1']);
  h.ev(`tagFilter.clear(); tagFilter.set('alpha', true);`);                        // one ticked chip reads the same both ways
  assert.deepEqual(passing(), ['s1', 's3']);
  h.ev(`setTagFilterMode('or')`);
  assert.deepEqual(passing(), ['s1', 's3']);
  h.ev(`setTagFilterMode('sideways')`);                                            // an unknown value means OR
  assert.equal(h.ev(`store.tagFilterMode`), 'or');
  h.ev(`store.tagFilterMode='weird'; normaliseStore();`);                         // and so does a hand-edited store
  assert.equal(h.ev(`store.tagFilterMode`), 'or');
});

test('the OR/AND switch is saved, survives Clear filters, and comes back with Reapply', () => {
  fresh({}, [], { bridge: true });
  h.ev(`setTagFilterMode('and')`);
  assert.equal(h.ev(`flushSave()`), true);
  assert.equal(h.posted().at(-1).store.tagFilterMode, 'and');                     // persisted, like the Recent and Type filters
  assert.equal(h.ev(`anyFilterActive()`), false);                                  // the switch alone filters nothing
  h.ev(`tagFilter.set('alpha', true); tagFilter.set('beta', true); updateClearFiltersUI();`);   // ticking chips takes the snapshot
  assert.match(h.ev(`describeFilters(prevFilters)`), /tags alpha and beta/);
  h.ev(`applyFilters(null)`);                                                      // Clear filters: the chips go, the switch stays
  assert.equal(h.ev(`tagFilter.size`), 0);
  assert.equal(h.ev(`store.tagFilterMode`), 'and');
  h.ev(`setTagFilterMode('or'); applyFilters(prevFilters);`);                     // Reapply: the chips come back, read the way they were
  assert.deepEqual(h.j(`[...tagFilter]`), [['alpha', true], ['beta', true]]);
  assert.equal(h.ev(`store.tagFilterMode`), 'and');
  h.ev(`setTagFilterMode('or')`);
  assert.match(h.ev(`describeFilters(snapshotFilters())`), /tags alpha or beta/);
});

// ---- the open card, kept when an edit takes it out of the filters ----
// Elements kept by id, and `drawn`: the cards the last render built under one of
// them (the board unless told otherwise), by id, with their classes. The fake DOM
// keeps every render's children, so reading them clears them for the next.
function keptBoard() {
  const els = {};
  h.ctx.CSS = { escape: s => s };
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  const drawn = (root = els.board) => {
    const out = {};
    const walk = e => { if (e.dataset && e.dataset.cardId) out[e.dataset.cardId] = e.className; (e.children || []).forEach(walk); };
    if (root) { walk(root); root.children.length = 0; }
    return out;
  };
  return { els, drawn };
}
const ids = d => Object.keys(d).sort();

test('untagging the tag the board is filtered on keeps the open card, dashed, so it can still be hidden', () => {
  fresh({ s1: { bucket: 'b0', tags: ['alpha'] }, s2: { bucket: 'b0', tags: ['alpha'] }, s3: { bucket: 'b0', tags: [] } }, [S('s1', 'One'), S('s2', 'Two'), S('s3', 'Three')]);
  const { drawn } = keptBoard();
  h.ev(`tagFilter.set('alpha', true); openId='s1'; render();`);
  assert.deepEqual(ids(drawn()), ['s1', 's2']);
  h.ev(`untag('s1','alpha')`);                                                     // out of the filter...
  const d = drawn();
  assert.deepEqual(ids(d), ['s1', 's2']);                                          // ...and still on the board
  assert.match(d.s1, /\bkept\b/);
  assert.doesNotMatch(d.s2, /\bkept\b/);
  h.ev(`hideCard('s1')`);                                                          // the next thing done to it
  assert.equal(h.ev(`store.cards.s1.hidden`), true);
  assert.deepEqual(ids(drawn()), ['s2']);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  assert.match(html, /\.card\.kept[^{]*\{[^}]*outline:2px dashed/);
});

test('the kept card goes when it is closed or another card opens, and an undo makes it an ordinary open card again', () => {
  fresh({ s1: { bucket: 'b0', tags: ['alpha'] }, s2: { bucket: 'b0', tags: ['alpha'] } }, [S('s1', 'One'), S('s2', 'Two')]);
  const { drawn } = keptBoard();
  h.ev(`tagFilter.set('alpha', true); openId='s1'; render(); untag('s1','alpha');`);
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`undo()`);                                                                  // the tag is back
  assert.doesNotMatch(drawn().s1, /\bkept\b/);
  h.ev(`untag('s1','alpha')`);
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`openId='s2'; render();`);                                                  // another card opened
  assert.deepEqual(ids(drawn()), ['s2']);
  h.ev(`addCardTag('s1','alpha',false); openId='s1'; render(); untag('s1','alpha');`);
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`openId=null; workId=null; render();`);                                     // clicked shut (wireCard clears both)
  assert.deepEqual(ids(drawn()), ['s2']);
});

test('a filter change ends the hold: the board follows the new filters, going back to the old ones does not renew it, and the next edit keeps it again', () => {
  fresh({ s1: { bucket: 'b0', tags: ['alpha'] }, s2: { bucket: 'b0', tags: ['alpha', 'beta'] } }, [S('s1', 'One'), S('s2', 'Two')]);
  const { drawn } = keptBoard();
  h.ev(`tagFilter.set('alpha', true); openId='s1'; render(); untag('s1','alpha');`);
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`tagFilter.set('beta', true); render();`);                                  // tick another chip
  assert.deepEqual(ids(drawn()), ['s2']);
  h.ev(`tagFilter.delete('beta'); render();`);                                     // and untick it
  assert.deepEqual(ids(drawn()), ['s2']);
  assert.equal(h.ev(`openId`), 's1');                                              // still open, just not drawn
  h.ev(`tagFilter.clear(); tagFilter.set('beta', false); render();`);              // filters it passes: open, not dashed
  const d = drawn();
  assert.deepEqual(ids(d), ['s1']);
  assert.doesNotMatch(d.s1, /\bkept\b/);
  h.ev(`addCardTag('s1','beta',false)`);                                           // crossed out: kept again
  assert.match(drawn().s1, /\bkept\b/);
});

test('editing away the words the search matched keeps the open card, and typing in the search box is a filter change', () => {
  fresh({ s1: { bucket: 'b0', notes: 'chase the invoice' }, s2: { bucket: 'b0', notes: 'invoice sent' } }, [S('s1', 'One'), S('s2', 'Two')]);
  const { els, drawn } = keptBoard();
  els.search = Object.assign(stubEl(), { value: 'invoice' });
  h.ev(`openId='s1'; render();`);
  assert.deepEqual(ids(drawn()), ['s1', 's2']);
  h.ev(`setNotes('s1','chase the payment'); render();`);                           // the field's blur is what renders
  const d = drawn();
  assert.deepEqual(ids(d), ['s1', 's2']);
  assert.match(d.s1, /\bkept\b/);
  els.search.value = 'sent';
  h.ev(`render()`);
  assert.deepEqual(ids(drawn()), ['s2']);
});

// Noon yesterday, so the Yesterday button ('d1') picks it out at any time of day.
const yday = () => { const y = new Date(); y.setDate(y.getDate() - 1); y.setHours(12, 0, 0, 0); return y.toISOString(); };

test('an edit to a card the Yesterday button picked out dates it today, and the open card stays until it closes', () => {
  fresh({}, [S('s1', 'One', yday())]);
  const { drawn } = keptBoard();
  h.ev(`dayFilterKeys=new Set(['d1']); openId='s1'; render();`);
  assert.deepEqual(ids(drawn()), ['s1']);
  h.ev(`setDesc('s1','waiting on the vendor'); render();`);
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`openId=null; workId=null; render();`);                                     // closed by a click away (02-bridge.js)
  assert.deepEqual(ids(drawn()), []);
});

test('Yesterday picked, a tag added from the +tag of a card that isn\'t open: it stays, dashed, until a click away', () => {
  const y = yday();
  fresh({ s1: { bucket: 'b1', lastEditedUtc: y }, s2: { bucket: 'b1', lastEditedUtc: y } }, [S('s1', 'One', y), S('s2', 'Two', y)]);
  const { drawn } = keptBoard();
  h.ev(`dayFilterKeys=new Set(['d1']); render();`);
  assert.deepEqual(ids(drawn()), ['s1', 's2']);
  h.ev(`tagPickerOpen='s1'; addCardTag('s1','alpha',false);`);                     // picked from the list under its +tag
  const d = drawn();
  assert.equal(h.ev(`openId`), null);
  assert.deepEqual(ids(d), ['s1', 's2']);                                          // dated today, and still here
  assert.match(d.s1, /\bkept\b/);
  h.ev(`addCardTag('s1','beta',false)`);                                           // so the next tag goes on the same card
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`workId=null; tagPickerOpen=null; render();`);                              // a click away (02-bridge.js) clears it
  assert.deepEqual(ids(drawn()), ['s2']);
});

test('dragging a card to another column under a day filter keeps it, and changing another card hands the hold over', () => {
  const y = yday();
  fresh({ s1: { bucket: 'b0', lastEditedUtc: y }, s2: { bucket: 'b0', lastEditedUtc: y } }, [S('s1', 'One', y), S('s2', 'Two', y)]);
  const { drawn } = keptBoard();
  h.ev(`dayFilterKeys=new Set(['d1']); render();`);
  h.ev(`moveCard('s1','b1')`);                                                     // what a drop between columns calls
  const d = drawn();
  assert.deepEqual(ids(d), ['s1', 's2']);
  assert.match(d.s1, /\bkept\b/);
  assert.equal(h.ev(`cardOf('s1').bucket`), 'b1');
  h.ev(`addCardTag('s2','alpha',false)`);                                          // now working on s2
  const e = drawn();
  assert.deepEqual(ids(e), ['s2']);
  assert.match(e.s2, /\bkept\b/);
  h.ev(`hideCard('s2')`);
  assert.equal(h.ev(`workId`), null);
  assert.deepEqual(ids(drawn()), []);
});

test('right-clicking a tag across the parked filter keeps the card, dashed, until a click away, whichever way the filter is set', () => {
  fresh({ s1: { bucket: 'b0', tags: ['alpha'], parkedTags: ['alpha'] }, s2: { bucket: 'b0', tags: ['alpha'], parkedTags: ['alpha'] }, s3: { bucket: 'b0', tags: ['alpha'] } },
    [S('s1', 'One'), S('s2', 'Two'), S('s3', 'Three')]);
  const { drawn } = keptBoard();
  h.ev(`parkedFilter=true; render();`);                                            // only parked cards
  assert.deepEqual(ids(drawn()), ['s1', 's2']);
  h.ev(`store.cards.s1.lastEditedUtc='2026-01-01T00:00:00.000Z'; toggleParkedTag('s1','alpha');`);   // unparked: out of the filter...
  const d = drawn();
  assert.equal(h.ev(`openId`), null);
  assert.deepEqual(ids(d), ['s1', 's2']);                                          // ...and still on the board
  assert.match(d.s1, /\bkept\b/);
  assert.equal(h.ev(`store.cards.s1.lastEditedUtc`), '2026-01-01T00:00:00.000Z'); // still not an edit
  h.ev(`toggleParkedTag('s1','alpha')`);                                           // right-clicked straight back
  assert.doesNotMatch(drawn().s1, /\bkept\b/);
  h.ev(`toggleParkedTag('s1','alpha')`);                                           // unparked again...
  assert.match(drawn().s1, /\bkept\b/);
  h.ev(`workId=null; render();`);                                                  // ...then a click away (02-bridge.js)
  assert.deepEqual(ids(drawn()), ['s2']);
  h.ev(`parkedFilter=false; render();`);                                           // parked cards off the board
  assert.deepEqual(ids(drawn()), ['s1', 's3']);
  h.ev(`toggleParkedTag('s3','alpha')`);                                           // parked: kept the same way
  const e = drawn();
  assert.deepEqual(ids(e), ['s1', 's3']);
  assert.match(e.s3, /\bkept\b/);
  h.ev(`workId=null; render();`);
  assert.deepEqual(ids(drawn()), ['s1']);
});

test('a change made in the maximised card keeps the card on the board when the view closes', () => {
  const y = yday();
  fresh({ s1: { bucket: 'b0', lastEditedUtc: y } }, [S('s1', 'One', y)]);
  const { drawn } = keptBoard();
  h.ev(`dayFilterKeys=new Set(['d1']); render(); openCardMax('s1');`);
  h.ev(`setNotes('s1','done'); closeCardMax();`);
  assert.match(drawn().s1, /\bkept\b/);
});

test('typing that takes the open card out of the filters paints the dashes in place, with no render', () => {
  fresh({ s1: { bucket: 'b0', notes: 'chase the invoice' } }, [S('s1', 'One')]);
  const { els, drawn } = keptBoard();
  els.search = Object.assign(stubEl(), { value: 'invoice' });
  h.ev(`openId='s1'; render();`);
  drawn();
  const cls = new Set();
  const card = { dataset: { cardId: 's1' }, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } };
  h.ctx.document.querySelectorAll = () => [card];
  h.ev(`setNotes('s1','chase the payment'); paintKept();`);                        // what the field's input handler runs
  assert.ok(cls.has('kept'));
  h.ev(`setNotes('s1','chase the invoice again'); paintKept();`);
  assert.ok(!cls.has('kept'));
});

test('a hidden card open in the Hidden panel is kept there the same way, and never drawn on the board', () => {
  fresh({ s1: { bucket: 'b0', tags: ['alpha'], hidden: true } }, [S('s1', 'One')]);
  const { els, drawn } = keptBoard();
  h.ev(`showHidden=true; tagFilter.set('alpha', true); openId='s1'; renderCards();`);
  assert.deepEqual(ids(drawn(els.hiddencards)), ['s1']);
  h.ev(`untag('s1','alpha')`);
  assert.match(drawn(els.hiddencards).s1, /\bkept\b/);
  assert.deepEqual(ids(drawn()), []);
});

// ---- a new item shows whatever the filters say, until they change ----
test('a new item made under filters that leave it out shows, dashed, through clicks away, until a filter changes', () => {
  fresh({}, [S('s1', 'One')]);
  const { drawn } = keptBoard();
  h.ev(`setTypeFilter('sessions')`);                                               // S: items filtered out
  assert.deepEqual(ids(drawn()), ['s1']);
  h.ev(`newItem()`);
  const a = h.ev(`openId`);
  let d = drawn();
  assert.deepEqual(ids(d), [a, 's1'].sort());                                      // there anyway...
  assert.match(d[a], /\bkept\b/);                                                  // ...and dashed, since nothing else holds it
  h.ev(`openId=null; workId=null; titleEditId=null; render();`);                   // a click away (02-bridge.js) doesn't drop it
  assert.match(drawn()[a], /\bkept\b/);
  h.ev(`newItem()`);                                                               // nor does making another
  const b = h.ev(`openId`);
  d = drawn();
  assert.deepEqual(ids(d), [a, b, 's1'].sort());
  assert.match(d[a], /\bkept\b/);
  assert.match(d[b], /\bkept\b/);
  h.ev(`setTypeFilter('items')`);                                                  // a filter change: they pass this one, so plain
  d = drawn();
  assert.deepEqual(ids(d), [a, b].sort());
  assert.doesNotMatch(d[a], /\bkept\b/);
  h.ev(`setTypeFilter('sessions')`);                                               // and going back doesn't renew the hold
  assert.deepEqual(ids(drawn()), ['s1']);
});

test('a new item the filters already let through is not dashed', () => {
  fresh({}, [S('s1', 'One')]);
  const { drawn } = keptBoard();
  h.ev(`tagFilter.set('alpha', false); render();`);                                // hide alpha: an untagged item passes
  h.ev(`newItem()`);
  const a = h.ev(`openId`);
  const d = drawn();
  assert.deepEqual(ids(d), [a, 's1'].sort());
  assert.doesNotMatch(d[a], /\bkept\b/);
});

test('a new item a search leaves out stays until the search changes; hiding it ends the hold', () => {
  fresh({ s1: { bucket: 'b0', notes: 'chase the invoice' } }, [S('s1', 'One')]);
  const { els, drawn } = keptBoard();
  els.search = Object.assign(stubEl(), { value: 'invoice' });
  h.ev(`newItem()`);
  const a = h.ev(`openId`);
  assert.match(drawn()[a], /\bkept\b/);
  h.ev(`hideCard(openId)`);                                                        // hidden: gone, and not into the Hidden panel's filtered view
  assert.deepEqual(ids(drawn()), ['s1']);
  h.ev(`restoreCard('${a}')`);                                                     // back from the Hidden panel...
  assert.deepEqual(ids(drawn()), ['s1']);                                          // ...but the hold doesn't come back with it
  h.ev(`newItem()`);
  const b = h.ev(`openId`);
  assert.deepEqual(ids(drawn()), [b, 's1'].sort());
  els.search.value = 'invoic';                                                     // typing in the search box is a filter change
  h.ev(`render()`);
  assert.deepEqual(ids(drawn()), ['s1']);
});

// ---- the Recent filter: the two sizes are the user's ----
// Elements kept by id, with a classList that remembers, so a test can read what
// updateRecentFilterUI and the sizes dialog left on them.
function recentEls() {
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= (() => {
    const e = stubEl(), cls = new Set();
    e.classList = { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
    return e;
  })());
  return els;
}
const mruOf = n => Array.from({ length: n }, (_, i) => 's' + (i + 1));   // s1 = the most recently resumed

test('the Recent sizes default to 5 and 10; a hand-edited pair is put in order, anything else falls back', () => {
  assert.deepEqual(h.j(`store.recentOpenSizes`), [5, 10]);                         // an absent key reads as the default
  const norm = (sizes, filter = 0) => h.j(`store.recentOpenSizes=${JSON.stringify(sizes)}; store.recentOpenFilter=${filter}; normaliseStore(); [store.recentOpenSizes, store.recentOpenFilter]`);
  assert.deepEqual(norm([20, 3], 20), [[3, 20], 20]);                              // wrong way round: sorted, and the filter on it kept
  assert.deepEqual(norm([1, 99], 1), [[1, 99], 1]);                                // both ends of the range
  for (const bad of [[5, 5], [0, 10], [5, 100], [2.5, 10], ['5', '10'], [5], [5, 10, 15], null, 'x'])
    assert.deepEqual(norm(bad), [[5, 10], 0], JSON.stringify(bad));
  assert.deepEqual(norm([5, 10], 7), [[5, 10], 0]);                                // a filter that isn't one of the sizes is Off
  assert.deepEqual(norm([5, 10], 10), [[5, 10], 10]);
});

test('the toolbar buttons read the sizes from the store, and click through to them', () => {
  const els = recentEls();
  h.ev(`store.recentOpenSizes=[3,25]; updateRecentFilterUI()`);
  assert.equal(els.recsmall.textContent, '3');
  assert.equal(els.reclarge.textContent, '25');
  assert.equal(els.reclarge.title, 'Only the last 25 sessions resumed in VS Code (<1/>..<25/>), and the cards never resumed from here — right-click to change the number');
  assert.equal(els.recoff.classList.contains('active'), true);
  h.ev(`setRecentFilterAt(1)`);
  assert.equal(h.ev(`store.recentOpenFilter`), 25);
  assert.equal(els.reclarge.classList.contains('active'), true);
  assert.equal(els.recoff.classList.contains('active'), false);
  h.ev(`setRecentFilterAt(1)`);                                                    // the lit one again clears it
  assert.equal(h.ev(`store.recentOpenFilter`), 0);
  h.ev(`store.recentOpenSizes=[1,2]; updateRecentFilterUI()`);
  assert.equal(els.recsmall.title, 'Only the session resumed most recently in VS Code (<1/>), and the cards never resumed from here — right-click to change the number');
  // ...and the markup carries no size of its own
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const ctl = html.slice(html.indexOf('<div id="recentfilter"'), html.indexOf('</div>', html.indexOf('<div id="recentfilter"')));
  assert.match(ctl, /id="recsmall" onclick="setRecentFilterAt\(0\)" oncontextmenu="beginRecentSizeEdit\(0,event\)"><\/button>/);
  assert.match(ctl, /id="reclarge" onclick="setRecentFilterAt\(1\)" oncontextmenu="beginRecentSizeEdit\(1,event\)"><\/button>/);
});

// A right-click on a size button swaps in a box; the box's listeners are caught
// so the test can type into it and press keys.
function recentEditBox() {
  const box = stubEl(), on = {}, cls = new Set();
  box.addEventListener = (t, fn) => { on[t] = fn; };
  box.remove = () => { box.removed = true; };
  box.classList = { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle: (c, v) => ((v ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)) };
  h.ctx.document.createElement = () => box;
  const type = v => { box.value = v; on.input(); };
  const key = k => { const e = { key: k, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; on.keydown(e); return e; };
  return { box, on, type, key };
}

test('right-clicking a Recent size retypes it in place: Enter applies, Escape cancels, a bad size stays put', () => {
  const els = recentEls();
  for (const id of ['recsmall', 'reclarge']) h.ctx.document.getElementById(id).parentNode = { insertBefore() {} };
  let ed = recentEditBox();
  const ctx = { preventDefault() { this.prevented = true; } };
  h.ctx.ctxEv = ctx;
  h.ev(`beginRecentSizeEdit(0, ctxEv)`);
  assert.equal(ctx.prevented, true);                                               // no browser menu
  assert.equal(ed.box.value, '5');
  assert.equal(els.recsmall.style.display, 'none');
  assert.equal(h.ev(`editorFocused`), true);                                       // holds back the background refresh
  ed.type('3');
  assert.equal(ed.key('Enter').prevented, true);
  assert.deepEqual(h.j(`store.recentOpenSizes`), [3, 10]);
  assert.equal(ed.box.removed, true);
  assert.equal(els.recsmall.style.display, '');
  assert.equal(h.ev(`editorFocused`), false);
  // past the larger size: the pair is sorted, the lit button follows its number
  h.ev(`setRecentFilter(3)`);
  ed = recentEditBox(); h.ev(`beginRecentSizeEdit(0)`); ed.type('40'); ed.key('Enter');
  assert.deepEqual(h.j(`store.recentOpenSizes`), [10, 40]);
  // the other size, or out of range: marked, kept open on Enter, dropped on blur
  ed = recentEditBox(); h.ev(`beginRecentSizeEdit(1)`);
  for (const bad of ['10', '0', '']) {
    ed.type(bad);
    assert.equal(ed.box.classList.contains('bad'), true, bad);
    ed.key('Enter');
    assert.equal(ed.box.removed, undefined, bad);
  }
  ed.type('1x2');
  assert.equal(ed.box.value, '12');                                                // digits only
  assert.equal(ed.box.classList.contains('bad'), false);
  ed.type('10'); ed.on.blur();
  assert.equal(ed.box.removed, true);
  assert.deepEqual(h.j(`store.recentOpenSizes`), [10, 40]);
  // a click away applies a good size; Escape drops one
  ed = recentEditBox(); h.ev(`beginRecentSizeEdit(1)`); ed.type('20'); ed.on.blur();
  assert.deepEqual(h.j(`store.recentOpenSizes`), [10, 20]);
  ed = recentEditBox(); h.ev(`beginRecentSizeEdit(1)`); ed.type('30'); ed.key('Escape');
  assert.deepEqual(h.j(`store.recentOpenSizes`), [10, 20]);
  assert.equal(ed.box.removed, true);
});

test('the history keeps 99; the badges count all of it, the filter only as far as its size', () => {
  h.ev(`sessions=${JSON.stringify([...mruOf(30), 'untracked'].map(id => S(id, id)))}; store.vsCodeMru=${JSON.stringify(mruOf(30))}`);
  assert.equal(h.ev(`vsCodeSeq('s10')`), 10);
  assert.equal(h.ev(`vsCodeSeq('s11')`), 11);                                      // 5 / 10 doesn't stop the count
  assert.equal(h.ev(`vsCodeSeq('s30')`), 30);
  assert.match(h.ev(`vscodeBtnHtml(sessions[10], false)`), /&lt;11\/&gt;/);
  assert.equal(h.ev(`vsCodeSeq('untracked')`), 0);
  assert.doesNotMatch(h.ev(`vscodeBtnHtml(sessions[30], false)`), /seqlabel/);    // never resumed: the plain code icon
  h.ev(`setRecentSizes(5, 20)`);
  assert.equal(h.ev(`vsCodeSeq('s21')`), 21);                                      // the sizes don't move the badges
  // the window, plus the one never resumed
  h.ev(`setRecentFilter(20)`);
  assert.deepEqual(h.j(`sessions.filter(inRecentOpen).map(s=>s.id)`), [...mruOf(20), 'untracked']);
  h.ev(`setRecentFilter(5)`);
  assert.deepEqual(h.j(`sessions.filter(inRecentOpen).map(s=>s.id)`), [...mruOf(5), 'untracked']);
  // the stale tint goes to the furthest-back badge showing: s5 under the filter, s30 without it
  h.ev(`computeStaleMarkers()`);
  assert.equal(h.ev(`staleSeq`), 5);
  h.ev(`setRecentFilter(0); computeStaleMarkers()`);
  assert.equal(h.ev(`staleSeq`), 30);
  // 99 kept on record, and a longer hand-edited list is cut to it
  h.ev(`store.vsCodeMru=[]; for(let i=1;i<=120;i++) recordVsCodeOpen('r'+i);`);
  assert.equal(h.ev(`store.vsCodeMru.length`), 99);
  assert.equal(h.ev(`store.vsCodeMru[0]`), 'r120');
  h.ev(`store.vsCodeMru=${JSON.stringify(mruOf(150))}; normaliseStore();`);
  assert.equal(h.ev(`store.vsCodeMru.length`), 99);
});

test('new sizes keep the lit button lit, take either order, are saved, and a bad pair changes nothing', () => {
  fresh({}, [], { bridge: true });
  h.ev(`setRecentFilter(10); setRecentSizes(15, 5)`);                              // either order
  assert.deepEqual(h.j(`store.recentOpenSizes`), [5, 15]);
  assert.equal(h.ev(`store.recentOpenFilter`), 15);                                // the right-hand button stays lit
  h.ev(`setRecentFilter(5); setRecentSizes(3, 15)`);
  assert.equal(h.ev(`store.recentOpenFilter`), 3);                                 // ...and so does the left
  h.ev(`setRecentFilter(0); setRecentSizes(4, 15)`);                               // Off stays Off
  assert.equal(h.ev(`store.recentOpenFilter`), 0);
  for (const [a, b] of [[4, 4], [0, 15], [4, 100], [4.5, 15], [NaN, 15]])
    assert.equal(h.ev(`setRecentSizes(${a}, ${b})`), false, `${a}, ${b}`);
  assert.deepEqual(h.j(`store.recentOpenSizes`), [4, 15]);
  assert.equal(h.ev(`flushSave()`), true);
  assert.deepEqual(h.posted().at(-1).store.recentOpenSizes, [4, 15]);
});

test('Reapply filters drops a Recent window whose size has since changed', () => {
  h.ev(`setRecentFilter(10); updateClearFiltersUI();`);
  assert.match(h.ev(`describeFilters(prevFilters)`), /last 10 resumed/);
  h.ev(`applyFilters(null); setRecentSizes(5, 15); applyFilters(prevFilters);`);
  assert.equal(h.ev(`store.recentOpenFilter`), 0);
  h.ev(`setRecentFilter(15); updateClearFiltersUI(); applyFilters(null); applyFilters(prevFilters);`);
  assert.equal(h.ev(`store.recentOpenFilter`), 15);                                // unchanged sizes: it comes back as it was
});

test('the Recent filter sizes dialog: filled from the store, OK held until the pair is good, Reset only fills the boxes', () => {
  const els = recentEls();
  h.ev(`store.recentOpenSizes=[3,25]; openRecentSizes()`);
  assert.equal(h.ev(`recentSizesOpen()`), true);
  assert.equal(h.ev(`paused()`), true);                                            // refreshes wait while it's up
  assert.equal(h.ev(`dialogOpen()`), true);                                        // and the board's keys stay out of it
  assert.equal(els.recentSizeA.value, '3');
  assert.equal(els.recentSizeB.value, '25');
  assert.equal(els.recentSizeA.max, '99');
  assert.match(els.recentSizesHint.textContent, /from 1 to 99/);
  assert.equal(els.recentSizesReset.textContent, 'Reset to 5 / 10');
  assert.equal(els.recentSizesOk.disabled, false);
  const typed = (a, b) => { els.recentSizeA.value = a; els.recentSizeB.value = b; return h.ev(`checkRecentSizes()`); };
  assert.equal(typed('7', '7'), false);
  assert.equal(els.recentSizesErr.textContent, 'The two sizes must differ.');
  assert.equal(els.recentSizesOk.disabled, true);
  for (const [a, b] of [['', '7'], ['0', '7'], ['7', '100'], ['2.5', '7'], ['x', '7']]) {
    assert.equal(typed(a, b), false, `${a}, ${b}`);
    assert.equal(els.recentSizesErr.textContent, 'Each size is a whole number from 1 to 99.');
  }
  h.ev(`confirmRecentSizes()`);                                                    // OK can't be forced past a bad pair
  assert.equal(h.ev(`recentSizesOpen()`), true);
  assert.deepEqual(h.j(`store.recentOpenSizes`), [3, 25]);
  h.ev(`fillRecentSizes(RECENT_SIZES_DEFAULT)`);                                  // Reset: the boxes only
  assert.equal(els.recentSizeA.value, '5');
  assert.equal(els.recentSizeB.value, '10');
  assert.deepEqual(h.j(`store.recentOpenSizes`), [3, 25]);
  assert.equal(els.recentSizesOk.disabled, false);
  assert.equal(els.recentSizesErr.textContent, '');
  typed(' 40 ', '8');                                                              // either order, spaces forgiven
  h.ev(`confirmRecentSizes()`);
  assert.equal(h.ev(`recentSizesOpen()`), false);
  assert.deepEqual(h.j(`store.recentOpenSizes`), [8, 40]);
  assert.equal(els.recsmall.textContent, '8');                                     // the toolbar follows at once
  assert.equal(els.reclarge.textContent, '40');
  h.ev(`openRecentSizes(); closeRecentSizes()`);                                   // Cancel leaves the store alone
  assert.deepEqual(h.j(`store.recentOpenSizes`), [8, 40]);
});

// ---- checklists in the summary notes ----
const CHECKLIST = '- [ ] Item 1\n- [ ] Item 2\n- [ ] Item 3';
const boxes = html => [...html.matchAll(/<input type="checkbox" class="md-task" data-task-line="(\d+)"( checked)? disabled>([^<]*)/g)]
  .map(m => ({ line: Number(m[1]), done: !!m[2], text: m[3] }));

test('a checklist item draws as a disabled box that knows its source line, in a quote or past a code block', () => {
  const src = '- [x] Done\n- [ ] Todo\n\n```\n- [ ] in code\n```\n> quoted\n> 1. [X] numbered\n* [ ]\n- [x]not a box\n- plain';
  const html = h.ev(`mdToHtml(${JSON.stringify(src)})`);
  assert.deepEqual(boxes(html), [
    { line: 0, done: true, text: 'Done' },
    { line: 1, done: false, text: 'Todo' },
    { line: 7, done: true, text: 'numbered' },                     // counted through the quote
    { line: 8, done: false, text: '' },
  ]);
  assert.ok(html.includes('<li>[x]not a box</li>') && html.includes('<li>plain</li>'));
  assert.ok(html.includes('<pre><code>- [ ] in code</code></pre>'));
  assert.equal((html.match(/<li class="task">/g) || []).length, 4);
});

// The completed stamp a tick writes, with the clock held still so it can be asserted.
const DONE_AT = ' [Completed: 30/09/26 17:14]';
const holdClock = () => { h.ctx.clock = () => '30/09/26 17:14'; };

test('ticking a box rewrites only its own line, line endings and all; a line that is no longer an item writes nothing', () => {
  holdClock();
  const mark = (src, line, done) => h.ev('setTaskMark')(src, line, done);
  assert.equal(mark('a\r\n- [ ] b\r\n> * [x] c', 1, true), 'a\r\n- [x] b' + DONE_AT + '\r\n> * [x] c');
  assert.equal(mark('a\r\n- [ ] b\r\n> * [x] c', 2, false), 'a\r\n- [ ] b\r\n> * [ ] c');
  assert.equal(mark('  12) [X] nested', 0, false), '  12) [ ] nested');
  assert.equal(mark('- [ ] b', 0, false), '- [ ] b');                    // already so: unchanged
  assert.equal(mark('a\n- [ ] b', 0, true), null);
  assert.equal(mark('- [ ] b', 3, true), null);
  assert.equal(mark('- [ ] b', NaN, true), null);
  // Every box the renderer draws is one this can write back to.
  const src = '> - [ ] q\n\n1. [x] n\n   - [ ] deep';
  for (const b of boxes(h.ev(`mdToHtml(${JSON.stringify(src)})`)))
    assert.notEqual(mark(src, b.line, !b.done), null, `line ${b.line}`);
});

test('a tick stamps when it was done on the end of the line, an untick takes it off, and a stamp already there is replaced', () => {
  holdClock();
  const mark = (src, line, done) => h.ev('setTaskMark')(src, line, done);
  const old = ' [Completed: 01/02/25 09:05]';
  assert.equal(mark('- [x] b' + old, 0, false), '- [ ] b');                        // unticked: the stamp goes
  assert.equal(mark('- [x] b' + old + '  ', 0, false), '- [ ] b');                  // trailing blanks with it
  assert.equal(mark('- [ ] b' + old, 0, true), '- [x] b' + DONE_AT);               // left on an open box: replaced, not doubled
  assert.equal(mark('- [x] b' + old, 0, true), '- [x] b' + DONE_AT);               // ticked again: the time moves on
  assert.equal(mark('- [ ] b  ', 0, true), '- [x] b' + DONE_AT);                    // one space before it, however many were there
  assert.equal(mark('- [ ]', 0, true), '- [x]' + DONE_AT);                          // an item with no words still gets one
  assert.equal(mark('- [x]' + DONE_AT, 0, false), '- [ ]');
  assert.equal(mark('> 1. [ ] q', 0, true), '> 1. [x] q' + DONE_AT);                // through quote and number
  // Only a stamp on the end is the box's: one written mid-line is just words.
  assert.equal(mark('- [x] b' + old + ' then c', 0, false), '- [ ] b' + old + ' then c');
  // The stamped line is still an item the renderer draws, and its words carry the stamp.
  assert.deepEqual(boxes(h.ev(`mdToHtml(${JSON.stringify(mark('- [ ] b', 0, true))})`)), [{ line: 0, done: true, text: 'b' + DONE_AT }]);
});

test('the stamp is the board’s own clock format, dd/MM/yy HH:mm, read off the real clock', () => {
  assert.match(h.ev('setTaskMark')('- [ ] b', 0, true), /^- \[x\] b \[Completed: \d{2}\/\d{2}\/\d{2} \d{2}:\d{2}\]$/);
});

test('Add checklist, while reading, puts the list on top with a rule under it: one rule, not two, above a pulled exchange', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ev(`maxId='s1'; mxNotesEdit=false; mxNotesScroll=500;`);
  h.ev(`addChecklist('s1')`);
  assert.equal(h.ev('store.cards.s1.notes'), CHECKLIST);
  assert.equal(h.ev('mxNotesScroll'), 0);                                // shown where it landed
  const notesAre = v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`);
  notesAre('\n\nMy notes');                                              // blank lines on top go
  h.ev(`addChecklist('s1')`);
  assert.equal(h.ev('store.cards.s1.notes'), CHECKLIST + '\n\n---\n\nMy notes');
  notesAre('---\n\n**[Pulled] Claude exchange**');
  h.ev(`addChecklist('s1')`);
  assert.equal(h.ev('store.cards.s1.notes'), CHECKLIST + '\n\n---\n\n**[Pulled] Claude exchange**');
});

test('Add checklist, while editing, goes in at the caret on lines of its own, with the first item\u2019s words selected', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: 'Before after', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  const ed = fakeTextarea('Before after', v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  h.ctx.document.getElementById = id => (id === 'mx-notes' ? ed : stubEl());
  h.ev(`maxId='s1'; mxNotesEdit=true;`);
  ed.selectionStart = 6; ed.selectionEnd = 7;                            // the space between the words
  h.ev(`addChecklist('s1')`);
  assert.equal(ed.value, 'Before\n' + CHECKLIST + '\nafter');
  assert.equal(h.ev('store.cards.s1.notes'), ed.value);
  assert.equal(ed.value.slice(ed.selectionStart, ed.selectionEnd), 'Item 1');
  // At the start of a line, and at the very end, no extra breaks are needed.
  ed.value = 'Top\n'; ed.selectionStart = ed.selectionEnd = 4;
  h.ev(`addChecklist('s1')`);
  assert.equal(ed.value, 'Top\n' + CHECKLIST);
});

test('F4 puts one "- [ ] " at the caret on an empty line, caret after it; on a line with anything on it, nothing', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  const ed = fakeTextarea('', v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  const f4 = (value, caret, end = caret) => {
    ed.value = value; ed.selectionStart = caret; ed.selectionEnd = end;
    return h.ev('insertChecklistItem')('s1', ed);
  };
  assert.equal(f4('', 0), true);                                             // empty notes
  assert.equal(ed.value, '- [ ] ');
  assert.deepEqual([ed.selectionStart, ed.selectionEnd], [6, 6]);           // caret after the space
  assert.equal(h.ev('store.cards.s1.notes'), '- [ ] ');                     // and saved
  assert.equal(f4('- [ ] One\n\nTwo', 10), true);                            // the blank line between two
  assert.equal(ed.value, '- [ ] One\n- [ ] \nTwo');
  assert.equal(ed.selectionStart, 16);
  assert.equal(f4('\nafter', 0), true);                                      // an empty first line
  assert.equal(ed.value, '- [ ] \nafter');
  assert.equal(f4('- [ ] One\n  ', 12), true);                               // spaces only: kept, so it nests
  assert.equal(ed.value, '- [ ] One\n  - [ ] ');
  // Anything on the line — before the caret, after it, or selected — and nothing changes.
  for (const [v, a, b] of [['text', 4], ['text', 0], ['a\nb', 1], ['a\nb', 2], ['- [ ] ', 6], ['\n\n', 0, 2]]) {
    assert.equal(f4(v, a, b), false, JSON.stringify([v, a, b]));
    assert.equal(ed.value, v);
  }
});

test('F4 is a summary notes key, and only bare F4: Alt+F4 and the rest are left to Windows', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  // An editor wired the way an open card's fields are, with its keydown handler caught.
  const wired = field => {
    const t = fakeTextarea('', null), on = {};
    t.addEventListener = (type, fn) => { on[type] = fn; };
    const scope = Object.assign(stubEl(), { querySelector: sel => (sel === '#ed' ? t : null) });
    h.ev('wireField')(scope, h.ev(field), { id: 's1' }, 'ed', () => {});
    const press = (mods = {}) => {
      const ev = { key: 'F4', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods, prevented: false, preventDefault() { this.prevented = true; } };
      on.keydown(ev);
      return ev.prevented;
    };
    return { t, press };
  };
  const notes = wired('F_NOTES');
  for (const m of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
    assert.equal(notes.press({ [m]: true }), false, m);
    assert.equal(notes.t.value, '', m);
  }
  assert.equal(notes.press(), true);
  assert.equal(notes.t.value, '- [ ] ');
  // The status note is wired by the same function, but it isn't rendered, so no box.
  const desc = wired('F_DESC');
  assert.equal(desc.press(), false);
  assert.equal(desc.t.value, '');
});

test('a tick lands in the notes; a box whose line has changed since it was drawn writes nothing and redraws', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: 'x\n' + CHECKLIST, hidden: false, deleted: false } }, [S('s1', 'One')]);
  holdClock();
  h.ev(`maxId='s1'; mxNotesEdit=false;`);
  h.ev(`tickNoteTask('s1', 2, true)`);
  assert.equal(h.ev('store.cards.s1.notes'), 'x\n- [ ] Item 1\n- [x] Item 2' + DONE_AT + '\n- [ ] Item 3');
  let drawn = 0;
  h.ctx.renderCardMax = () => { drawn++; };                                // counts the redraw
  h.ev(`tickNoteTask('s1', 0, true)`);                                     // line 0 is "x" now
  assert.equal(h.ev('store.cards.s1.notes'), 'x\n- [ ] Item 1\n- [x] Item 2' + DONE_AT + '\n- [ ] Item 3');
  assert.equal(drawn, 1);
  h.ev(`tickNoteTask('s1', 2, false)`);                                    // and back: the stamp goes with the tick
  assert.equal(h.ev('store.cards.s1.notes'), 'x\n' + CHECKLIST);
});

// ---- the checklist badge and the checklist filter ----
const CARD = notes => ({ bucket: 'b0', tags: [], description: '', notes, hidden: false, deleted: false });
const listsBoard = () => fresh({
  open: CARD('- [x] Write the notes\n- [ ] Ship'),
  done: CARD('# Done\n- [x] **All** of it\n\n> 1. [X] quoted too'),
  none: CARD('```\n- [ ] only in code\n```\nno boxes'),
}, [S('open', 'Open'), S('done', 'Done'), S('none', 'None')]);

test('a card’s checklists are read by the renderer: code blocks don’t count, quotes do, and the answer follows the notes', () => {
  listsBoard();
  assert.deepEqual(h.j(`checklistOf('open')`), { total: 2, done: 1, lists: [[{ done: true, line: 0, depth: 0, text: 'Write the notes', html: 'Write the notes' }, { done: false, line: 1, depth: 0, text: 'Ship', html: 'Ship' }]] });
  assert.deepEqual(h.j(`[checklistOf('done').total, checklistOf('done').done, checklistOf('done').lists.length]`), [2, 2, 2]);
  assert.equal(h.ev(`checklistOf('done').lists[0][0].text`), 'All of it');         // the markup comes off
  assert.equal(h.ev(`checklistOf('none')`), null);
  assert.equal(h.ev(`checklistOf('nobody')`), null);
  h.ev(`setNotes('open', ${JSON.stringify('- [x] Write the notes\n- [x] Ship')})`);
  assert.equal(h.ev(`checklistOf('open').done`), 2);                                // not the cached answer
});

test('the badge is an empty box while a box is left to tick and a ticked one after, and its tooltip lists every item', () => {
  listsBoard();
  h.ev(`setNotes('open', ${JSON.stringify('- [x] Write the notes\n- [ ] Ship\n  - [x] sub\n\nText\n\n* [ ] Second list')})`);
  const open = h.ev(`checklistBadgeHtml('open')`);
  assert.match(open, /^<button class="check-badge" data-checklist="open" data-tip="/);
  assert.ok(!/ title=/.test(open), 'no title: the browser would draw its own slow tooltip on top');
  assert.ok(open.includes(' aria-label="Checklist: 2 of 4 done"'));
  assert.ok(open.includes(h.ev('CHECK_IC.open') + '</svg>'));
  // A matched pair of colour emoji: ☑ asked for as one (U+FE0F), and ⬜, which is one anyway.
  const [done, todo] = ['\u2611\uFE0F ', '\u2B1C '];
  assert.equal(h.ev(`checklistTooltip(checklistOf('open'))`),
    `Checklist: 2 of 4 done\n\n${done}Write the notes\n${todo}Ship\n\u00a0\u00a0\u00a0${done}sub\n\n${todo}Second list\n\nClick the mouse button to edit the checklist`);
  assert.match(h.ev(`checklistBadgeHtml('done')`), /^<button class="check-badge done" data-checklist="done" data-tip="Checklist: all 2 done[^"]*" aria-label="Checklist: all 2 done"><svg class="ic" viewBox="0 0 24 24"><rect[^>]*\/><path d="m9 12 2 2 4-4"\/>/);
  assert.equal(h.ev(`checklistBadgeHtml('none')`), '');
  // Every title row carries it — board card, Hidden panel, maximised card — after the fork badges.
  assert.match(h.ev(`titleRowHtml(sessions.find(s=>s.id==='done'), false, false)`), /^<div class="card-top"><button class="check-badge done"/);
});

test('a long run of checklist items stops the tooltip at the cap and counts the rest', () => {
  fresh({ s1: CARD(Array.from({ length: 45 }, (_, i) => `- [ ] Task ${i + 1}`).join('\n')) }, [S('s1', 'One')]);
  const tip = h.ev(`checklistTooltip(checklistOf('s1'))`).split('\n');
  assert.equal(tip.filter(l => l.startsWith('\u2B1C')).length, 40);
  assert.deepEqual(tip.slice(-4), ['', '…and 5 more', '', 'Click the mouse button to edit the checklist']);
});

// A stand-in for one drawn badge: its class, tooltip, name and icon, as paintChecklistBadges sets them.
function fakeBadge(id) {
  const svg = { innerHTML: '' }, cls = new Set(), attrs = { 'data-checklist': id, 'data-tip': '', 'aria-label': '' };
  return { svg, cls, attrs, getAttribute: n => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = String(v); }, querySelector: () => svg,
           classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) } };
}

test('a tick repaints every badge of that card in place, and the maximised card’s box and open editor with it', () => {
  fresh({ s1: CARD('- [x] a\n- [ ] b'), s2: CARD('- [ ] other') }, [S('s1', 'One'), S('s2', 'Two')]);
  const badges = [fakeBadge('s1'), fakeBadge('s1'), fakeBadge('s2')];            // two copies of s1's, and another card's
  const box = { checked: false, getAttribute: () => '1' };
  h.ctx.document.querySelectorAll = sel => (sel === '.check-badge[data-checklist]' ? badges : sel === '#mx-notes-view input.md-task' ? [box] : []);
  const ed = fakeTextarea('- [x] a\n- [ ] b');
  h.ctx.document.getElementById = id => (id === 'mx-notes' ? ed : stubEl());
  h.ev(`maxId='s1'; mxNotesEdit=true;`);
  h.ctx.renderCardMax = () => assert.fail('the card was redrawn');
  holdClock();
  assert.equal(h.ev(`setChecklistItem('s1', 1, true)`), true);
  assert.equal(h.ev('store.cards.s1.notes'), '- [x] a\n- [x] b' + DONE_AT);
  assert.equal(ed.value, '- [x] a\n- [x] b' + DONE_AT);                           // so its next keystroke keeps the tick
  assert.equal(box.checked, true);
  for (const b of badges.slice(0, 2)) {
    assert.ok(b.cls.has('done'));
    assert.equal(b.svg.innerHTML, h.ev('CHECK_IC.done'));
    assert.match(b.attrs['data-tip'], /^Checklist: all 2 done/);
    assert.equal(b.attrs['aria-label'], 'Checklist: all 2 done');
  }
  assert.equal(badges[2].attrs['data-tip'], '');                                  // another card's: left alone
  assert.equal(h.ev(`setChecklistItem('s1', 5, true)`), false);                   // no such line: nothing written
  assert.equal(h.ev('store.cards.s1.notes'), '- [x] a\n- [x] b' + DONE_AT);
});

test('the badge’s hover list is the report’s tooltip: up in 120ms, gone off the badge or on a press, and the report’s own left alone', async () => {
  const on = {};
  h.ctx.document.addEventListener = (t, fn) => { on[t] = fn; };
  h.ctx.document.documentElement.addEventListener = (t, fn) => { on['page-' + t] = fn; };
  const shown = [];
  h.ctx.brepTipShow = el => shown.push(el);
  h.ev('wireChecklistTips()');
  const badge = fakeBadge('s1');
  badge.cls.add('check-badge');
  const inBadge = { closest: sel => (sel === '.check-badge[data-tip]' ? badge : null) };   // its icon, say
  const offBadge = { closest: () => null };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  on.mouseover({ target: inBadge });
  await wait(60);
  assert.equal(shown.length, 0);                                                    // not yet
  on.mouseover({ target: inBadge });                                                // moving about on it doesn't restart the wait
  await wait(90);
  assert.deepEqual(shown, [badge]);
  on.mouseover({ target: offBadge });
  assert.equal(h.ev('brepTipFor'), null);
  on.mouseover({ target: inBadge });
  on.mousedown({});                                                                 // the click that opens the popup
  assert.equal(h.ev('brepTipFor'), null);
  on.mouseover({ target: inBadge });
  on['page-mouseleave']({});                                                        // out of the window
  assert.equal(h.ev('brepTipFor'), null);
  // With the checklist popup up the list is already showing: the pointer still on the
  // badge after the click that opened it brings no tooltip back. A ⋯ menu doesn't count.
  h.ev(`cardMenuKind='checklist'; cardMenuId='s1';`);
  on.mouseover({ target: inBadge });
  assert.equal(h.ev('brepTipFor'), null);
  await wait(130);
  assert.equal(shown.length, 1);
  h.ev(`cardMenuKind='menu';`);
  on.mouseover({ target: inBadge });
  assert.equal(h.ev('brepTipFor'), badge);
  h.ev(`brepTipHide(); cardMenuKind=null; cardMenuId=null;`);
  // The branches report shares the tooltip: a pointer that isn't on a badge leaves its tip showing.
  h.ctx.__row = Object.assign(stubEl(), { classList: { contains: () => false } });
  h.ev('brepTipFor=__row');
  on.mouseover({ target: offBadge });
  on.mousedown({});
  assert.equal(h.ev('brepTipFor'), h.ctx.__row);
  await wait(130);
  assert.equal(shown.length, 1);                                                    // and nothing left queued
});

// A row of sibling nodes, enough for repaintTaskWords to walk and splice: each one's
// nextSibling, remove() and after() work on the array itself.
function chain(nodes) {
  for (const n of nodes) {
    Object.defineProperty(n, 'nextSibling', { get: () => nodes[nodes.indexOf(n) + 1] || null, configurable: true });
    n.remove = () => nodes.splice(nodes.indexOf(n), 1);
    n.after = (...add) => { nodes.splice(nodes.indexOf(n) + 1, 0, ...add); chain(nodes); };
  }
  return nodes;
}
const node = (nodeName, textContent = '') => ({ nodeName, textContent });

test('a tick in the rendered notes swaps the item’s words for the stamped ones, and leaves a list nested under it alone', () => {
  const live = chain([Object.assign(node('INPUT'), { parentNode: {}, getAttribute: () => '3' }), node('#text', 'old words'), node('BR'), node('#text', 'more'), node('UL', 'nested')]);
  const drawn = chain([node('INPUT'), node('#text', 'new words' + DONE_AT), node('UL', 'drawn nested')]);
  let asked = '', html = '';
  h.ctx.document.createElement = () => ({ set innerHTML(v) { html = v; }, querySelector: sel => { asked = sel; return drawn[0]; } });
  h.ev('repaintTaskWords')(live[0], '- [x] new words');
  assert.equal(asked, 'input.md-task[data-task-line="3"]');
  assert.equal(html, h.ev(`mdToHtml('- [x] new words')`));
  assert.deepEqual(live.map(n => n.textContent), ['', 'new words' + DONE_AT, 'nested']);   // the live nested list, not the drawn one
  // A box that isn't in a document any more has nothing to repaint.
  h.ctx.document.createElement = () => assert.fail('rendered for a detached box');
  h.ev('repaintTaskWords')({ getAttribute: () => '0' }, '- [x] a');
});

// The ⋯ menu's element, able to hand back the popup's boxes from the HTML it was given.
function fakeCardMenu() {
  const head = { textContent: '' }, boxes = [];
  const m = Object.assign(stubEl(), { cls: new Set(), head, boxes });
  m.classList = { add: c => m.cls.add(c), remove: (...cs) => cs.forEach(c => m.cls.delete(c)), toggle() {}, contains: c => m.cls.has(c) };
  m.querySelector = sel => (sel === '.cl-head' ? head : stubEl());
  m.querySelectorAll = sel => (sel !== 'input[data-cl-line]' ? [] :
    [...m.innerHTML.matchAll(/data-cl-line="(\d+)"( checked)?/g)].map(x => {
      const cb = { checked: !!x[2], handlers: {}, nextElementSibling: { innerHTML: '' }, getAttribute: () => x[1], addEventListener: (t, fn) => { cb.handlers[t] = fn; } };
      boxes.push(cb);
      return cb;
    }));
  return m;
}
const fakeAnchor = id => Object.assign(stubEl(), { isConnected: true, getAttribute: () => id, hasAttribute: n => n === 'data-checklist',
  getBoundingClientRect: () => ({ left: 10, top: 10, right: 22, bottom: 22, width: 12, height: 12 }) });

test('the badge opens its checklists in a popup, list by list, and a box ticked there lands in the notes', () => {
  fresh({ s1: CARD('- [x] a\n- [ ] <b>b</b>\n\ntext\n\n* [ ] c\n  - [ ] d') }, [S('s1', 'One')]);
  const m = fakeCardMenu();
  h.ctx.document.getElementById = id => (id === 'cardMenu' ? m : stubEl());
  h.ctx.__hovered = stubEl();
  h.ev('brepTipFor=__hovered');                                                           // the hover list is up, opened from the keyboard say
  h.ev('openChecklistMenu')('s1', fakeAnchor('s1'));
  assert.deepEqual([h.ev('cardMenuKind'), h.ev('cardMenuId'), m.cls.has('cl')], ['checklist', 's1', true]);
  assert.equal(h.ev('brepTipFor'), null, 'the popup takes the hover list down');
  assert.match(m.innerHTML, /^<div class="cl-head">Checklist: 1 of 4 done<\/div>/);
  assert.equal((m.innerHTML.match(/<label class="cl-item"/g) || []).length, 4);
  assert.equal((m.innerHTML.match(/cardmenu-sep/g) || []).length, 1);                    // between the two lists
  assert.ok(m.innerHTML.includes('style="padding-left:27px"><input type="checkbox" data-cl-line="6"><span>d</span>'));  // nested one level
  assert.ok(m.innerHTML.includes('<span>&lt;b&gt;b&lt;/b&gt;</span>'), 'item text is escaped');
  const b = m.boxes.find(x => x.getAttribute() === '1');
  holdClock();
  b.checked = true; b.handlers.change();
  assert.equal(h.ev('store.cards.s1.notes'), '- [x] a\n- [x] <b>b</b>' + DONE_AT + '\n\ntext\n\n* [ ] c\n  - [ ] d');
  assert.equal(m.head.textContent, 'Checklist: 2 of 4 done');
  assert.equal(b.nextElementSibling.innerHTML, '&lt;b&gt;b&lt;/b&gt;' + DONE_AT);        // its label follows, still escaped
  b.checked = false; b.handlers.change();
  assert.equal(b.nextElementSibling.innerHTML, '&lt;b&gt;b&lt;/b&gt;');
  b.checked = true; b.handlers.change();
  assert.equal(h.ev('checklistStale'), true);
  h.ev('openChecklistMenu')('s1', fakeAnchor('s1'));                                     // the badge again closes it
  assert.deepEqual([h.ev('cardMenuId'), m.cls.has('cl')], [null, false]);
});

test('the popup’s items keep their links — session id, Markdown link, path in a code span — and none of the rest of the markup', () => {
  const notes = '- [ ] waiting on 8b2b890d - **DbMigrator** timeout\n'
              + '- [ ] see [PR 2124](https://dev.azure.com/x/pr/2124) and `C:\\tmp\\run.log`\n'
              + `- [ ] shot ![grab](${IMG_ROOT}s1/ab12.png) here`;
  fresh({ s1: CARD(notes) }, [S('s1', 'One')]);
  withImages();
  const items = h.j(`checklistOf('s1').lists[0]`);
  const sid = h.ev(`sidHtml('8b2b890d', '8b2b890d')`);
  const pr = h.ev(`linkHtml('https://dev.azure.com/x/pr/2124', 'PR 2124')`);
  const path = h.ev(`pathHtml('C:\\\\tmp\\\\run.log', 'C:\\\\tmp\\\\run.log')`);
  assert.equal(items[0].html, `waiting on ${sid} - DbMigrator timeout`);
  assert.equal(items[1].html, `see ${pr} and ${path}`);
  assert.equal(items[2].html, 'shot  here', 'a picture goes, anchor and all');
  // The plain text is what it always was: the tooltip and the reports read it.
  assert.deepEqual(items.map(t => t.text), ['waiting on 8b2b890d - DbMigrator timeout', 'see PR 2124 and C:\\tmp\\run.log', 'shot  here']);
  h.ev(`imagesRoot=''; imagesBase='';`);

  const m = fakeCardMenu();
  h.ctx.document.getElementById = id => (id === 'cardMenu' ? m : stubEl());
  // Each row hands back its own box, which ticks the way a real one does when clicked.
  const rows = [];
  const boxesOf = m.querySelectorAll;
  m.querySelectorAll = sel => (sel !== '.cl-item' ? boxesOf(sel) : m.boxes.map(cb => {
    cb.click = () => { cb.checked = !cb.checked; cb.handlers.change(); };
    const row = { handlers: {}, addEventListener: (t, fn) => { row.handlers[t] = fn; }, querySelector: () => cb };
    rows.push(row);
    return row;
  }));
  h.ev('openChecklistMenu')('s1', fakeAnchor('s1'));
  assert.ok(m.innerHTML.includes(`data-cl-line="0"><span>waiting on ${sid} - DbMigrator timeout</span>`));
  assert.ok(m.innerHTML.includes(`data-cl-line="1"><span>see ${pr} and ${path}</span>`));
  // A plain click on a link is called off by wireLinks before the label sees it, so the row ticks the box itself.
  holdClock();
  rows[1].handlers.click({ target: { closest: sel => (sel === 'a' ? {} : null) } });
  assert.equal(m.boxes[1].checked, true);
  assert.ok(h.ev('store.cards.s1.notes').split('\n')[1].startsWith('- [x] see [PR 2124]'));
  assert.equal(m.boxes[1].nextElementSibling.innerHTML, `see ${pr} and ${path}${DONE_AT}`);   // links kept through the stamp
  // A click on the plain words is the label's to pass on, not this one's.
  rows[0].handlers.click({ target: { closest: () => null } });
  assert.equal(m.boxes[0].checked, false);
  h.ev('checklistStale=false; closeCardMenu()');                                          // no redraw left queued for the next test
});

test('the board catches up once the popup closes, and not while another popup has taken its place', async () => {
  fresh({ s1: CARD('- [ ] a') }, [S('s1', 'One')]);
  const m = fakeCardMenu();
  h.ctx.document.getElementById = id => (id === 'cardMenu' ? m : stubEl());
  let drawn = 0;
  h.ctx.renderCards = () => { drawn++; };
  h.ev('openChecklistMenu')('s1', fakeAnchor('s1'));
  m.boxes[0].checked = true; m.boxes[0].handlers.change();
  h.ev(`closeCardMenu(); cardMenuId='s1'; cardMenuKind='menu';`);                          // the press that closed it opened a ⋯ menu
  await tick();
  assert.equal(drawn, 0);
  h.ev('closeCardMenu()');
  await tick();
  assert.equal(drawn, 1);
  assert.equal(h.ev('checklistStale'), false);
  h.ev(`cardMenuId='s1'; cardMenuKind='menu'; closeCardMenu()`);                           // nothing ticked since: no redraw
  await tick();
  assert.equal(drawn, 1);
});

test('the checklist filter: off, then ticked for finished checklists, then unticked for unfinished — never a card without one', () => {
  listsBoard();
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  const passing = () => h.j(`sessions.filter(s=>inChecklistFilter(s)).map(s=>s.id)`);
  const box = () => [els.checklistfilter.checked, els.checklistfilter.indeterminate];
  h.ev('updateChecklistFilterUI()');
  assert.deepEqual(passing(), ['open', 'done', 'none']);
  assert.deepEqual(box(), [false, true]);
  assert.match(els.checklistfilterlbl.title, /filter is off/);
  h.ev('cycleChecklistFilter()');
  assert.deepEqual(passing(), ['done']);
  assert.deepEqual(box(), [true, false]);
  assert.match(els.checklistfilterlbl.title, /^Showing only cards whose checklists are all ticked/);
  h.ev('cycleChecklistFilter()');
  assert.deepEqual(passing(), ['open']);
  assert.deepEqual(box(), [false, false]);
  assert.equal(els.checklistfilterlbl.title, els.checklistfilter.title);
  assert.match(els.checklistfilterlbl.title, /^Showing only cards with checklist boxes still to tick/);
  // The board and the Hidden panel filter through passesViewFilters.
  assert.equal(h.ev(`passesViewFilters(sessions[0], cardOf('open'))`), true);
  assert.equal(h.ev(`passesViewFilters(sessions[1], cardOf('done'))`), false);
  h.ev('cycleChecklistFilter()');
  assert.equal(h.ev('checklistFilter'), null);
  assert.deepEqual(box(), [false, true]);
});

test('Clear filters clears the checklist filter, and Reapply puts it back and names it', () => {
  listsBoard();
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  h.ev(`checklistFilter=false`);
  assert.equal(h.ev('anyFilterActive()'), true);
  const snap = h.ev('snapshotFilters()');
  assert.equal(h.ev('describeFilters')(snap), 'unfinished checklists only');
  h.ev('applyFilters(null)');
  assert.equal(h.ev('checklistFilter'), null);
  assert.equal(h.ev('anyFilterActive()'), false);
  h.ev('applyFilters')(snap);
  assert.equal(h.ev('checklistFilter'), false);
  h.ev(`checklistFilter=true`);
  assert.equal(h.ev('describeFilters(snapshotFilters())'), 'finished checklists only');
});

test('the checklist filter sits after the Code filter, labelled with a checklist icon and named for a screen reader', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const code = html.indexOf('<label id="codefilterlbl"'), at = html.indexOf('<label id="checklistfilterlbl"');
  assert.ok(code >= 0 && at > code, 'not after the Code filter');
  const lbl = html.slice(at, html.indexOf('</label>', at));
  assert.match(lbl, /<svg class="ic"/);
  assert.match(lbl, /id="checklistfilter" onclick="cycleChecklistFilter\(\)"[^>]*aria-label="Checklist filter"/);
});

// ---- block selection (Alt+drag) in the maximised card ----
// The geometry needs a real layout, so the driver covers it; these are the edits.
test('blockSplice rewrites every row in one span and leaves a caret after each insert', () => {
  const v = 'alpha\nbeta\ngamma';
  // a zero-width block at column 2 of all three lines
  const sp = h.j(`blockSplice(${JSON.stringify(v)}, [{s:2,e:2},{s:8,e:8},{s:13,e:13}], ['X','X','X'])`);
  assert.equal(sp.start, 2); assert.equal(sp.end, 13);
  const out = v.slice(0, sp.start) + sp.text + v.slice(sp.end);
  assert.equal(out, 'alXpha\nbeXta\ngaXmma');
  assert.deepEqual(sp.carets, [3, 10, 16]);
  for (const c of sp.carets) assert.equal(out[c - 1], 'X');
  // a block with width: each row's slice is replaced, and the rows can get different text
  const u = 'one\ntwo\nsix';
  const w = h.j(`blockSplice(${JSON.stringify(u)}, [{s:0,e:2},{s:4,e:6},{s:8,e:10}], ['a','bb',''])`);
  assert.equal(u.slice(0, w.start) + w.text + u.slice(w.end), 'ae\nbbo\nx');
  assert.deepEqual(w.carets, [1, 5, 7]);
});

test('blockDeleteRanges never joins rows, and never splits a surrogate pair', () => {
  const v = 'ab\n\ncd';
  // Backspace with bare carets at the starts of lines: nothing to take
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(v)}, [{s:0,e:0},{s:3,e:3},{s:4,e:4}], false)`), [{ s: 0, e: 0 }, { s: 3, e: 3 }, { s: 4, e: 4 }]);
  // Backspace after the first character of each
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(v)}, [{s:1,e:1},{s:5,e:5}], false)`), [{ s: 0, e: 1 }, { s: 4, e: 5 }]);
  // Delete at the ends of lines: the line break stays
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(v)}, [{s:2,e:2},{s:6,e:6}], true)`), [{ s: 2, e: 2 }, { s: 6, e: 6 }]);
  // a block with width deletes what it covers, carets beside it or not
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(v)}, [{s:0,e:2},{s:4,e:4}], false)`), [{ s: 0, e: 2 }, { s: 4, e: 4 }]);
  const e = 'a\u{1F600}\nb\u{1F600}';
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(e)}, [{s:3,e:3},{s:7,e:7}], false)`), [{ s: 1, e: 3 }, { s: 5, e: 7 }]);
  assert.deepEqual(h.j(`blockDeleteRanges(${JSON.stringify(e)}, [{s:1,e:1},{s:5,e:5}], true)`), [{ s: 1, e: 3 }, { s: 5, e: 7 }]);
});

test('blockPasteTexts deals one line per row when the counts match, else the lot on every row', () => {
  const paste = (t, n) => h.j(`blockPasteTexts(${JSON.stringify(t)}, ${n})`);
  assert.deepEqual(paste('a\nb\nc', 3), ['a', 'b', 'c']);
  assert.deepEqual(paste('a\r\nb\r\nc\r\n', 3), ['a', 'b', 'c']);
  assert.deepEqual(paste('x;', 3), ['x;', 'x;', 'x;']);
  assert.deepEqual(paste('a\nb', 3), ['a\nb', 'a\nb', 'a\nb']);
  // a block copied out comes back as itself
  const v = 'one\ntwo\nsix';
  const copied = h.ev(`blockCopyText(${JSON.stringify(v)}, [{s:1,e:3},{s:5,e:7},{s:9,e:11}])`);
  assert.equal(copied, 'ne\nwo\nix');
  assert.deepEqual(h.j(`blockPasteTexts(${JSON.stringify(copied)}, 3)`), ['ne', 'wo', 'ix']);
});

test('blockNormalise drops a second caret on the spot where two wrapped rows meet', () => {
  assert.deepEqual(h.j(`blockNormalise([{s:5,e:5},{s:5,e:5},{s:9,e:9}])`), [{ s: 5, e: 5 }, { s: 9, e: 9 }]);
  assert.deepEqual(h.j(`blockNormalise([{s:5,e:5},{s:5,e:8}])`), [{ s: 5, e: 8 }]);
  assert.deepEqual(h.j(`blockNormalise([{s:2,e:5},{s:5,e:5}])`), [{ s: 2, e: 5 }]);
  assert.deepEqual(h.j(`blockNormalise([{s:2,e:5},{s:5,e:8}])`), [{ s: 2, e: 5 }, { s: 5, e: 8 }]);
  assert.deepEqual(h.j(`blockNormalise([{s:8,e:9},{s:2,e:5},{s:4,e:7}])`), [{ s: 2, e: 5 }, { s: 5, e: 7 }, { s: 8, e: 9 }]);
});

// ---- Tab in the maximised card's editors ----
const tabbed = (v, s, e, outdent = false) => h.j(`tabEdit(${JSON.stringify(v)}, ${s}, ${e}, ${outdent})`);

test('Tab types a tab in place of the selection; across lines it indents each line with anything on it', () => {
  assert.deepEqual(tabbed('ab', 1, 1), { text: 'a\tb', s: 2, e: 2 });
  assert.deepEqual(tabbed('abcd', 1, 3), { text: 'a\td', s: 2, e: 2 });
  assert.deepEqual(tabbed('', 0, 0), { text: '\t', s: 1, e: 1 });
  // From inside "one" to inside "six": the empty line between gets nothing, and the
  // selection still runs from before "n" to before "i".
  assert.deepEqual(tabbed('one\ntwo\n\nsix', 1, 10), { text: '\tone\n\ttwo\n\n\tsix', s: 2, e: 13 });
  // Ending at the very start of a line leaves that line out; starting at the start of
  // one takes in its new tab.
  assert.deepEqual(tabbed('a\nb\nc', 0, 4), { text: '\ta\n\tb\nc', s: 0, e: 6 });
  // A whole line with its line break is a selection across lines.
  assert.deepEqual(tabbed('a\nb', 0, 2), { text: '\ta\nb', s: 0, e: 3 });
});

test('Shift+Tab takes one level off each line it is on: a tab, or up to two spaces', () => {
  assert.deepEqual(tabbed('\tab', 2, 2, true), { text: 'ab', s: 1, e: 1 });
  assert.deepEqual(tabbed('\tab', 0, 0, true), { text: 'ab', s: 0, e: 0 });
  assert.deepEqual(tabbed('\t\tab', 3, 3, true), { text: '\tab', s: 2, e: 2 });   // one level, not all
  assert.deepEqual(tabbed('   x', 4, 4, true), { text: ' x', s: 2, e: 2 });
  assert.deepEqual(tabbed('  x', 1, 1, true), { text: 'x', s: 0, e: 0 });         // caret inside the indent
  assert.deepEqual(tabbed('one\n\ttwo', 1, 1, true), { text: 'one\n\ttwo', s: 1, e: 1 });  // nothing to take
  assert.deepEqual(tabbed('\ta\n  b\nc', 0, 8, true), { text: 'a\nb\nc', s: 0, e: 5 });
  // Tab and Shift+Tab over the same lines come back to where they started.
  const v = '- one\n- two\n- six', there = tabbed(v, 7, 17);
  assert.deepEqual(tabbed(there.text, there.s, there.e, true), { text: v, s: 7, e: 17 });
});

test('a tab in front of a list item nests it under the one above', () => {
  const r = tabbed('- one\n- two', 6, 6);
  assert.equal(r.text, '- one\n\t- two');
  assert.match(h.ev(`mdToHtml(${JSON.stringify(r.text)})`), /^<ul><li>one<ul><li>two<\/li><\/ul><\/li><\/ul>$/);
});

// A textarea that keeps its listeners, and a key press sent through them the way the
// browser sends it: the capture-phase ones first, and none after stopImmediatePropagation.
function listeningTextarea(value, onInput) {
  const t = fakeTextarea(value, onInput), on = [];
  t.addEventListener = (type, fn, capture) => on.push({ type, fn, capture: !!capture });
  t.press = (key, mods = {}) => {
    const ev = {
      key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...mods,
      prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; },
    };
    for (const l of [...on.filter(x => x.capture), ...on.filter(x => !x.capture)])
      if (l.type === 'keydown' && !ev.stopped) l.fn(ev);
    return ev;
  };
  return t;
}
// The maximised card drawn with both its editors open, wired by the card's own code.
function maxEditors(desc, notes) {
  fresh({ s1: { bucket: 'b0', tags: [], description: desc, notes, hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  const d = listeningTextarea(desc, v => h.ev(`setDesc('s1', ${JSON.stringify(v)})`));
  const n = listeningTextarea(notes, v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  const box = Object.assign(stubEl(), { querySelector: sel => (sel === '#mx-desc' ? d : null) });
  const ov = Object.assign(stubEl(), { style: {}, innerHTML: '', querySelector: sel => (sel === '#mx-notes' ? n : sel === '.cardmax-status' ? box : null) });
  h.ctx.document.getElementById = id => (id === 'cardMaxOverlay' ? ov : stubEl());
  h.ev(`maxId='s1'; mxDescEdit=true; mxNotesEdit=true; renderCardMax();`);
  return { d, n };
}

test('both of the maximised card’s editors take Tab and Shift+Tab, and save what they did', () => {
  const { d, n } = maxEditors('status', 'notes');
  d.setSelectionRange(0, 0);
  assert.equal(d.press('Tab').prevented, true);
  assert.equal(d.value, '\tstatus');
  assert.equal(h.ev('store.cards.s1.description'), '\tstatus');
  assert.equal(d.press('Tab', { shiftKey: true }).prevented, true);
  assert.equal(d.value, 'status');
  n.setSelectionRange(5, 5);
  assert.equal(n.press('Tab').prevented, true);
  assert.equal(n.value, 'notes\t');
  assert.equal(h.ev('store.cards.s1.notes'), 'notes\t');
  // Shift+Tab with nothing to take off still stays in the field.
  n.value = 'x'; n.setSelectionRange(1, 1);
  assert.equal(n.press('Tab', { shiftKey: true }).prevented, true);
  assert.equal(n.value, 'x');
  // Ctrl+Tab, Alt+Tab and a key mid-composition aren't the editor's.
  for (const mods of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
    assert.equal(n.press('Tab', mods).prevented, false, JSON.stringify(mods));
    assert.equal(n.value, 'x', JSON.stringify(mods));
  }
});

test('a board card’s fields leave Tab alone, so it still moves on to the next control', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  for (const field of ['F_DESC', 'F_NOTES']) {
    const t = listeningTextarea('', null);
    const scope = Object.assign(stubEl(), { querySelector: sel => (sel === '#ed' ? t : null) });
    h.ev('wireField')(scope, h.ev(field), { id: 's1' }, 'ed', () => {});
    assert.equal(t.press('Tab').prevented, false, field);
    assert.equal(t.value, '', field);
  }
});

test('in a block selection Tab types a tab on every row, and Shift+Tab takes a level off every line the block crosses', () => {
  const { n } = maxEditors('', '\ta\n\tb\n\tc');
  const typed = [];
  h.ctx.typed = typed;
  h.ev(`blockType=t=>typed.push(t)`);
  h.ctx.blockTa = n;
  const putBlock = () => h.ev(`blockSel={ta:blockTa, mir:{destroy(){}}, layer:{remove(){}}, inner:{}, anchor:{row:0,x:9}, focus:{row:2,x:9}, ranges:[{s:2,e:2},{s:5,e:5},{s:8,e:8}]}`);
  putBlock();
  const tab = n.press('Tab');
  assert.equal(tab.prevented, true);
  assert.equal(tab.stopped, true);                  // the field's own Tab never sees it
  assert.deepEqual(typed, ['\t']);
  assert.equal(n.value, '\ta\n\tb\n\tc');
  putBlock();
  assert.equal(n.press('Tab', { shiftKey: true }).prevented, true);
  assert.equal(h.ev('blockSel'), null);
  assert.equal(n.value, 'a\nb\nc');
  assert.equal(h.ev('store.cards.s1.notes'), 'a\nb\nc');
});

// ---- a click in the rendered notes, back to its Markdown ----
// The maximised card's rendered notes open their editor with the caret on the
// character that was clicked, which takes finding a place in what mdToHtml drew again
// in the source it drew it from (mdTextMap, mdSourceOffset). Every block and inline
// form the renderer knows is in here at least once.
const MD_SAMPLES = [
  '# Title\n\nSome **bold**, *em*, _em_, __strong__, ~~gone~~ and `code_x` here.\nA second line, hard wrapped.',
  '1. **1** apple\n2. two\n   carried on\n\n   after a blank\n- [ ] x\n- [x] done [Completed: 01/01/26 10:00]\n  - nested *em*\n    1) deeper',
  'See [the docs](https://example.com/docs). **[docs](https://x.com/a.b)**. Bare https://example.com/p_q, www.example.com and mailto:a@b.c',
  String.raw`C:\tmp\Release notes 2.4` + '\n' + String.raw`in C:\tmp\x and \\server\share, id 1234abcd and [see 1234abcd](https://x.com)`,
  '| a | b |\n|---|:-:|\n| - | x |\n| y | - | extra |\n| *z* |',
  '> ```\n> one\n> two https://x.com/p\n> ```\n> ## Quoted head\n> > - [x] deep task\n> | h | i |\n> |---|---|\n> | 1 | 2 |',
  '```js\nconst a = 1;\n\nconst b = `x`;\n```\n\n---\n\n```\n```\n~~~\nunterminated',
  `before ![a b](${IMG_ROOT}s1/ab12.png) after\n![shot](https://example.com/x.png) end\n[__init__ copy.py](file:///C:/tmp/__init__%20copy.py) next`,
  '## #1\n#  spaced  \n\n   indented para',
  'line one\r\nline two\r\n- item\r\n',
  'a < b && c > "d" &amp; e',
  'a\u0001b\u0000c\u0007',
  'Plain <u>under **both**</u> and [<u>link</u>](https://x.com). After ***all three*** and <u>u</u>u <u><</u>',
  'a **b *c* d** e *f **g** h* ~~i **j** k~~ and **see www.example.com** ~~C:\\tmp\\old notes~~',
];
// The rendered text of `src`, how many of its runs went unfound, and the source offset
// of every place in it, leaning each way.
function mdPlaces(src) {
  return h.j(`(()=>{ const src=${JSON.stringify(src)}, m=mdTextMap(src), ks=[...Array(m.text.length+1).keys()];
    return {text:m.text, lost:m.segs.filter(g=>g.lost).length,
            fwd:ks.map(k=>mdSourceOffset(src,k,false)), back:ks.map(k=>mdSourceOffset(src,k,true))}; })()`);
}

test('every place in the rendered notes maps back onto the same character in the source', () => {
  withImages();
  for (const src of MD_SAMPLES) {
    const { text, lost, fwd, back } = mdPlaces(src);
    assert.equal(lost, 0, `a run of ${JSON.stringify(src)} wasn't found`);
    for (let k = 0; k <= text.length; k++) {
      const msg = `${JSON.stringify(src)} at ${k}`;
      // Leaning forward, the caret goes in before the character drawn after it — a
      // line break in a block of code being the end of its line; leaning back, after
      // the character drawn before it.
      if (k < text.length && text[k] === '\n') assert.match(src[fwd[k]], /[\r\n]/, msg);
      else if (k < text.length) assert.equal(src[fwd[k]], text[k], msg);
      if (k > 0 && text[k - 1] !== '\n') assert.equal(src[back[k] - 1], text[k - 1], msg);
      // Moving on through the text never moves back through the source.
      if (k > 0) assert.ok(fwd[k] >= fwd[k - 1] && back[k] >= back[k - 1], msg);
    }
  }
});

test('a click goes in at the character it was on, not at a copy of it in the Markdown around it', () => {
  withImages();
  const at = (src, k, back = false) => h.ev(`mdSourceOffset(${JSON.stringify(src)}, ${k}, ${back})`);
  // Not the list's own number, the # of a heading, or a checklist item's box
  assert.equal(at('1. **1** apple', 0), 5);
  assert.equal(at('## #1', 0), 3);
  assert.equal(at('- [ ] x', 0), 6);
  // nor anywhere in a link's address: the "." after a link is the one after it
  const link = 'See [the docs](https://example.com/docs). Done';
  assert.equal(at(link, 'See the docs'.length), link.indexOf('). Done') + 1);
  const bolded = '**[docs](https://x.com/a.b)**.';
  assert.equal(at(bolded, 'docs'.length), bolded.length - 1);
  // or a picture's
  const pic = `before ![a b](${IMG_ROOT}s1/ab12.png) after`;
  assert.equal(at(pic, 'before '.length), pic.indexOf(') after') + 1);
  // A cell holding just "-" is that cell, not a dash in the |---| under the head
  const table = '| a | b |\n|---|---|\n| - | x |';
  assert.equal(at(table, 'ab'.length), table.indexOf('| - |') + 2);
  // A line of code in a quote is found past its "> "
  const quoted = '> ```\n> one\n> two\n> ```';
  assert.equal(at(quoted, 'one\n'.length), quoted.indexOf('two'));
  // Between a bold word and the space after it, the click's lean picks the side of
  // the ** the caret goes in on
  const bold = 'Some **bold** text';
  assert.equal(at(bold, 'Some bold'.length, true), bold.indexOf('** text'));
  assert.equal(at(bold, 'Some bold'.length, false), bold.indexOf(' text'));
  // Nothing drawn goes to the start, and a place past the end of the text to its end
  assert.equal(at('', 5), 0);
  assert.equal(at('abc', 99), 3);
});

test('mdToHtml says where each row it draws came from, and draws the same either way', () => {
  withImages();
  const drawn = src => h.j(`(()=>{ const o=[]; return {html:mdToHtml(${JSON.stringify(src)},0,null,o), plain:mdToHtml(${JSON.stringify(src)}), o}; })()`);
  for (const src of MD_SAMPLES) {
    const { html, plain, o } = drawn(src);
    assert.equal(html, plain);
    // One per row: each <p>, <br>, <li>, heading, <tr> and <pre>, and each line
    // break inside a <pre>.
    const rows = (html.match(/<(?:p|br|li|h[1-6]|tr|pre)[\s>]/g) || []).length
      + [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].reduce((n, m) => n + (m[1].match(/\n/g) || []).length, 0);
    assert.equal(o.length, rows, JSON.stringify(src));
  }
  // The line, and the column its words start at — past the #, the marker and box, and
  // every "> " in front
  assert.deepEqual(drawn('# Title\n\n> - [ ] task\n> > quoted').o,
    [{ line: 0, col: 2 }, { line: 2, col: 8 }, { line: 3, col: 4 }]);
});

// ---- formatting the summary notes ----
// The maximised card's B / I / U / S / code buttons and the keys behind them: on an
// editor's own selection (mdFormatText), or on text highlighted in the rendered notes
// (mdFormatDrawn). Either way they act on what's drawn, as a word processor's do.
const plain = x => JSON.parse(JSON.stringify(x));
const fmtText = (src, s, e, kind) => plain(h.ev('mdFormatText')(src, s, e, kind));
const drawnText = src => h.ev('mdTextMap')(src).text;
// The first place `word` is drawn in what `src` renders, selected and formatted: the
// new source, or the refusal, and the words selected after.
function fmtDrawn(src, word, kind) {
  const i = drawnText(src).indexOf(word);
  assert.ok(i >= 0, `${JSON.stringify(word)} isn't drawn in ${JSON.stringify(src)}`);
  const r = plain(h.ev('mdFormatDrawn')(src, i, i + word.length, kind));
  if (r && r.text !== undefined) r.sel = drawnText(r.text).slice(r.k0, r.k1);
  return r;
}
const mdHtml = src => h.ev('mdToHtml')(src);

test('underline is <u>…</u>, bold can hold an italic, and a link inside emphasis ends where the marks begin', () => {
  assert.equal(mdHtml('plain <u>words</u>'), '<p>plain <u>words</u></p>');
  assert.equal(mdHtml('**a *b* c**'), '<p><strong>a <em>b</em> c</strong></p>');
  assert.equal(mdHtml('a ***both*** b'), '<p>a <em><strong>both</strong></em> b</p>');
  // An address never ends in * or ~~, so those close the emphasis around it...
  assert.match(mdHtml('**see www.example.com**'), /<strong>see <a [^>]*href="https:\/\/www\.example\.com"[^>]*>www\.example\.com<\/a><\/strong>/);
  assert.match(mdHtml('<u>https://x.com/a</u>'), /^<p><u><a [^>]*href="https:\/\/x\.com\/a"/);
  // ...and the marks bound a path the way quotes do, spaces and all
  assert.match(mdHtml('~~C:\\tmp\\Release notes 2.4~~ gone'), /^<p><del><a [^>]*data-path="C:\\tmp\\Release notes 2\.4"/);
  assert.match(mdHtml('at <u>C:\\Release notes 2.4</u> ok'), /<u><a [^>]*data-path="C:\\Release notes 2\.4"/);
  // ...but a path can end in a single ~, as a backup file's name does
  assert.match(mdHtml('see C:\\tmp\\notes.txt~ here'), /data-path="C:\\tmp\\notes\.txt~"/);
});

test('a format goes on and comes off by what is drawn, wherever its marks are', () => {
  const cases = [
    ['make this bold now', 'bold', 'make this **bold** now'],
    ['make **bold** now', 'bold', 'make bold now'],                       // already bold: off
    ['**bold**', 'ol', '**b**ol**d**'],                                    // off for just those letters
    ['a **bold** and more', 'ld and', 'a **bold and** more'],              // partly bold: the two merge
    ['a *b* c', 'a b c', '**a *b* c**'],                                   // the italic stays inside
    ['**one**\n\n**two**', 'onetwo', 'one\n\ntwo'],                         // across paragraphs
    ['- one\n- two', 'onetwo', '- **one**\n- **two**'],                     // a list item at a time
    ['| a | b |\n|---|---|\n| c | d |', 'cd', '| a | b |\n|---|---|\n| **c** | **d** |'],   // a cell at a time
    ['# Title here', 'Title', '# **Title** here'],
    ['- [ ] task one', 'task', '- [ ] **task** one'],
  ];
  for (const [src, word, want] of cases) {
    const r = fmtDrawn(src, word, 'bold');
    assert.equal(r.text, want, JSON.stringify(src));
    assert.equal(r.sel, word, `${JSON.stringify(src)}: the same words stay selected`);
  }
});

test('formats stack on the same words and come off in any order', () => {
  let src = 'one word here';
  for (const kind of ['bold', 'italic', 'under', 'strike']) src = fmtDrawn(src, 'word', kind).text;
  assert.equal(src, 'one ***<u>~~word~~</u>*** here');
  assert.equal(mdHtml(src), '<p>one <em><strong><u><del>word</del></u></strong></em> here</p>');
  for (const kind of ['bold', 'strike', 'italic', 'under']) {
    const r = fmtDrawn(src, 'word', kind);
    assert.equal(r.sel, 'word', kind);
    src = r.text;
  }
  assert.equal(src, 'one word here');
});

test("an editor's selection is formatted as the words it holds, whatever marks or spaces it takes in", () => {
  assert.deepEqual(fmtText('make **bold** now', 5, 13, 'bold'), { text: 'make bold now', s: 5, e: 9 });
  assert.deepEqual(fmtText('word next', 0, 5, 'bold'), { text: '**word** next', s: 2, e: 6 });
  assert.deepEqual(fmtText('a\u0001bc d', 2, 4, 'bold'), { text: 'a\u0001**bc** d', s: 4, e: 6 });
  // Italic only draws at the edge of a word, so it takes in the whole of one
  assert.deepEqual(fmtText('Markdown here', 2, 5, 'italic'), { text: '*Markdown* here', s: 1, e: 9 });
  // A mark on its own holds nothing drawn: nothing to do
  assert.equal(fmtText('**bold**', 0, 2, 'bold'), null);
});

test('with nothing selected, a pair of marks goes in round the caret, and an empty pair comes out again', () => {
  assert.deepEqual(fmtText('ab', 1, 1, 'bold'), { text: 'a****b', s: 3, e: 3 });
  assert.deepEqual(fmtText('a****b', 3, 3, 'bold'), { text: 'ab', s: 1, e: 1 });
  assert.deepEqual(fmtText('a****b', 3, 3, 'italic'), { text: 'a******b', s: 4, e: 4 });
  assert.deepEqual(fmtText('ab', 1, 1, 'under'), { text: 'a<u></u>b', s: 4, e: 4 });
  assert.deepEqual(fmtText('ab', 1, 1, 'code'), { text: 'a``b', s: 2, e: 2 });
  // On an empty line, code starts a fenced block with the caret inside it
  assert.deepEqual(fmtText('a\n\nb', 2, 2, 'code'), { text: 'a\n```\n\n```\nb', s: 6, e: 6 });
});

test('code: a span on one line, a fenced block round several, and inside a block the block comes away', () => {
  assert.equal(fmtDrawn('run npm now', 'npm', 'code').text, 'run `npm` now');
  assert.equal(fmtDrawn('run `npm` now', 'npm', 'code').text, 'run npm now');
  assert.equal(fmtDrawn('a\nb\nc', 'ab', 'code').text, '```\na\nb\n```\nc');
  assert.equal(fmtDrawn('a\r\nb', 'ab', 'code').text, '```\r\na\r\nb\r\n```');
  assert.equal(fmtDrawn('> a\n> > b', 'ab', 'code').text, '> ```\n> a\n> > b\n> ```');
  assert.equal(fmtDrawn('x\n```js\nconst a=1;\n```\ny', 'const', 'code').text, 'x\nconst a=1;\ny');
  // Code can't hold a format: one it takes in comes off, one round all of it stays
  assert.equal(fmtDrawn('a **b** c', 'a b c', 'code').text, '`a b c`');
  assert.equal(fmtDrawn('**bold**', 'bold', 'code').text, '**`bold`**');
  // ...nor a [label](url), which it would show as Markdown
  assert.match(fmtDrawn('see [docs](https://x.com) now', 'see docs', 'code').refused, /link/);
  assert.match(fmtDrawn('a\n```\nb\n```', 'ab', 'code').refused, /Part of that/);
});

test('formatting never cuts into code or a link drawn whole, and stays out of a code block', () => {
  assert.equal(fmtDrawn('run `npm i` now', 'npm', 'bold').text, 'run **`npm i`** now');
  assert.equal(fmtDrawn('see https://x.com/a now', 'x.com', 'strike').text, 'see ~~https://x.com/a~~ now');
  assert.equal(fmtDrawn('**then see `x` here**', 'then see', 'bold').text, 'then see **`x` here**');
  assert.equal(fmtDrawn('see [the docs](https://x.com) now', 'docs', 'bold').text, 'see [the **docs**](https://x.com) now');
  assert.match(fmtDrawn('```\ncode\n```', 'code', 'bold').refused, /code block/);
});

test('whatever is selected, a format never changes the words drawn, and a second press puts it back', () => {
  withImages();
  const fmt = h.ev('mdFormatDrawn'), fences = s => (s.match(/```/g) || []).length;
  for (const src of MD_SAMPLES) {
    const t = drawnText(src);
    // Every word, every two words side by side, and the lot
    const ws = [...t.matchAll(/\S+/g)].map(x => [x.index, x.index + x[0].length]);
    for (const [a, b] of [...ws, ...ws.slice(1).map((w, i) => [ws[i][0], w[1]]), [0, t.length]]) {
      for (const kind of ['bold', 'italic', 'under', 'strike', 'code']) {
        const r = fmt(src, a, b, kind);
        if (!r || r.refused) continue;
        const msg = `${kind} ${JSON.stringify(t.slice(a, b))} in ${JSON.stringify(src)} -> ${JSON.stringify(r.text)}`;
        // A fenced block shows its source as it is, so making or unmaking one is the one
        // thing that changes what's drawn; and a block unmade by a selection inside it
        // isn't made again by that selection's second press.
        if (fences(r.text) === fences(src)) assert.equal(drawnText(r.text), t, msg);
        if (fences(r.text) < fences(src)) continue;
        const r2 = fmt(r.text, r.k0, r.k1, kind);
        assert.ok(r2 && !r2.refused, msg);
        assert.equal(drawnText(r2.text), t, msg);
      }
    }
  }
});

test('the keys: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+Shift+X and Ctrl+E, and nothing else', () => {
  const key = (k, mods = {}) => h.ev('fmtKey')({ key: k, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...mods });
  assert.deepEqual(['b', 'i', 'u', 'e', 'B'].map(k => key(k)), ['bold', 'italic', 'under', 'code', 'bold']);
  assert.equal(key('X', { shiftKey: true }), 'strike');
  assert.equal(key('x'), null);                        // cut
  assert.equal(key('S', { shiftKey: true }), null);
  assert.equal(key('b', { ctrlKey: false }), null);
  assert.equal(key('b', { altKey: true }), null);      // AltGr arrives as Ctrl+Alt
});

test('the maximised card has the five format buttons, just left of Word wrap', () => {
  fresh({}, [S('s1', 'Alpha')]);
  const ov = Object.assign(stubEl(), { style: {}, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'cardMaxOverlay' ? ov : stubEl());
  h.ev(`maxId='s1'; renderCardMax();`);
  const kinds = [...ov.innerHTML.matchAll(/data-fmt="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(kinds, ['bold', 'italic', 'under', 'strike', 'code']);
  assert.match(ov.innerHTML, /<div class="mx-fmtbar"[^>]*>(?:<button [^>]*><svg[^>]*>.*?<\/svg><\/button>){5}<\/div><label class="mx-toggle"/);
  assert.match(ov.innerHTML, /title="Bold \(Ctrl\+B\)/);
  assert.match(ov.innerHTML, /title="Strikethrough \(Ctrl\+Shift\+X\)/);
});

test('in an editor a format is one edit that saves, and leaves the same words selected', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: 'make this bold', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ctx.Event = class { constructor(type) { this.type = type; } };
  const ed = fakeTextarea('make this bold', v => h.ev(`setNotes('s1', ${JSON.stringify(v)})`));
  ed.setSelectionRange(10, 14);
  h.ev('formatEditor')(ed, 'bold');
  assert.equal(ed.value, 'make this **bold**');
  assert.deepEqual([ed.selectionStart, ed.selectionEnd], [12, 16]);
  assert.equal(h.ev('store.cards.s1.notes'), ed.value);
  h.ev('formatEditor')(ed, 'bold');
  assert.equal(ed.value, 'make this bold');
});

test('a format made on the read-only notes saves, and Ctrl+Z on the board takes it back unless they have changed since', () => {
  fresh({ s1: { bucket: 'b0', tags: [], description: '', notes: 'make this bold', hidden: false, deleted: false } }, [S('s1', 'One')]);
  h.ev(`setFormattedNotes('s1', 'make this bold', 'make this **bold**')`);
  assert.equal(h.ev('store.cards.s1.notes'), 'make this **bold**');
  h.ev('undo()');
  assert.equal(h.ev('store.cards.s1.notes'), 'make this bold');
  h.ev(`setFormattedNotes('s1', 'make this bold', 'make this **bold**'); setNotes('s1', 'typed since');`);
  h.ev('undo()');
  assert.equal(h.ev('store.cards.s1.notes'), 'typed since');
});

test('the ⋯ menu’s Copy ID item says which id it copies', () => {
  const id = '1b28f4c9-77aa-4d61-9c1b-0f2e33a41b55';
  fresh({ [id]: CARD('') }, [S(id, 'One')]);
  const m = fakeCardMenu();
  h.ctx.document.getElementById = x => (x === 'cardMenu' ? m : stubEl());
  h.ev('openCardMenu')(id, fakeAnchor(id), false);
  assert.match(m.innerHTML, /data-copy-text="1b28f4c9"[^>]*>.*?Copy ID \(1b28f4c9\)<\/button>/);
});

test('a ⋯ menu with nothing in it doesn’t open: a non-Claude item’s, without Report', () => {
  fresh({ item: { ...CARD(''), nonClaude: true, title: 'An item' } });
  const m = fakeCardMenu();
  h.ctx.document.getElementById = x => (x === 'cardMenu' ? m : stubEl());
  h.ev('openCardMenu')('item', fakeAnchor('item'), false);
  assert.deepEqual([h.ev('cardMenuId'), h.ev('cardMenuKind'), m.innerHTML], [null, null, '']);
  h.ev('openCardMenu')('item', fakeAnchor('item'), true);               // the board card's, which holds Report
  assert.equal(h.ev('cardMenuId'), 'item');
  assert.match(m.innerHTML, /data-report-one="item"/);
});

test('a non-Claude item’s maximised card wears its board colours and has no ⋯ button', () => {
  fresh({ item: { ...CARD('n'), nonClaude: true, title: 'An item' } }, [S('s1', 'One')]);
  const ov = Object.assign(stubEl(), { style: {}, innerHTML: '' });
  h.ctx.document.getElementById = id => (id === 'cardMaxOverlay' ? ov : stubEl());
  h.ev(`maxId='item'; renderCardMax();`);
  assert.match(ov.innerHTML, /^<div class="cardmax nonclaude">/);
  assert.doesNotMatch(ov.innerHTML, /data-cardmenu=/);
  h.ev(`store.cards.item.pendingSessionSince='2026-01-01T10:00:00Z'; renderCardMax();`);   // mid-conversion
  assert.match(ov.innerHTML, /^<div class="cardmax nonclaude awaiting">/);
  h.ev(`maxId='s1'; renderCardMax();`);                                  // a session keeps both as they were
  assert.match(ov.innerHTML, /^<div class="cardmax">/);
  assert.match(ov.innerHTML, /data-cardmenu="s1"/);
  assert.equal(h.ev(`cardMenuBtnHtml('item')`).includes('data-cardmenu="item"'), true, 'the board card keeps its ⋯');
});

test('Ctrl held over a session id gives the card it names the sid-hover border, and only then', () => {
  const A = '1b28f4c9-77aa-4d61-9c1b-0f2e33a41b55', B = '8b2b890d-0000-4000-8000-000000000000';
  fresh({}, [S(A, 'A'), S(B, 'B')]);
  const card = id => { const cls = new Set(); return { cls, dataset: { cardId: id }, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } }; };
  const cards = [card(A), card(B), card('item-1-2'), card(A)];             // A twice: board and Hidden panel
  const on = () => cards.map(c => c.cls.has('sid-hover'));
  h.ctx.document.querySelectorAll = sel => (sel === '.card[data-card-id]' ? cards : []);
  const handlers = {};
  h.ctx.document.addEventListener = (t, fn) => { handlers[t] = fn; };
  h.ev('wireLinks()');
  const link = { isConnected: true, getAttribute: n => (n === 'data-sid' ? '1B28F4C9' : null) };
  const over = (el, ctrlKey) => ({ ctrlKey, target: { closest: sel => (sel === 'a[data-sid]' ? el : null) } });

  handlers.mousemove(over(link, false));                                  // pointing, no Ctrl: nothing
  assert.deepEqual(on(), [false, false, false, false]);
  handlers.keydown({ ctrlKey: true, target: {} });                        // Ctrl goes down with the pointer still on the id
  assert.deepEqual(on(), [true, false, false, true]);
  assert.equal(h.ev('isSidHover')(A), true, 'a card drawn now picks it up too');
  handlers.keyup({ ctrlKey: false, target: {} });                         // Ctrl up: gone
  assert.deepEqual(on(), [false, false, false, false]);
  handlers.mousemove(over(link, true));                                   // Ctrl held, onto the id
  assert.deepEqual(on(), [true, false, false, true]);
  handlers.mousemove(over(null, true));                                   // off it
  assert.deepEqual(on(), [false, false, false, false]);
  handlers.mousemove(over(link, true));
  handlers.mouseout({ ctrlKey: true, relatedTarget: null });              // out of the window
  assert.deepEqual(on(), [false, false, false, false]);
});

// ---- the Hidden panel's Gone views: cards whose session has gone from disk ----
test('orphans are the session cards with no transcript, and the three views split them from the hidden cards', () => {
  fresh({
    live: { bucket: 'b1', notes: 'on disk' },
    liveHid: { bucket: 'b0', hidden: true, notes: 'x' },
    gone: { bucket: 'b1', notes: 'orphan', title: 'Gone session' },
    goneHid: { bucket: 'b0', hidden: true, tags: ['alpha'] },
    goneDel: { bucket: 'b0', deleted: true, notes: 'x' },
    item1: { bucket: 'b0', nonClaude: true, title: 'An item' },
    itemHid: { bucket: 'b0', nonClaude: true, hidden: true, title: 'Hidden item' },
  }, [S('live', 'Live'), S('liveHid', 'Live hidden')]);
  assert.deepEqual(h.j(`orphanItems().map(s=>s.id).sort()`), ['gone', 'goneDel', 'goneHid']);   // items never are
  assert.deepEqual(h.j(`orphanItem('gone')`), { id: 'gone', title: 'Gone session', orphan: true });
  assert.equal(h.ev(`orphanItem('goneHid').title`), 'Session goneHid');       // no remembered title: its short id
  assert.deepEqual(h.j(`viewSessions('hidden').map(s=>s.id).sort()`), ['itemHid', 'liveHid']);
  assert.deepEqual(h.j(`viewSessions('gone').map(s=>s.id)`), ['gone']);
  assert.deepEqual(h.j(`viewSessions('gonehidden').map(s=>s.id)`), ['goneHid']);   // flagged deleted is in none
  assert.equal(h.ev(`isOrphan('gone')`), true);
  assert.equal(h.ev(`isOrphan('item1')`), false);
  assert.equal(h.ev(`isOrphan('live')`), false);
  assert.equal(h.ev(`findItem('gone').orphan`), true);
  assert.equal(h.ev(`findItem('live').title`), 'Live');
  assert.equal(h.ev(`findItem('nope')`), null);
  assert.equal(h.ev(`allItems().some(s=>s.id==='gone')`), false);              // never on the board
  assert.equal(h.ev(`sidAndTitle('gone')`), 'gone - Gone session');          // the copy-id item names it
  h.ev(`commitTitleEdit('gone', 'Renamed orphan')`);                          // a rename lands on the card
  assert.equal(h.ev(`store.cards.gone.title`), 'Renamed orphan');
});

test('Keep as item puts an orphan back in its column as an item under the same id, and undo takes it back', () => {
  fresh({ gone: { bucket: 'b1', hidden: true, notes: 'n', tags: ['alpha'], title: 'Gone session' } }, []);
  h.ctx.CSS = { escape: s => s };                                             // the board scrolls to the kept card by a selector
  h.ev(`keepAsItem('gone')`);
  const c = h.j(`store.cards.gone`);
  assert.equal(c.nonClaude, true);
  assert.equal(c.hidden, false);
  assert.equal(c.bucket, 'b1');                                               // its old column
  assert.equal(c.title, 'Gone session');
  assert.deepEqual(c.tags, ['alpha']);
  assert.equal(c.notes, 'n');
  assert.ok(c.lastEditedUtc);
  assert.equal(h.ev(`allItems().some(s=>s.id==='gone' && s.nonClaude)`), true);
  assert.deepEqual(h.j(`orphanItems()`), []);
  h.ev(`undo()`);
  assert.equal(h.ev(`!!store.cards.gone.nonClaude`), false);
  assert.equal(h.ev(`store.cards.gone.hidden`), true);
  // A card whose session is on disk is never made an item.
  fresh({ live: { bucket: 'b1', notes: 'n' } }, [S('live', 'Live')]);
  h.ev(`keepAsItem('live')`);
  assert.equal(h.ev(`!!store.cards.live.nonClaude`), false);
});

test('a kept item whose session comes back is that session’s card again', () => {
  fresh({ gone: { bucket: 'b1', notes: 'n', title: 'Gone session' } }, [], { bridge: true });
  h.ctx.CSS = { escape: s => s };
  h.ev(`keepAsItem('gone')`);
  h.ev(`applySessions(${JSON.stringify([S('gone', 'Back again')])})`);
  assert.equal(h.ev(`store.cards.gone.nonClaude`), false);
  assert.equal(h.ev(`allItems().filter(s=>s.id==='gone').length`), 1);        // drawn once, as the session
  assert.equal(h.ev(`store.cards.gone.title`), 'Back again');                 // rememberTitles takes it up again
  assert.equal(h.ev(`store.cards.gone.bucket`), 'b1');
  assert.equal(h.ev(`flushSave()`), true);
});

test('an orphan’s card greys its resume button, says it is gone, and offers Keep as item, Hide and Remove', () => {
  fresh({
    gone: { bucket: 'b1', notes: 'n', title: 'Gone session', hiddenUtc: '2026-01-01T00:00:00Z' },
    goneHid: { bucket: 'b0', hidden: true, hiddenUtc: '2026-01-01T00:00:00Z', notes: 'x' },
  }, []);
  const html = id => h.ev(`cardEl(orphanItem('${id}'), true).innerHTML`);
  const a = html('gone');
  assert.match(a, /Session gone from disk/);
  assert.match(a, /<button class="iconbtn-card" disabled title="The session file is in no watched folder/);
  assert.doesNotMatch(a, /data-vscode=|data-vscode-title=/);                  // nothing to resume
  assert.match(a, /data-keep-item="gone"/);
  assert.match(a, /data-hide="gone"/);
  assert.match(a, /data-remove-orphan="gone"/);
  assert.doesNotMatch(a, /data-restore=|data-delete=/);                       // no column to restore it to
  assert.doesNotMatch(a, /Hidden: /);                                          // an old hide stamp isn't shown on a card that isn't hidden
  const b = html('goneHid');
  assert.match(b, /Hidden: /);
  assert.doesNotMatch(b, /data-hide=/);                                        // already hidden
  assert.match(b, /data-keep-item="goneHid"/);
  assert.match(b, /data-remove-orphan="goneHid"/);
  assert.match(a, /aria-label="Keep as item" class="iconbtn-card"/);         // an icon on the card, to fit its width...
  assert.match(h.ev(`orphanStateBtns('gone', store.cards.gone, true)`), />Keep as item<\/button>/);   // ...and words in the maximised card
});

test('the Hidden panel switches between its three views, each counted, and the eye button opens it on Hidden', () => {
  fresh({
    liveHid: { bucket: 'b0', hidden: true },
    gone: { bucket: 'b1', notes: 'n', tags: ['alpha'] },
    gone2: { bucket: 'b1', notes: 'm' },
    goneHid: { bucket: 'b0', hidden: true, notes: 'x' },
  }, [S('liveHid', 'Live hidden')]);
  const els = {};
  h.ctx.document.getElementById = id => (els[id] ??= stubEl());
  h.ev(`renderHidden(true)`);                                                   // shut: the button still counts the hidden ones
  assert.equal(els.hcount.textContent, '(1)');
  h.ev(`openHiddenView('gone')`);
  const panel = els.hiddenPanel.innerHTML;
  assert.match(panel, /data-hview="hidden"[^>]*>Hidden <span class="muted">1</);
  assert.match(panel, /class="segbtn active" data-hview="gone"[^>]*>Gone from disk <span class="muted">2</);
  assert.match(panel, /data-hview="gonehidden"[^>]*>Gone, hidden <span class="muted">1</);
  assert.match(panel, /<option value="recent">Last edited</);
  assert.match(panel, /Keep as item<\/strong> \(the box with the up arrow\) puts a card back/);
  h.ev(`tagFilter.set('alpha', true); renderHidden(true)`);                    // a filter: "n of total"
  assert.match(els.hiddenPanel.innerHTML, /Gone from disk <span class="muted">1 of 2</);
  assert.match(els.hiddenPanel.innerHTML, /Gone, hidden <span class="muted">0 of 1</);
  h.ev(`tagFilter.clear(); setHiddenView('gonehidden')`);
  assert.match(els.hiddenPanel.innerHTML, /<option value="recent">Recently hidden</);
  h.ev(`toggleHiddenView()`);                                                   // shut: the view stays as it was...
  assert.equal(h.ev(`hiddenView`), 'gonehidden');
  h.ev(`toggleHiddenView()`);                                                   // ...but the eye button always opens it on Hidden
  assert.equal(h.ev(`hiddenView`), 'hidden');
  assert.match(els.hiddenPanel.innerHTML, /class="segbtn active" data-hview="hidden"/);
});

test('tag and day counts, the oldest badge and the report take in the panel’s cards only while it shows them', () => {
  fresh({
    liveHid: { bucket: 'b0', hidden: true, tags: ['alpha'] },
    gone: { bucket: 'b1', tags: ['alpha', 'beta'], notes: 'n' },
  }, [S('liveHid', 'Live hidden'), S('board', 'On board')]);
  const tags = () => h.j(`tagCounts()`);
  const all = () => h.ev(`dayFilterCounts(dayFilterDefs()).get(null)`);
  assert.deepEqual(tags(), {});                                                 // panel shut: neither
  assert.equal(all(), 1);                                                       // the board's one card
  h.ev(`showHidden=true; hiddenView='hidden'`);
  assert.deepEqual(tags(), { alpha: 1 });                                       // the hidden card
  assert.equal(all(), 2);
  assert.equal(h.ev(`hiddenCardsShown()`), true);
  h.ev(`hiddenView='gone'`);
  assert.deepEqual(tags(), { alpha: 1, beta: 1 });                              // the orphan, not the hidden card
  assert.equal(all(), 2);
  assert.equal(h.ev(`hiddenCardsShown()`), false);                              // so the badge and the report leave hidden cards out
});

test('Maintenance offers to review its orphaned cards in the panel', () => {
  fresh({ gone: { bucket: 'b0', notes: 'n' } }, []);
  let html = '';
  h.ctx.document.getElementById = id => { const e = stubEl(); if (id === 'maintBody') Object.defineProperty(e, 'innerHTML', { set(v) { html = v; }, get() { return html; } }); return e; };
  h.ev(`renderMaintenance()`);
  assert.match(html, /<button data-review-orphans [^>]*>Review in panel<\/button>/);
});

// ---- running sessions: the icon in front of "Claude last timestamp", and the Live filter ----
// The host reads Claude Code's process files and posts `live`; these drive onLive the way
// the bridge does.
function liveBoard() {
  fresh({ busy: { bucket: 'b0' }, idle: { bucket: 'b0' }, closed: { bucket: 'b0' },
          item1: { bucket: 'b0', tags: [], description: '', notes: '', hidden: false, deleted: false, nonClaude: true, title: 'Item' } },
        [S('busy', 'Busy'), S('idle', 'Idle'), S('closed', 'Closed')]);
  h.ev(`onLive({sessions:[{id:'busy',status:'busy',sinceUtc:'2026-12-11T03:20:00Z'},{id:'idle',status:'idle',sinceUtc:'2026-12-11T02:56:00Z'},{id:'odd',status:'waiting'}]})`);
}
const liveRow = id => h.ev(`actRowHtml(sessions.find(s=>s.id==='${id}'))`);

test('a running session wears a spinner while Claude works and a tick while it waits; a closed one wears nothing', () => {
  liveBoard();
  assert.equal(h.ev(`liveStateOf('busy')`), 'busy');
  assert.equal(h.ev(`liveStateOf('idle')`), 'idle');
  assert.equal(h.ev(`liveStateOf('closed')`), '');
  assert.equal(h.ev(`liveStateOf('odd')`), 'waiting');                             // stopped until you answer (no card here)
  assert.match(liveRow('busy'), /^<div class="card-activity[^"]*" data-act-sid="busy" [^>]*><span class="live-ic" data-live-sid="busy" data-live="busy" title="Claude is working in this session right now — since [^"]+"><svg class="ic live-spin" /);
  assert.match(liveRow('idle'), /<span class="live-ic" data-live-sid="idle" data-live="idle" title="Open in Claude Code — Claude finished its turn at [^"]+"><svg class="ic" viewBox="0 0 24 24"><circle /);
  // The slot is there, empty, so the icon can arrive in place when the session starts.
  assert.match(liveRow('closed'), /<span class="live-ic" data-live-sid="closed" data-live="" title=""><\/span><span class="act-text">Claude last timestamp: /);
  // An empty slot takes no room to hover, so the row's tooltip says the session is closed.
  assert.match(liveRow('closed'), /title="Latest recorded activity in the session log — [^"]*\nNot open in Claude Code"/);
  assert.doesNotMatch(liveRow('busy'), /Not open in Claude Code/);
  assert.doesNotMatch(liveRow('idle'), /Not open in Claude Code/);
  // No stamp in the file: the tooltip just doesn't say since when.
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'}]})`);
  assert.match(liveRow('busy'), /title="Claude is working in this session right now">/);
});

test('every spinner starts at the clock\'s point in its turn, so one a render draws again carries on where it was', () => {
  liveBoard();
  assert.match(h.ev(`liveIconSvg('busy')`), /style="animation-delay:-\d{1,3}ms"/);
  assert.equal(h.ev(`LIVE_SPIN_MS`), 1000);
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  assert.match(html, /\.live-ic svg\.live-spin\{animation:liveSpin 1s linear infinite;\}/);   // the same turn the JS phases against
  assert.match(html, /prefers-reduced-motion: reduce\)\{ \.live-ic svg\.live-spin\{animation:none;\}/);
  assert.match(html, /\.live-ic:empty\{display:none;\}/);
});

test('the age tick and the stamp repaint rewrite only the text, so the icon in front stays', () => {
  liveBoard();
  const row = stubEl(), text = stubEl();
  row.dataset.actSid = 'busy'; row.innerHTML = '<span class="live-ic">SPIN</span>';
  row.querySelector = sel => (sel === '.act-text' ? text : null);
  h.ctx.document.querySelectorAll = sel => (sel.startsWith('.card-activity') ? [row] : []);
  h.ev(`tickAges()`);
  assert.match(text.textContent, /^Claude last timestamp: /);
  assert.equal(row.textContent, '');
  text.textContent = '';
  h.ev(`paintActRows()`);
  assert.match(text.textContent, /^Claude last timestamp: /);
  assert.equal(row.innerHTML, '<span class="live-ic">SPIN</span>');
});

test('a live update sets every icon in place, leaving an unchanged spinner alone so it doesn\'t restart', () => {
  liveBoard();
  const spinning = stubEl(), quiet = stubEl();
  spinning.dataset.liveSid = 'busy'; spinning.dataset.live = 'busy'; spinning.innerHTML = 'STILL-TURNING';
  quiet.dataset.liveSid = 'closed'; quiet.dataset.live = '';
  h.ctx.document.querySelectorAll = sel => (sel.startsWith('.live-ic') ? [spinning, quiet] : []);
  h.ev(`onLive({sessions:[{id:'busy',status:'busy',sinceUtc:'2026-12-11T03:20:00Z'},{id:'closed',status:'idle'}]})`);
  assert.equal(spinning.innerHTML, 'STILL-TURNING');
  assert.equal(quiet.dataset.live, 'idle');
  assert.match(quiet.innerHTML, /<circle /);
  assert.match(quiet.title, /^Open in Claude Code — Claude finished its turn/);
  h.ev(`onLive({sessions:[]})`);                                                  // both closed
  assert.equal(spinning.innerHTML, '');
  assert.equal(spinning.dataset.live, '');
  assert.equal(spinning.title, '');
});

test('a live update sets the closed note on each timestamp row in place, and takes it off again', () => {
  liveBoard();
  const row = stubEl(), ic = stubEl();
  row.dataset.actSid = 'busy';
  ic.dataset.liveSid = 'busy'; ic.dataset.live = 'busy'; ic.parentElement = row;
  h.ctx.document.querySelectorAll = sel => (sel.startsWith('.live-ic') ? [ic] : []);
  h.ev(`onLive({sessions:[]})`);
  assert.match(row.title, /^Latest recorded activity in the session log — .*\nNot open in Claude Code$/s);
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'}]})`);
  assert.doesNotMatch(row.title, /Not open in Claude Code/);
});

test('the Live filter shows only the sessions Claude is working in, the ones it has finished, or the closed ones; items and gone cards pass none', () => {
  liveBoard();
  const passing = () => h.j(`allItems().filter(s=>passesViewFilters(s, cardOf(s.id))).map(s=>s.id).sort()`);
  assert.deepEqual(passing(), ['busy', 'closed', 'idle', 'item1']);
  h.ev(`setLiveFilter('busy')`);
  assert.deepEqual(passing(), ['busy']);
  h.ev(`setLiveFilter('idle')`);
  assert.deepEqual(passing(), ['idle']);
  h.ev(`setLiveFilter('closed')`);
  assert.deepEqual(passing(), ['closed']);                                        // not the item, which no process could hold
  h.ev(`setLiveFilter('closed')`);                                                // the lit button again: off
  assert.deepEqual(h.j('[...liveFilter]'), []);
  h.ev(`setLiveFilter('busy'); setLiveFilter('')`);                                // or Off
  assert.deepEqual(h.j('[...liveFilter]'), []);
  h.ev(`setLiveFilter('compacting')`);                                            // not a button
  assert.deepEqual(h.j('[...liveFilter]'), []);
  // A gone card's file is in no watched folder, whatever a process says of its id.
  assert.equal(h.ev(`liveFilter=new Set(['busy']); inLiveFilter({id:'busy', orphan:true})`), false);
  assert.equal(h.ev(`liveFilter=new Set(['closed']); inLiveFilter({id:'nobody', orphan:true})`), false);
  // A session held under a status the board doesn't know is open, so not closed: it goes
  // with Needs you rather than fall between the buttons, as 'waiting' once did.
  h.ev(`onLive({sessions:[{id:'closed',status:'compacting'}]})`);
  assert.equal(h.ev(`liveFilter=new Set(['closed']); inLiveFilter(sessions.find(s=>s.id==='closed'))`), false);
  assert.equal(h.ev(`liveFilterKey(sessions.find(s=>s.id==='closed'))`), 'waiting');
  assert.equal(h.ev(`liveFilter=new Set(['waiting']); inLiveFilter(sessions.find(s=>s.id==='closed'))`), true);
});

test('a session stopped until you answer wears the speech bubble, says what it waits on, and only Needs you shows it', () => {
  liveBoard();
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'waiting',waitingFor:'permission prompt',sinceUtc:'2026-12-18T02:43:29Z'}]})`);
  assert.equal(h.ev(`liveStateOf('idle')`), 'waiting');
  assert.match(liveRow('idle'), /<span class="live-ic" data-live-sid="idle" data-live="waiting" title="Needs you — Claude is waiting for you \(permission prompt\) — since [^"]+"><svg class="ic" viewBox="0 0 24 24"><path d="M7\.9 20A9 9 0 1 0 4 16\.1L2 22Z"\/><path d="M12 8v4"\/><path d="M12 16h\.01"\/><\/svg><\/span>/);
  assert.doesNotMatch(liveRow('idle'), /Not open in Claude Code/);
  // No reason in the file: the tooltip just doesn't name one.
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'waiting'}]})`);
  assert.match(liveRow('idle'), /title="Needs you — Claude is waiting for you">/);
  // A status the board doesn't know wears the same icon, and the tooltip says what Claude Code called it.
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'compacting'}]})`);
  assert.match(liveRow('idle'), /data-live="waiting" title="Needs you\? Claude Code says this session is “compacting”, which this board doesn't know yet"><svg class="ic" viewBox="0 0 24 24"><path d="M7\.9 20A/);

  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'waiting',waitingFor:'permission prompt'}]})`);
  const passing = () => h.j(`allItems().filter(s=>passesViewFilters(s, cardOf(s.id))).map(s=>s.id).sort()`);
  h.ev(`setLiveFilter('waiting')`);
  assert.deepEqual(passing(), ['idle']);
  h.ev(`setLiveFilter('idle')`);
  assert.deepEqual(passing(), []);                                                 // not under the tick: Claude hasn't finished
  h.ev(`setLiveFilter('closed')`);
  assert.deepEqual(passing(), ['closed']);                                         // nor closed: its process is running
  h.ev(`setLiveFilter('')`);
  assert.deepEqual(h.j(`dayFilterCounts(dayFilterDefs()).live`), { busy: 1, idle: 0, waiting: 1, closed: 1 });
  h.ev(`liveFilter=new Set(['waiting'])`);
  assert.equal(h.ev('describeFilters(snapshotFilters())'), 'needs you only');
});

test('under Needs you a session reaching a prompt joins the board; its reason changing moves nothing, and answering it moves it out', () => {
  liveBoard();
  const { drawn } = keptBoard();
  h.ev(`setLiveFilter('waiting')`);
  assert.deepEqual(ids(drawn()), []);                                              // liveBoard's waiting session has no card
  h.ev(`onLive({sessions:[{id:'busy',status:'waiting',waitingFor:'permission prompt'},{id:'idle',status:'idle'}]})`);
  assert.deepEqual(ids(drawn()), ['busy']);
  // Compared by the button each answers to, not the raw status: a new reason, or a
  // status the board doesn't know, is still Needs you.
  const was = `new Map([['busy',{status:'waiting',waitingFor:'permission prompt'}],['idle',{status:'idle'}]])`;
  assert.equal(h.ev(`liveFilterMoved(${was}, new Map([['busy',{status:'waiting',waitingFor:'input needed'}],['idle',{status:'idle'}]]))`), false);
  assert.equal(h.ev(`liveFilterMoved(${was}, new Map([['busy',{status:'compacting'}],['idle',{status:'idle'}]]))`), false);
  // Answered, Claude works on: the card leaves Needs you.
  assert.equal(h.ev(`liveFilterMoved(${was}, new Map([['busy',{status:'busy'}],['idle',{status:'idle'}]]))`), true);
  h.ev(`dragging=true; onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'idle'}]})`);
  assert.equal(h.ev('liveRedrawOwed'), true);
  h.ev(`dragging=false; flushPending()`);
  assert.deepEqual(ids(drawn()), []);
});

test('Clear filters clears the Live filter, and Reapply puts it back and names it', () => {
  liveBoard();
  keptBoard();
  h.ev(`liveFilter=new Set(['busy'])`);
  assert.equal(h.ev('nonTagFilterActive()'), true);
  const snap = h.ev('snapshotFilters()');
  assert.equal(h.ev('describeFilters')(snap), 'Claude working now only');
  h.ev('applyFilters(null)');
  assert.deepEqual(h.j('[...liveFilter]'), []);
  assert.equal(h.ev('anyFilterActive()'), false);
  h.ev('applyFilters')(snap);
  assert.deepEqual(h.j('[...liveFilter]'), ['busy']);
  h.ev(`liveFilter=new Set(['idle'])`);
  assert.equal(h.ev('describeFilters(snapshotFilters())'), 'turn finished only');
  h.ev(`liveFilter=new Set(['closed'])`);
  const closed = h.ev('snapshotFilters()');
  assert.equal(h.ev('describeFilters')(closed), 'closed sessions only');
  h.ev('applyFilters(null)');
  h.ev('applyFilters')(closed);
  assert.deepEqual(h.j('[...liveFilter]'), ['closed']);
});

test('under the Live filter a session starting or finishing redraws the board, but not under a drag: it waits for flushPending', () => {
  liveBoard();
  const { drawn } = keptBoard();
  h.ev(`setLiveFilter('busy')`);
  assert.deepEqual(ids(drawn()), ['busy']);
  h.ev(`onLive({sessions:[{id:'busy',status:'idle'},{id:'idle',status:'busy'}]})`);   // one finished, the other started
  assert.deepEqual(ids(drawn()), ['idle']);
  h.ev(`dragging=true; onLive({sessions:[{id:'busy',status:'busy'}]})`);
  assert.deepEqual(ids(drawn()), []);                                             // nothing redrawn under the drag
  assert.equal(h.ev('liveRedrawOwed'), true);
  h.ev(`dragging=false; flushPending()`);                                         // the drag ends
  assert.deepEqual(ids(drawn()), ['busy']);
  assert.equal(h.ev('liveRedrawOwed'), false);
  // A change that moves nothing in or out of the filter redraws nothing.
  h.ev(`onLive({sessions:[{id:'busy',status:'busy',sinceUtc:'2026-12-11T05:00:00Z'},{id:'idle',status:'idle'}]})`);
  assert.deepEqual(ids(drawn()), []);
  // Nor does any change with the filter off: the icons are set in place.
  h.ev(`setLiveFilter('')`); drawn();
  h.ev(`onLive({sessions:[]})`);
  assert.deepEqual(ids(drawn()), []);
});

test('ctrl+click lights several Live buttons at once, and the board shows the cards of any of them', () => {
  liveBoard();
  const passing = () => h.j(`allItems().filter(s=>passesViewFilters(s, cardOf(s.id))).map(s=>s.id).sort()`);
  const lit = () => h.j('[...liveFilter].sort()');
  const ctrl = '{ctrlKey:true}';
  h.ev(`setLiveFilter('idle')`);
  h.ev(`setLiveFilter('closed', ${ctrl})`);                                       // added to the lit one
  assert.deepEqual(lit(), ['closed', 'idle']);
  assert.deepEqual(passing(), ['closed', 'idle']);                                 // every session Claude has finished with or closed; still not the item
  assert.equal(h.ev('describeFilters(snapshotFilters())'), 'turn finished or closed sessions only');
  // Under two lit buttons, a session moving from one to the other moves nothing.
  const odd = `['odd',{status:'waiting'}]`;                                         // liveBoard's waiting session, which has no card
  assert.equal(h.ev(`liveFilterMoved(liveSessions, new Map([['busy',{status:'busy'}],${odd}]))`), false);   // idle closed: still shown
  assert.equal(h.ev(`liveFilterMoved(liveSessions, new Map([['busy',{status:'busy'}],['idle',{status:'busy'}],${odd}]))`), true);
  h.ev(`setLiveFilter('idle', {metaKey:true})`);                                  // taken out again (⌘ counts as ctrl)
  assert.deepEqual(lit(), ['closed']);
  h.ev(`setLiveFilter('closed', ${ctrl})`);                                       // the last one out: off
  assert.deepEqual(lit(), []);
  assert.deepEqual(passing(), ['busy', 'closed', 'idle', 'item1']);
  // A plain click picks just that button, whatever was lit.
  h.ev(`setLiveFilter('busy'); setLiveFilter('idle', ${ctrl}); setLiveFilter('closed')`);
  assert.deepEqual(lit(), ['closed']);
  h.ev(`setLiveFilter('busy', ${ctrl}); setLiveFilter('')`);                      // and Off clears the lot
  assert.deepEqual(lit(), []);
  // Clear filters and Reapply bring back both.
  h.ev(`setLiveFilter('idle'); setLiveFilter('closed', ${ctrl})`);
  const snap = h.ev('snapshotFilters()');
  h.ev('applyFilters(null)');
  assert.deepEqual(lit(), []);
  h.ev('applyFilters')(snap);
  assert.deepEqual(lit(), ['closed', 'idle']);
});

test('under the closed filter a session closing joins the board, and one opening leaves it', () => {
  liveBoard();
  const { drawn } = keptBoard();
  h.ev(`setLiveFilter('closed')`);
  assert.deepEqual(ids(drawn()), ['closed']);
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'}]})`);                         // idle's panel closed
  assert.deepEqual(ids(drawn()), ['closed', 'idle']);
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'closed',status:'idle'}]})`);   // and another opened
  assert.deepEqual(ids(drawn()), ['idle']);
  // Busy turning idle opens and closes nothing.
  h.ev(`onLive({sessions:[{id:'busy',status:'idle'},{id:'closed',status:'idle'}]})`);
  assert.deepEqual(ids(drawn()), []);
});

test('the Live filter sits after Type: Off and four icon buttons, each named for a screen reader', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'wwwroot', 'index.html'), 'utf8');
  const type = html.indexOf('id="typefilter"'), live = html.indexOf('id="livefilter"'), code = html.indexOf('id="codefilterlbl"');
  assert.ok(type > 0 && type < live && live < code);
  assert.match(html, /<button class="segbtn" id="liveoff" onclick="setLiveFilter\(''\)"[^>]*>Off<\/button>/);
  assert.match(html, /<button class="segbtn liveseg" id="livebusy" onclick="setLiveFilter\('busy', event\)"[^>]*aria-label="Claude working"><svg/);
  assert.match(html, /<button class="segbtn liveseg" id="liveidle" onclick="setLiveFilter\('idle', event\)"[^>]*aria-label="Finished its turn"><svg/);
  assert.match(html, /<button class="segbtn liveseg" id="livewaiting" onclick="setLiveFilter\('waiting', event\)"[^>]*aria-label="Needs you"><svg/);
  assert.match(html, /<button class="segbtn liveseg" id="liveclosed" onclick="setLiveFilter\('closed', event\)"[^>]*aria-label="Closed"><svg/);
  // Most active to least: working, finished, needs you, closed.
  const order = ['liveoff', 'livebusy', 'liveidle', 'livewaiting', 'liveclosed'].map(id => html.indexOf(`id="${id}"`));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // Closed is the tick's ring with a slash through it: the same family, saying "nothing here".
  assert.match(html, /id="liveclosed"[^\n]*<circle cx="12" cy="12" r="10"\/><path d="m9 15 6-6"\/>/);
  // Needs you is the icon its cards wear: a speech bubble with a "!" in it.
  const bubble = h.ev(`liveIconSvg('waiting')`);
  assert.ok(html.includes(`id="livewaiting"`) && html.split('\n').find(l => l.includes('id="livewaiting"')).includes(bubble), 'the button wears liveIconSvg(\'waiting\')');
  // Each icon is followed by the slot its count is written into.
  for (const id of ['livebusy', 'liveidle', 'livewaiting', 'liveclosed'])
    assert.match(html, new RegExp(`id="${id}"[^\\n]*</svg><span class="live-n"></span></button>`), id);
});

test('the day buttons count only the cards the Live and Project filters let through', () => {
  liveBoard();
  const all = () => h.ev(`dayFilterCounts(dayFilterDefs()).get(null)`);
  assert.equal(all(), 4);                                                          // busy, idle, closed and the item
  h.ev(`liveFilter=new Set(['busy'])`);
  assert.equal(all(), 1);
  h.ev(`liveFilter=new Set(['idle'])`);
  assert.equal(all(), 1);
  h.ev(`liveFilter=new Set(['closed'])`);
  assert.equal(all(), 1);                                                          // the closed session, not the item
  twoProjects();
  assert.equal(all(), 4);                                                          // a1, a2, b1 and the item
  h.ev(`projectFilter=${JSON.stringify(P2)}`);
  assert.equal(all(), 2);                                                          // b1, and the item, which belongs to no folder
});

test('each Live button counts the cards it would show: through every other filter, the day buttons too, but not its own', () => {
  liveBoard();
  const live = () => h.j(`dayFilterCounts(dayFilterDefs()).live`);
  assert.deepEqual(live(), { busy: 1, idle: 1, waiting: 0, closed: 1 });           // the item is none of them
  h.ev(`liveFilter=new Set(['busy'])`);
  assert.deepEqual(live(), { busy: 1, idle: 1, waiting: 0, closed: 1 });           // the lit one doesn't narrow the others
  h.ev(`liveFilter=new Set(); dayFilterKeys=new Set(['d0'])`);                           // every card here was last active long before today
  assert.deepEqual(live(), { busy: 0, idle: 0, waiting: 0, closed: 0 });
  h.ev(`dayFilterKeys=new Set(['older'])`);
  assert.deepEqual(live(), { busy: 1, idle: 1, waiting: 0, closed: 1 });
  h.ev(`dayFilterKeys.clear(); tagFilter.set('alpha', true); addCardTag('idle','alpha',false)`);
  assert.deepEqual(live(), { busy: 0, idle: 1, waiting: 0, closed: 0 });
  h.ev(`tagFilter.clear(); hideCard('busy')`);                                    // off the board, and the Hidden panel isn't showing it
  assert.deepEqual(live(), { busy: 0, idle: 1, waiting: 0, closed: 1 });
});

test('a session starting or finishing updates the Live buttons\' counts, with the filter off or on', () => {
  liveBoard();
  const { els } = keptBoard();
  const n = {};
  for (const id of ['livebusy', 'liveidle', 'livewaiting', 'liveclosed']) {
    n[id] = stubEl();
    els[id] = stubEl();
    els[id].querySelector = sel => (sel === '.live-n' ? n[id] : null);
  }
  h.ev(`onLive({sessions:[{id:'busy',status:'busy'},{id:'idle',status:'busy'}]})`);
  assert.equal(n.livebusy.textContent, '(2)');
  assert.equal(n.liveidle.textContent, '(0)');
  assert.equal(n.livewaiting.textContent, '(0)');
  assert.equal(n.liveclosed.textContent, '(1)');
  // The icons are named for a screen reader in aria-label, so the count goes there as well.
  assert.equal(els.livebusy.getAttribute('aria-label'), 'Claude working (2)');
  assert.equal(els.liveidle.getAttribute('aria-label'), 'Finished its turn (0)');
  assert.equal(els.livewaiting.getAttribute('aria-label'), 'Needs you (0)');
  assert.equal(els.liveclosed.getAttribute('aria-label'), 'Closed (1)');
  h.ev(`setLiveFilter('busy'); onLive({sessions:[{id:'busy',status:'idle'},{id:'idle',status:'busy'},{id:'closed',status:'idle'}]})`);
  assert.equal(n.livebusy.textContent, '(1)');
  assert.equal(n.liveidle.textContent, '(2)');
  assert.equal(n.liveclosed.textContent, '(0)');
  h.ev(`onLive({sessions:[{id:'busy',status:'waiting',waitingFor:'permission prompt'},{id:'idle',status:'busy'},{id:'closed',status:'idle'}]})`);
  assert.equal(n.livewaiting.textContent, '(1)');
  assert.equal(els.livewaiting.getAttribute('aria-label'), 'Needs you (1)');
  assert.equal(n.liveidle.textContent, '(1)');
});

// ---- Maintenance: purge hidden sessions ----
const daysAgo = d => new Date(Date.now() - d * 86400000).toISOString();
const card = (extra = {}) => ({ bucket: 'b0', tags: [], description: '', notes: '', hidden: true, deleted: false, ...extra });
function purgeBoard() {
  fresh({
    old: card(), older: card({ notes: 'worth keeping' }), tagged: card({ tags: ['alpha'] }), status: card({ description: 'waiting on Sam' }),
    young: card(), shown: card({ hidden: false }), deleted: card({ deleted: true }), running: card(),
  }, [S('old', 'Old', daysAgo(100)), S('older', 'Older', daysAgo(200)), S('tagged', 'Tagged', daysAgo(95)), S('status', 'Status', daysAgo(91)),
      S('young', 'Young', daysAgo(89)), S('shown', 'Shown', daysAgo(300)), S('deleted', 'Deleted', daysAgo(300)), S('running', 'Running', daysAgo(300))],
  { bridge: true });
  h.ev(`liveSessions=new Map([['running',{status:'idle'}]]); askModal=async()=>true; renderAll=()=>{}; renderMaintenance=()=>{}; showNotice=()=>{};`);
}

test('purge candidates: hidden sessions older than the days, oldest first, never deleted, shown or running ones', () => {
  purgeBoard();
  assert.equal(h.ev(`purgeDays`), 90);
  assert.deepEqual(h.j(`PURGE_DAY_CHOICES`), [30, 60, 90, 120, 180]);
  assert.deepEqual(h.j(`purgeCandidates(90).map(s=>s.id)`), ['older', 'old', 'tagged', 'status']);
  assert.deepEqual(h.j(`purgeCandidates(120).map(s=>s.id)`), ['older']);
  assert.deepEqual(h.j(`purgeCandidates(30).map(s=>s.id)`), ['older', 'old', 'tagged', 'status', 'young']);
});

test('purge sends a snapshot, then the ids and the days, after flushing the save the host checks against', async () => {
  purgeBoard();
  h.ev(`store.cards.young.hidden=true; save();`);          // a save still waiting out its debounce
  await h.ev(`purgeHiddenSessions()`);
  const types = h.posted().map(m => m.type);
  assert.deepEqual(types.slice(-3), ['save', 'snapshot', 'purgeSessions']);
  const m = h.posted().at(-1);
  assert.deepEqual(m.ids, ['older', 'old', 'tagged', 'status']);
  assert.equal(m.olderThanDays, 90);
  assert.equal(h.ev(`purgeBusy`), true);
});

test('purge: a cancelled confirmation sends nothing, and no snapshot when every card stays', async () => {
  purgeBoard();
  h.ev(`askModal=async()=>null`);
  await h.ev(`purgeHiddenSessions()`);
  assert.deepEqual(h.posted().filter(m => m.type === 'purgeSessions' || m.type === 'snapshot'), []);
  h.ev(`askModal=async()=>true; purgeDays=180;`);           // only 'older', whose card holds notes
  await h.ev(`purgeHiddenSessions()`);
  assert.deepEqual(h.posted().map(m => m.type).filter(t => t !== 'save'), ['purgeSessions']);
});

test('the answer removes the cards with nothing written on them, keeps the rest, and Undo brings them back', () => {
  purgeBoard();
  h.ev(`purgeBusy=true; onPurgeSessions({olderThanDays:90, purged:['old','older','tagged','status'], skipped:[{id:'young',reason:'r'}], leftovers:[]})`);
  assert.equal(h.ev(`'old' in store.cards`), false);
  for (const id of ['older', 'tagged', 'status', 'young']) assert.equal(h.ev(`'${id}' in store.cards`), true, id);
  assert.equal(h.ev(`store.cards.young.hidden`), true);    // left alone by the host: still hidden, as it was
  assert.equal(h.ev(`purgeBusy`), false);
  assert.deepEqual(h.j(`purgeLast`), { days: 90, purged: 4, skipped: [{ id: 'young', reason: 'r' }], leftovers: [] });
  h.ev(`undo()`);
  assert.equal(h.ev(`store.cards.old.hidden`), true);
});

test('the answer leaves every card alone when the host purged nothing', () => {
  purgeBoard();
  const before = h.j(`Object.keys(store.cards).sort()`);
  h.ev(`onPurgeSessions({olderThanDays:90, purged:[], skipped:[{id:'old',reason:'the transcript did not go to the Recycle Bin: Access is denied'}], leftovers:[]})`);
  assert.deepEqual(h.j(`Object.keys(store.cards).sort()`), before);
  assert.equal(h.ev(`undoStack.length`), 0);
});

test('a purged session drops off the list at once, before the held rescan, and counts again if it comes back', () => {
  purgeBoard();
  h.ev(`onPurgeSessions({olderThanDays:90, purged:['older'], skipped:[], leftovers:[]})`);
  assert.deepEqual(h.j(`purgeCandidates(90).map(s=>s.id)`), ['old', 'tagged', 'status']);     // the scan still lists it
  h.ev(`sessions=sessions.filter(s=>s.id!=='older'); purgeCandidates(90);`);                  // the rescan lands
  assert.equal(h.ev(`purgedIds.has('older')`), false);
  h.ev(`sessions.push(${JSON.stringify(S('older', 'Older', daysAgo(200)))})`);               // restored from the Recycle Bin
  assert.deepEqual(h.j(`purgeCandidates(90).map(s=>s.id)`), ['older', 'old', 'tagged', 'status']);
});

test('the confirmation names the cards that go in plain words', async () => {
  purgeBoard();
  let asked;
  h.ctx.__ask = a => { asked = a; return true; };
  h.ev(`askModal=async a=>__ask(a); purgeDays=180;`);
  h.ev(`store.cards.older.notes=''`);
  await h.ev(`purgeHiddenSessions()`);
  assert.equal(asked.title, 'Purge 1 hidden session older than 180 days?');
  assert.match(asked.body, /Its card is removed/);
});
