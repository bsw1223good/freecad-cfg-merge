// fccfg core — compare an old FreeCAD user.cfg with a fresh one and build a separate merged copy from chosen groups.
// Strict: only the supported structure is accepted; anything else is rejected rather than guessed.
// Pure functions over parsed DOM documents. Never modifies the input documents.
export const VERSION = "0.2.0";
export const TYPES = new Set(["FCInt", "FCUInt", "FCFloat", "FCBool", "FCText"]);
export const LIMITS = { maxDepth: 32, maxParams: 200000 };

export class CfgError extends Error {}
const SEP = "\u0000";
const elems = (el) => Array.from(el.childNodes || []).filter((n) => n.nodeType === 1);

const VALID = {
  FCInt: (v) => /^-?\d+$/.test(v) && BigInt(v) >= -2147483648n && BigInt(v) <= 2147483647n,
  FCUInt: (v) => /^\d+$/.test(v) && BigInt(v) <= 4294967295n,
  FCFloat: (v) => /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v) && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 1.7976931348623157e308,
  FCBool: (v) => v === "0" || v === "1",
  FCText: () => true,
};

// Text-level checks BEFORE parsing: no DOCTYPE anywhere, no processing instructions other than the XML declaration.
export function precheckText(text, label = "file") {
  if (/<!DOCTYPE/i.test(text)) throw new CfgError(`The ${label} contains a DOCTYPE declaration, which is not supported.`);
  const body = text.replace(/^\uFEFF?\s*<\?xml\s[^?]*\?>/, "");
  if (/<\?/.test(body)) throw new CfgError(`The ${label} contains an XML processing instruction, which is not supported.`);
}

// Validate the document structure before reading values.
function checkDocument(doc, label) {
  for (const n of Array.from(doc.childNodes || [])) {
    if (n.nodeType === 10) throw new CfgError(`The ${label} contains a DOCTYPE declaration, which is not supported.`);
    if (n.nodeType === 7 && n.nodeName !== "xml") throw new CfgError(`The ${label} contains an XML processing instruction, which is not supported.`);
  }
  const all = [doc]; while (all.length) { const n = all.pop(); for (const c of Array.from(n.childNodes || [])) { if (c.nodeType === 7 && !(n === doc && c.nodeName === "xml")) throw new CfgError(`The ${label} contains an XML processing instruction, which is not supported.`); if (c.nodeType === 10) throw new CfgError(`The ${label} contains a DOCTYPE declaration, which is not supported.`); all.push(c); } }
  const root = doc.documentElement;
  if (!root || root.nodeName !== "FCParameters") throw new CfgError(`The ${label} is not a FreeCAD parameter file (missing <FCParameters>).`);
  if (elems(doc).length !== 1) throw new CfgError(`The ${label} has more than one root element.`);
  const top = elems(root);
  if (top.length !== 1 || top[0].nodeName !== "FCParamGroup" || top[0].getAttribute("Name") !== "Root") throw new CfgError(`The ${label} must contain exactly one top-level group named "Root".`);
}

// Read a parsed user.cfg into a Map keyed by an unambiguous id -> { path, type, name, value }.
export function readCfg(doc, label = "file", limits = LIMITS) {
  checkDocument(doc, label);
  const entries = new Map();
  const stack = [{ el: elems(doc.documentElement)[0], path: ["Root"], depth: 1 }];
  while (stack.length) {
    const { el, path, depth } = stack.pop();
    if (depth > limits.maxDepth) throw new CfgError(`The ${label} is nested too deeply (more than ${limits.maxDepth} levels).`);
    const seenGroups = new Set(), seenParams = new Map();
    for (const n of Array.from(el.childNodes || [])) {
      if (n.nodeType === 7 || n.nodeType === 10) throw new CfgError(`The ${label} contains an XML processing instruction or DOCTYPE inside a group, which is not supported.`);
      if (n.nodeType !== 1) continue;
      if (!n.hasAttribute("Name") || n.getAttribute("Name") === "") throw new CfgError(`The ${label} has a ${n.nodeName} without a name in "${path.join("/")}".`);
      const name = n.getAttribute("Name");
      if (n.nodeName === "FCParamGroup") {
        if (name.includes("/")) throw new CfgError(`The ${label} has a group name containing "/" ("${name}"), which this tool does not support.`);
        if (seenGroups.has(name)) throw new CfgError(`The ${label} has two groups named "${name}" in "${path.join("/")}".`);
        seenGroups.add(name);
        stack.push({ el: n, path: path.concat(name), depth: depth + 1 });
        continue;
      }
      if (!TYPES.has(n.nodeName)) throw new CfgError(`The ${label} contains a parameter type this tool does not support (${n.nodeName} in "${path.join("/")}"). No file was created.`);
      if (elems(n).length) throw new CfgError(`The ${label} has unexpected elements inside parameter "${path.join("/")}/${name}".`);
      if (seenParams.has(name)) throw new CfgError(`The ${label} defines "${path.join("/")}/${name}" more than once${seenParams.get(name) !== n.nodeName ? " with different types" : ""}.`);
      seenParams.set(name, n.nodeName);
      let value;
      if (n.nodeName === "FCText") value = n.textContent ?? "";
      else {
        if (!n.hasAttribute("Value")) throw new CfgError(`The ${label} has a ${n.nodeName} parameter "${path.join("/")}/${name}" without a value.`);
        value = n.getAttribute("Value");
        if (!VALID[n.nodeName](value)) throw new CfgError(`The ${label} has an invalid ${n.nodeName} value "${value.slice(0, 40)}" for "${path.join("/")}/${name}".`);
      }
      entries.set(JSON.stringify(path) + SEP + name, { path, type: n.nodeName, name, value });
      if (entries.size > limits.maxParams) throw new CfgError(`The ${label} has more than ${limits.maxParams} parameters.`);
    }
  }
  return entries;
}

const URL_RE = /^(https?|ftp):\/\//i;
const PATH_RE = /^([A-Za-z]:[\\/]|\/|~[\\/]|\\\\)/;
const groupPath = (path) => { const p = path[0] === "Root" ? path.slice(1) : path; return p.slice(0, Math.min(p.length, 4)); };
export const groupOf = (path) => groupPath(path).join("/");
const groupKey = (path) => JSON.stringify(groupPath(path));

// Compare: values that differ, entries only in the old file, entries only in the new file. Keys include the name, not
// the type, so a type change is reported as a conflict instead of two separate parameters.
export function compare(oldMap, newMap) {
  const changed = [], onlyOld = [], onlyNew = [];
  for (const [k, e] of oldMap) {
    const n = newMap.get(k);
    if (!n) onlyOld.push(e);
    else if (n.type !== e.type) changed.push({ ...e, newValue: n.value, conflict: true });
    else if (n.value !== e.value) changed.push({ ...e, newValue: n.value });
  }
  for (const [k, e] of newMap) if (!oldMap.has(k)) onlyNew.push(e);
  const flag = (e) => URL_RE.test(e.value.trim()) ? "web address" : PATH_RE.test(e.value.trim()) ? "file path" : null;
  const groups = new Map();
  for (const e of [...changed, ...onlyOld]) {
    const key = groupKey(e.path);
    if (!groups.has(key)) groups.set(key, { key, group: groupOf(e.path), items: [] });
    groups.get(key).items.push({ ...e, kind: e.newValue === undefined ? "only-old" : "changed", flag: flag(e), conflict: !!e.conflict });
  }
  return { changed, onlyOld, onlyNew, groups: [...groups.values()].sort((a, b) => a.group.localeCompare(b.group)) };
}

// Build a merged document: a copy of the NEW document with old values applied for the chosen group keys.
export function merge(newDoc, oldMap, chosenKeys, makeDoc, newMap) {
  const out = makeDoc(newDoc);
  const rootGroup = elems(out.documentElement)[0];
  const index = new Map(); // JSON(path) -> group element ; JSON(path)+SEP+name -> param element
  const stack = [[rootGroup, ["Root"]]];
  while (stack.length) {
    const [el, path] = stack.pop();
    index.set(JSON.stringify(path), el);
    for (const c of elems(el)) { const nm = c.getAttribute("Name"); if (c.nodeName === "FCParamGroup") stack.push([c, path.concat(nm)]); else index.set(JSON.stringify(path) + SEP + nm, c); }
  }
  const groupEl = (path) => {
    for (let i = 1; i <= path.length; i++) {
      const k = JSON.stringify(path.slice(0, i));
      if (!index.has(k)) { const g = out.createElement("FCParamGroup"); g.setAttribute("Name", path[i - 1]); index.get(JSON.stringify(path.slice(0, i - 1))).appendChild(g); index.set(k, g); }
    }
    return index.get(JSON.stringify(path));
  };
  const chosen = new Set(chosenKeys);
  let applied = 0, skipped = 0;
  for (const [k, e] of oldMap) {
    if (!chosen.has(groupKey(e.path))) continue;
    const n = newMap && newMap.get(k);
    if (n && n.type !== e.type) { skipped++; continue; }
    const pk = JSON.stringify(e.path) + SEP + e.name;
    let p = index.get(pk);
    if (!p) { p = out.createElement(e.type); p.setAttribute("Name", e.name); groupEl(e.path).appendChild(p); index.set(pk, p); }
    if (e.type === "FCText") { while (p.firstChild) p.removeChild(p.firstChild); p.appendChild(out.createTextNode(e.value)); }
    else p.setAttribute("Value", e.value);
    applied++;
  }
  return { doc: out, applied, skipped };
}
