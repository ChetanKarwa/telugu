import { clipName } from "./clip.js";

const $ = (s, r = document) => r.querySelector(s);
/** Element builder: h("p", { class: "x", text: "hi", onclick }, ...children) */
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const ICONS = {
  visit: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  say: '<path d="M4 5h16v11H10l-6 4z"/>',
  you: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z"/><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const icon = (name) => { const t = document.createElement("template"); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; return t.content.firstChild; };
const btn = (text, cls, onclick) => h("button", { type: "button", class: cls, text, onclick });

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const S = { they: "aunty", you: "you_m", speed: "1", pass: "", saved: 0, ...load("telugu", {}) };
const keep = () => put("telugu", S);

// The lines live on this phone, so everything except Claude works with no internet.
let db, onData = null; // onData: redraws the lines on screen after they change
const view = $("#view"), tabs = $("#tabs"), sheet = $("#sheet");
const find = (id) => db.sections.find((s) => s.id === id);
const save = () => { put("telugu-db", db); onData?.(); };

let toastTimer;
function toast(msg) {
  const t = $("#toast"); (sheet.open ? sheet : document.body).append(t);
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 6000);
}

/* ---- Claude and new audio come from the backend, which needs internet ---- */
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname); // opened on the Mac that runs the backend
let backend = LOCAL ? "" : load("telugu-backend", "");
/** The backend's address can change, so the current one is kept in a small file on GitHub. */
async function findBackend() {
  const { gist, raw } = await (await fetch("config.json")).json();
  try { return JSON.parse((await (await fetch(gist, { cache: "no-store" })).json()).files["backend.json"].content).url; }
  catch { return (await (await fetch(raw + "?" + Date.now())).json()).url; }
}
async function call(path, data, again = true) {
  const away = new Error("Claude isn't answering. It runs on your Mac, so the Mac has to be open and online.");
  if (!navigator.onLine) throw new Error("You're offline. This needs internet.");
  if (!LOCAL && !backend) { backend = await findBackend().catch(() => ""); put("telugu-backend", backend); if (!backend) throw away; }
  let r;
  try { r = await fetch(backend + "/api/" + path, { method: data ? "POST" : "GET", headers: { "X-Pass": S.pass, ...(data && { "Content-Type": "application/json" }) }, body: data && JSON.stringify(data) }); }
  catch {
    const now = LOCAL || !again ? backend : await findBackend().catch(() => backend);
    if (now === backend) throw away;
    backend = now; put("telugu-backend", backend);
    return call(path, data, false);
  }
  if (r.status === 401) throw new Error("Claude needs your passcode. Enter it under You.");
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "That didn't go through. Try again in a moment.");
  return r;
}

/* ---- changing lines ---- */
const uid = () => Math.random().toString(36).slice(2, 10);
const brief = (l) => ({ id: l.id, who: l.who, te: l.te, hi: l.hi });
/** What Claude needs to know for a request: the learner's details and the lines around it. */
const request = (task, text, sid, l) => ({ task, text, about: db.about, section: sid && { title: find(sid).title, lines: find(sid).lines.map(brief) }, line: l && brief(l) });
/** Adds lines, or replaces existing ones while keeping the first version for undo. */
function useLines(sid, lines) {
  const s = find(sid);
  for (const { who, te, script, hi, note, replaces } of lines) {
    const next = { who, te, script, hi, note: note || "", own: true }, i = replaces ? s.lines.findIndex((x) => x.id === replaces) : -1;
    if (i < 0) s.lines.push({ id: uid(), ...next });
    else { const { id, original, ...was } = s.lines[i]; s.lines[i] = { id, ...next, original: original || was }; }
    ownClip(next).catch(() => {}); // fetch its audio now, while there is internet
  }
  save();
}
function undo(sid, l) { const s = find(sid); s.lines[s.lines.indexOf(l)] = { id: l.id, ...l.original }; save(); }
function remove(sid, l) { const s = find(sid); s.lines.splice(s.lines.indexOf(l), 1); save(); }

/* ---- sound: tap a line to hear it, tap again to stop ---- */
const AUDIO = "audio-1"; // the phone's store of clips; sw.js uses the same name
const VOICES = { they: ["aunty", "uncle"], you: ["you_m", "you_f"] };
const voiceOf = (l) => (l.who === "they" ? S.they : S.you);
const clip = (l, voice = voiceOf(l)) => "audio/" + clipName(voice, l.script);
/** Lines Claude wrote have no published clip: theirs is made once by the backend and kept on this phone. */
async function ownClip(l, voice = voiceOf(l)) {
  const store = await caches.open(AUDIO), url = clip(l, voice);
  let r = await store.match(url);
  if (!r) { r = await call("speak?" + new URLSearchParams({ voice, script: l.script })); await store.put(url, r.clone()); }
  return r.blob();
}
const player = new Audio();
let lit = null, blob = "";
const unlight = () => { lit?.classList.remove("on", "wait"); lit = null; };
player.onended = unlight;
player.onplaying = () => { lit?.classList.remove("wait"); lit?.classList.add("on"); };
player.onerror = () => { if (lit) { unlight(); toast(navigator.onLine ? "Couldn't get the audio. Try again in a moment." : "This clip isn't on your phone yet. Under You, download for offline."); } };
async function play(l, node) {
  const same = lit === node; player.pause(); unlight();
  if (same) return;
  lit = node; node.classList.add("wait");
  let src = clip(l);
  if (l.own) {
    try { src = URL.createObjectURL(await ownClip(l)); } catch (e) { if (lit === node) { unlight(); toast(e.message); } return; }
    if (lit !== node) return URL.revokeObjectURL(src);
    URL.revokeObjectURL(blob); blob = src;
  }
  player.src = src;
  player.defaultPlaybackRate = player.playbackRate = +S.speed;
  player.play().catch((e) => { if (e.name !== "AbortError" && lit === node) unlight(); });
}

/* ---- lines ---- */
function msg(l, onMore) {
  const d = h("div", { class: "msg " + l.who });
  d.append(h("button", { type: "button", class: "say", onclick: () => play(l, d) }, h("span", { class: "te", text: l.te }), h("span", { class: "hi", text: l.hi }), icon("sound")));
  if (onMore) d.append(h("button", { type: "button", class: "more", "aria-label": "Change this line", onclick: () => onMore(l) }, icon("more")));
  if (l.note) d.append(h("p", { class: "tip", text: l.note }));
  return d;
}
const theirName = () => (S.they === "uncle" ? "Uncle" : "Aunty");
const by = (who) => h("p", { class: "by " + who, text: who === "they" ? theirName() : "You" });
function thread(lines, onMore) {
  const out = []; let prev;
  for (const l of lines) { if (l.who !== prev) out.push(by(l.who)); out.push(msg(l, onMore)); prev = l.who; }
  return out;
}

/* ---- bottom sheet ---- */
function openSheet(title, body) { $("#sheetTitle").textContent = title; $("#sheetBody").replaceChildren(body); sheet.showModal(); sheet.scrollTop = 0; }
$("#sheetClose").append(icon("close"));
$("#sheetClose").onclick = () => sheet.close();
sheet.onclick = (e) => { if (e.target === sheet) sheet.close(); };
sheet.onclose = () => { player.pause(); unlight(); $("#sheetBody").replaceChildren(); };

/**
 * Asks Claude and lists what comes back in `out`, each with a button that saves it.
 * opts: label(line) for the button, section to save into, all (offer "Use all"), done() after a save.
 */
async function suggest(out, controls, data, opts) {
  const note = h("p", { class: "wait-note", text: "Claude is writing. About 10 seconds." });
  out.replaceChildren(note); controls.forEach((b) => (b.disabled = true));
  const token = (out.token = {});
  try {
    const { lines } = await (await call("suggest", data)).json();
    if (out.token !== token) return;
    if (!lines.length) { note.className = "empty"; note.textContent = "Nothing to change there. Try saying it another way."; return; }
    const left = new Set(lines), buttons = new Map();
    const use = (pick) => () => {
      const chosen = pick();
      useLines(opts.section, chosen);
      chosen.forEach((l) => left.delete(l));
      for (const [l, x] of buttons) if (!left.has(l)) { x.textContent = "Saved"; x.disabled = true; }
      if (left.size < 2) all?.remove();
      opts.done?.(left.size);
    };
    const all = opts.all && lines.length > 1 ? btn("Use all", "btn primary wide", use(() => [...left])) : null;
    out.replaceChildren(...lines.map((l) => {
      const b = btn(opts.label(l), "btn small", use(() => [l])); buttons.set(l, b);
      const old = l.replaces && find(opts.section)?.lines.find((x) => x.id === l.replaces);
      return h("div", { class: "opt" }, msg({ ...l, note: "" }), old && opts.all && h("p", { class: "was", text: "Instead of: " + old.te }), b);
    }));
    if (all) out.append(all);
  } catch (e) { if (out.token === token) { note.className = "empty"; note.textContent = e.message; } }
  finally { controls.forEach((b) => (b.disabled = false)); }
}

const QUICK = ["Say it differently", "Shorter", "More polite", "More casual", "Easier to say"];
function lineSheet(l, sid) {
  const out = h("div", { class: "opts", "aria-live": "polite" }), controls = [];
  const run = (text) => suggest(out, controls, request("change", text, sid, l), { label: () => "Use this", section: sid, done: () => sheet.close() });
  const input = h("input", { type: "text", maxlength: "500", enterkeyhint: "send", placeholder: "Or tell Claude: I came by train", "aria-label": "How should this line change?" });
  const send = h("button", { class: "send", "aria-label": "Ask Claude" }, icon("send"));
  const chips = QUICK.map((q) => btn(q, "chip", () => run(q)));
  controls.push(send, ...chips);
  const act = (fn) => () => { sheet.close(); fn(sid, l); };
  const del = btn("Remove line", "btn small danger", () => { if (del.armed) return act(remove)(); del.armed = true; del.textContent = "Tap again to remove"; });
  openSheet("Change this line", h("div", {},
    msg(l),
    h("div", { class: "chips" }, chips),
    h("form", { class: "composer", onsubmit: (e) => { e.preventDefault(); input.value.trim() ? run(input.value) : input.focus(); } }, input, send),
    out,
    h("div", { class: "row" }, l.original && btn("Back to the original", "btn small", act(undo)), del)));
}
function sectionSheet(sid, text) {
  const out = h("div", { class: "opts", "aria-live": "polite" });
  openSheet(`Change "${find(sid).title}"`, h("div", {}, h("p", { class: "asked", text: "You asked: " + text }), out));
  suggest(out, [], request("section", text, sid), { label: (l) => (l.replaces ? "Replace" : "Add"), section: sid, all: true, done: (left) => left || sheet.close() });
}

/* ---- screens ---- */
function visitView() {
  const parts = db.sections.filter((s) => s.id !== "mine");
  return h("div", { class: "page" },
    h("h1", { text: "Telugu for the parents" }),
    h("p", { class: "sub", text: "The visit in order, from the door to the goodbye. Tap any line to hear it." }),
    h("div", { class: "zari" }),
    !S.saved && h("a", { class: "nudge", href: "#you" }, h("span", { text: "Save it on this phone to use it with no internet" }), icon("next")),
    !db.about && h("a", { class: "nudge", href: "#you" }, h("span", { text: "Add your details so the replies are true for you" }), icon("next")),
    h("ol", { class: "parts" }, parts.map((s, i) => h("li", {}, h("a", { href: "#s-" + s.id },
      h("span", { class: "n", text: String(i + 1) }),
      h("span", { class: "t" }, h("b", { text: s.title }), h("span", { text: s.lines[0]?.te || "No lines yet" })),
      icon("next"))))));
}

function speedToggle() {
  const b = btn("Slow", "toggle", () => { S.speed = S.speed === "1" ? "0.7" : "1"; keep(); b.setAttribute("aria-pressed", String(S.speed !== "1")); });
  b.setAttribute("aria-pressed", String(S.speed !== "1"));
  return b;
}
function sectionView(id) {
  const list = h("div", { class: "thread" });
  onData = () => { const s = find(id); list.replaceChildren(...(s.lines.length ? thread(s.lines, (l) => lineSheet(l, id)) : [h("p", { class: "empty", text: "No lines here yet. Ask for some below." })])); };
  onData();
  const input = h("input", { type: "text", maxlength: "500", enterkeyhint: "send", placeholder: "Tell Claude what to change here", "aria-label": "Change this part of the visit" });
  return h("div", {},
    h("header", { class: "top" },
      h("a", { class: "icon", href: "#visit", "aria-label": "Back to the visit" }, icon("back")),
      h("h1", { text: find(id).title }), speedToggle(),
      h("a", { class: "btn primary small", href: "#p-" + id, text: "Practice" })),
    list,
    h("form", { class: "composer fixed", onsubmit: (e) => { e.preventDefault(); const t = input.value.trim(); if (!t) return input.focus(); input.value = ""; input.blur(); sectionSheet(id, t); } },
      input, h("button", { class: "send", "aria-label": "Ask Claude" }, icon("send"))));
}

/** Pairs each of their lines with your reply, so practice goes question by question. */
function turns(lines) {
  const out = []; let ask = null;
  for (const l of lines) {
    if (l.who === "they") { if (ask) out.push({ ask }); ask = l; } else { out.push({ ask, say: l }); ask = null; }
  }
  if (ask) out.push({ ask });
  return out;
}
function practiceView(id) {
  const T = turns(find(id).lines), body = h("div", { class: "thread" }), foot = h("div", { class: "foot" }), bar = h("i"), count = h("span", { class: "count" });
  let step = 0, shown = false;
  const draw = (auto) => {
    const t = T[step]; bar.style.width = (step / (T.length || 1)) * 100 + "%"; count.textContent = t ? `${step + 1} of ${T.length}` : "Done";
    if (!t) {
      body.replaceChildren(h("div", { class: "done" }, h("h2", { text: "That's the whole part." }), h("p", { class: "sub", text: "Run it again until the replies come without thinking." })));
      return foot.replaceChildren(h("a", { class: "btn", href: "#s-" + id, text: "Back to the lines" }), btn("Start again", "btn primary", () => { step = 0; draw(true); }));
    }
    const hide = t.say && !shown;
    body.replaceChildren(...[
      t.ask && [by("they"), msg(t.ask)],
      hide && [by("you"), h("div", { class: "prompt" }, h("p", { text: "Say this in Telugu, out loud" }), h("b", { text: t.say.hi }))],
      t.say && shown && [by("you"), msg(t.say)],
    ].flat().filter(Boolean));
    foot.replaceChildren(hide
      ? btn("Show the answer", "btn primary", () => { shown = true; draw(); play(t.say, $(".msg.you", body)); })
      : btn("Next", "btn primary", () => { step++; shown = false; draw(true); }));
    if (auto && t.ask) play(t.ask, $(".msg.they", body));
  };
  draw(true);
  return h("div", {},
    h("header", { class: "top" }, h("a", { class: "icon", href: "#s-" + id, "aria-label": "Stop practising" }, icon("close")), h("div", { class: "prog" }, bar), count),
    body, foot);
}

let sayNode, saySync;
function sayView() {
  const out = h("div", { class: "opts", "aria-live": "polite" }), mine = h("div", { class: "thread" });
  const ta = h("textarea", { id: "say", rows: "3", maxlength: "500", enterkeyhint: "send", placeholder: "Aunty, khana bahut achha tha, recipe dogi?" });
  const go = h("button", { class: "btn primary wide", text: "Get Telugu" });
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ta.form.requestSubmit(); } };
  saySync = () => { const l = find("mine").lines; mine.replaceChildren(...(l.length ? l.toReversed().map((x) => msg(x, (y) => lineSheet(y, "mine"))) : [h("p", { class: "empty", text: "Lines you save show up here." })])); };
  return h("div", { class: "page" },
    h("h1", { text: "Say it in Telugu" }),
    h("p", { class: "sub", text: "Type what you want to say in Hindi, Hinglish or English." }),
    h("form", { class: "card", onsubmit: (e) => { e.preventDefault(); if (!ta.value.trim()) return ta.focus(); ta.blur(); suggest(out, [go], request("translate", ta.value), { label: () => "Save", section: "mine" }); } },
      h("label", { for: "say", text: "What do you want to say?" }), ta, go),
    out,
    h("h2", { class: "section-h", text: "My lines" }), mine);
}

function seg(key, options, sample) {
  const g = h("div", { class: "seg", role: "group" });
  const sync = () => { for (const b of g.children) b.setAttribute("aria-pressed", String(b.dataset.v === S[key])); };
  g.append(...options.map(([v, text]) => { const b = btn(text, "", () => { S[key] = v; keep(); sync(); sample?.(b); }); b.dataset.v = v; return b; }));
  sync(); return g;
}
/** Saves every published clip on this phone, in all four voices. */
async function download(status) {
  const base = (await (await fetch("phrases.json")).json()).sections, urls = new Set();
  for (const l of [...base, ...db.sections].flatMap((s) => s.lines)) if (!l.own) for (const v of VOICES[l.who]) urls.add(clip(l, v));
  const store = await caches.open(AUDIO), todo = [...urls];
  let n = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let u; (u = todo.pop()); ) {
      if (!(await store.match(u))) { const r = await fetch(u); if (!r.ok) throw new Error(); await store.put(u, r); }
      status.textContent = `Saving ${++n} of ${urls.size}`;
    }
  }));
  navigator.storage?.persist?.().catch(() => {});
  S.saved = urls.size; keep();
}
let installer = null; // Android offers a one-tap install
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; if (location.hash === "#you") route(); });
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;

function youView() {
  const lines = db.sections.flatMap((s) => s.lines), hear = (who) => (b) => { const l = lines.find((x) => x.who === who); if (l) play(l, b); };
  const ta = h("textarea", { id: "about", rows: "4", maxlength: "1000", placeholder: "I'm from Pune, coming by train, about 5 hours. They live in Vijayawada. I work in design. Keep my replies short." });
  ta.value = db.about;
  const status = h("p", { class: "status", role: "status" });
  ta.oninput = () => (status.textContent = "");

  const kept = h("p", { class: "status", role: "status" }), ready = () => `Saved on this phone: ${S.saved} clips. Everything except Claude works with no internet.`;
  kept.textContent = S.saved ? ready() : "";
  const get = btn(S.saved ? "Download again" : "Download for offline", S.saved ? "btn" : "btn primary", async () => {
    get.disabled = true;
    try { await download(kept); kept.textContent = ready(); get.textContent = "Download again"; get.className = "btn"; }
    catch { kept.textContent = "The download stopped. Check your internet and tap again."; }
    get.disabled = false;
  });
  const iphone = /iPhone|iPad/.test(navigator.userAgent);

  const pass = h("input", { class: "field", id: "pass", autocomplete: "off", autocapitalize: "none", spellcheck: "false", value: S.pass });
  const linked = h("p", { class: "status", role: "status" });
  return h("div", { class: "page" },
    h("h1", { text: "You" }),
    h("div", { class: "card" },
      h("p", { class: "lab", text: "Use it with no internet" }),
      !installed() && h("p", { class: "hint", text: iphone ? "First tap Share, then Add to Home Screen. Open the app from there, and download inside it." : "Install it as an app, then download." }),
      !installed() && installer && btn("Install app", "btn primary", () => { installer.prompt(); installer = null; }),
      get, kept),
    h("form", { class: "card", onsubmit: (e) => { e.preventDefault(); db.about = ta.value.trim(); save(); status.textContent = "Saved. Claude will use this from now on."; } },
      h("label", { for: "about", text: "Your details" }), ta,
      h("button", { class: "btn primary", text: "Save details" }), status),
    h("div", { class: "card" },
      h("p", { class: "lab", text: "Their voice" }), seg("they", [["aunty", "Aunty"], ["uncle", "Uncle"]], hear("they")),
      h("p", { class: "lab", text: "Your voice" }), seg("you", [["you_m", "Male"], ["you_f", "Female"]], hear("you")),
      h("p", { class: "lab", text: "Speed" }), seg("speed", [["1", "Normal"], ["0.7", "Slow"]])),
    !LOCAL && h("form", { class: "card", onsubmit: async (e) => {
      e.preventDefault(); S.pass = pass.value.trim(); keep(); linked.textContent = "Checking.";
      try { await call("ping"); linked.textContent = "Claude is connected."; } catch (err) { linked.textContent = err.message; }
    } },
      h("label", { for: "pass", text: "Passcode for Claude" }),
      h("p", { class: "hint", text: "Changing lines and Hindi to Telugu use Claude, which needs internet and this passcode." }),
      pass, h("button", { class: "btn", text: "Save and check" }), linked));
}

/* ---- moving between screens ---- */
for (const a of tabs.children) a.append(icon(a.dataset.tab), { visit: "Visit", say: "Say it", you: "You" }[a.dataset.tab]);
function route() {
  const name = location.hash.slice(1) || "visit", [kind, id] = name.split(/-(.*)/);
  player.pause(); unlight(); if (sheet.open) sheet.close(); onData = null;
  let node, tab = name;
  if ((kind === "s" || kind === "p") && find(id)) { node = kind === "s" ? sectionView(id) : practiceView(id); tab = ""; }
  else if (name === "say") { node = sayNode ||= sayView(); onData = saySync; saySync(); }
  else if (name === "you") node = youView();
  else { node = visitView(); tab = "visit"; }
  view.replaceChildren(node); tabs.hidden = !tab;
  for (const a of tabs.children) a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  scrollTo(0, 0);
}
addEventListener("hashchange", route);
// A link ending in #k=<passcode> sets the passcode with one tap.
const k = /^#k=(.+)/.exec(location.hash);
if (k) { S.pass = decodeURIComponent(k[1]); keep(); history.replaceState(null, "", "#visit"); }
navigator.serviceWorker?.register("sw.js").catch(() => {});
try { db = load("telugu-db", null) || (await (await fetch("phrases.json")).json()); route(); }
catch { view.append(h("p", { class: "page empty", text: "Couldn't load the phrases. Check your internet and open it again." })); }
