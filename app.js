import { count, statsAllowed, setStatsAllowed, onStatsChange } from "./count.js";
import { readCfg, compare, merge, CfgError, precheckText } from "./core.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MAX = 20 * 1024 * 1024;
let state = null, req = 0, url = null;

async function load(input, label) {
  const f = input.files[0]; if (!f) return null;
  if (f.size > MAX) throw new CfgError(`The ${label} is too large (limit 20 MB).`);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(await f.arrayBuffer())); }
  catch { throw new CfgError(`The ${label} is not valid UTF-8 text.`); }
  const decl = text.replace(/^\uFEFF/, "").match(/^<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/);
  if (decl && !/^utf-?8$/i.test(decl[1])) throw new CfgError(`The ${label} declares the encoding "${decl[1]}"; only UTF-8 is supported.`);
  precheckText(text, label);
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new CfgError(`The ${label} is not valid XML.`);
  return { doc, map: readCfg(doc, label), name: f.name };
}
function clearOut() { $("out").hidden = true; if (url) { URL.revokeObjectURL(url); url = null; } state = null; }

async function run() {
  const my = ++req; clearOut(); $("status").innerHTML = "";
  if (!$("old").files[0]) return;
  try {
    const old = await load($("old"), "old file");
    const neu = await load($("neu"), "fresh file");
    if (my !== req) return;
    const empty = new Map();
    const cmp = compare(old.map, neu ? neu.map : empty);
    state = { old, neu, cmp };
    $("sum").innerHTML = `<div><b>${old.map.size}</b>settings in old file</div>` + (neu ? `<div><b>${cmp.changed.length}</b>different from fresh</div><div><b>${cmp.onlyOld.length}</b>only in old file</div><div><b>${cmp.onlyNew.length}</b>new in fresh file</div>` : `<div><b>—</b>add the fresh file to compare and merge</div>`);
    $("groups").innerHTML = cmp.groups.length ? cmp.groups.map((g, i) => `<div class="grp"><label><input type="checkbox" data-g="${i}" ${neu ? "" : "disabled"}> ${esc(g.group || "(top level)")} <span class="ln">(${g.items.length})</span></label>` +
      `<div class="list">` + g.items.map((e) => `<div class="it"><b>${esc(e.name)}</b> = ${esc(e.value)}${e.newValue !== undefined ? ` <span class="ln">(fresh: ${esc(e.newValue)})</span>` : ""}${e.flag ? ` <span class="fl">⚠ ${e.flag}</span>` : ""}${e.conflict ? ` <span class="fl">⚠ type changed — not copied</span>` : ""}</div>`).join("") +
      `</div></div>`).join("") : `<div class="empty">No differences found.</div>`;
    $("dl").disabled = !neu; $("dlinfo").textContent = neu ? "" : "Add the fresh user.cfg to build a merged file.";
    $("out").hidden = false;
    $("status").innerHTML = `<div class="empty" role="status">Compared: ${esc(old.name)}${neu ? " with " + esc(neu.name) : ""}</div>`;
    count("fccfg", "run-ok");
  } catch (e) {
    if (my !== req) return;
    count("fccfg", e instanceof CfgError ? "run-rejected" : "run-error");
    $("status").innerHTML = `<div class="error" role="alert">${esc(e instanceof CfgError ? e.message : "Unexpected error: " + ((e && e.message) || e))} No file was created.</div>`;
  }
}
$("old").addEventListener("change", run);
$("neu").addEventListener("change", run);
$("all").addEventListener("click", () => document.querySelectorAll("[data-g]:not(:disabled)").forEach((c) => (c.checked = true)));
$("none").addEventListener("click", () => document.querySelectorAll("[data-g]").forEach((c) => (c.checked = false)));
$("dl").addEventListener("click", () => {
  if (!state || !state.neu) return;
  const chosen = [...document.querySelectorAll("[data-g]:checked")].map((c) => state.cmp.groups[+c.dataset.g].key);
  if (!chosen.length) { $("dlinfo").textContent = "Select at least one group."; return; }
  if (url) { URL.revokeObjectURL(url); url = null; }
  $("dlinfo").textContent = "";
  try {
  const copy = (d) => new DOMParser().parseFromString(new XMLSerializer().serializeToString(d), "application/xml");
  const r = merge(state.neu.doc, state.old.map, chosen, copy, state.neu.map);
  let xml = new XMLSerializer().serializeToString(r.doc);
  if (!xml.startsWith("<?xml")) xml = '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n' + xml;
  readCfg(new DOMParser().parseFromString(xml, "application/xml"), "merged file"); // self-check before offering the download
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
  const a = document.createElement("a"); a.href = url; a.download = "user-merged.cfg"; document.body.appendChild(a); a.click(); a.remove();
  $("dlinfo").textContent = `Merged file created: ${r.applied} setting(s) copied${r.skipped ? `, ${r.skipped} skipped (type changed)` : ""}.`;
  count("fccfg", "merge-ok");
  } catch (e) {
    if (url) { URL.revokeObjectURL(url); url = null; }
    $("dlinfo").textContent = "The merged file could not be created: " + ((e && e.message) || e) + " No new file was created.";
    count("fccfg", "merge-error");
  }
});
const statsBox = $("stats");
if (statsBox) {
  statsBox.checked = statsAllowed();
  onStatsChange((v) => { statsBox.checked = v; });
  statsBox.addEventListener("change", () => { setStatsAllowed(statsBox.checked); if (statsBox.checked) count("fccfg", "view"); });
}
count("fccfg", "view");
