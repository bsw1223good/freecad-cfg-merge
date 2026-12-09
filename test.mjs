// Run: node test.mjs (dev dependency @xmldom/xmldom)
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { existsSync as _e } from "node:fs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCfg, compare, merge, CfgError } from "./core.js";
let n = 0; const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error("FAIL:", name); throw e; } };
const parse = (s) => new DOMParser().parseFromString(s, "application/xml");
const copy = (doc) => parse(new XMLSerializer().serializeToString(doc));
const F = (f) => readFileSync("fixtures/" + f, "utf8");
const oldDoc = parse(F("old.cfg")), newDoc = parse(F("new.cfg"));
const oldMap = readCfg(oldDoc, "old file"), newMap = readCfg(newDoc, "new file");
t("reads all typed parameters", () => { assert.equal(oldMap.size, 9); assert.equal(newMap.size, 5); });
t("FCText value is text content, entities decoded", () => assert.equal([...oldMap.values()].find(e => e.name === "Std_Save").value, "Ctrl+Shift+S & more"));
const cmp = compare(oldMap, newMap);
t("changed values found", () => assert.deepEqual(cmp.changed.map(e => e.name).sort(), ["AntiAliasing", "BackgroundColor", "Decimals"]));
t("only-old found", () => assert.ok(cmp.onlyOld.some(e => e.name === "MacroPath") && cmp.onlyOld.some(e => e.name === "Sketcher_CreateLine")));
t("only-new found", () => assert.deepEqual(cmp.onlyNew.map(e => e.name).sort(), ["NewFeature"]));
t("flags web address and file path", () => { const all = cmp.groups.flatMap(g => g.items); assert.equal(all.find(e => e.name === "WebPage").flag, "web address"); assert.equal(all.find(e => e.name === "MacroPath").flag, "file path"); });
t("type conflict flagged", () => assert.equal(cmp.groups.flatMap(g => g.items).find(e => e.name === "AntiAliasing").conflict, true));
t("unchanged values not listed", () => assert.ok(!cmp.groups.flatMap(g => g.items).some(e => e.name === "UserSchema")));
t("merge applies only chosen groups, keeps all new defaults, skips type conflicts", () => {
  const keys = (labels) => cmp.groups.filter(g => labels.includes(g.group)).map(g => g.key);
  const r = merge(newDoc, oldMap, keys(["BaseApp/Preferences/Shortcut", "BaseApp/Preferences/View"]), copy, newMap);
  const m = readCfg(r.doc, "merged");
  const get = (name, type) => [...m.values()].find(e => e.name === name && (!type || e.type === type));
  assert.equal(get("Sketcher_CreateLine").value, "L");
  assert.equal(get("Std_Save").value, "Ctrl+Shift+S & more");
  assert.equal(get("BackgroundColor").value, "255");
  assert.equal(get("ShowFPS").value, "1");
  assert.equal(get("AntiAliasing", "FCUInt").value, "1"); assert.equal(get("AntiAliasing", "FCInt"), undefined);
  assert.equal(r.skipped, 1);
  assert.equal(get("Decimals").value, "2"); // Units group not chosen
  assert.equal(get("MacroPath"), undefined); assert.equal(get("WebPage"), undefined);
  assert.equal(get("NewFeature").value, "1");
});
t("inputs not modified by merge", () => { const before = new XMLSerializer().serializeToString(newDoc); merge(newDoc, oldMap, cmp.groups.filter(g => g.group === "BaseApp/Preferences/View").map(g => g.key), copy, newMap); assert.equal(new XMLSerializer().serializeToString(newDoc), before); });
t("merged output re-parses and round-trips", () => { const r = merge(newDoc, oldMap, cmp.groups.filter(g => g.group === "BaseApp/Preferences/Units").map(g => g.key), copy, newMap); const again = readCfg(parse(new XMLSerializer().serializeToString(r.doc)), "x"); assert.equal([...again.values()].find(e => e.name === "Decimals").value, "3"); });
t("rejects non-FreeCAD files", () => assert.throws(() => readCfg(parse("<html/>"), "old file"), CfgError));
const R = (inner) => `<?xml version="1.0" encoding="UTF-8"?><FCParameters><FCParamGroup Name="Root">${inner}</FCParamGroup></FCParameters>`;
const bad = (xml, re) => assert.throws(() => readCfg(parse(xml), "old file"), (e) => e instanceof CfgError && re.test(e.message));
t("rejects unknown parameter types", () => bad(R('<FCBlob Name="x" Value="y"/>'), /does not support/));
t("rejects duplicates and missing names/values", () => { bad(R('<FCInt Name="a" Value="1"/><FCInt Name="a" Value="2"/>'), /more than once/); bad(R('<FCInt Value="1"/>'), /without a name/); bad(R('<FCInt Name="a"/>'), /without a value/); });
// ---- R2 regression (GPT review R1 §11) ----
t("R2-01 wrong root / params directly under FCParameters / nested element in value", () => { bad('<FCParameters><FCInt Name="a" Value="1"/></FCParameters>', /top-level group named "Root"/); bad('<FCParameters><FCParamGroup Name="Root"/><FCParamGroup Name="Root"/></FCParameters>', /top-level group/); bad(R('<FCText Name="a">x<b>y</b></FCText>'), /unexpected elements/); });
t("R2-02 group name containing slash", () => bad(R('<FCParamGroup Name="A/B"><FCInt Name="x" Value="1"/></FCParamGroup>'), /containing "\/"/));
t("R2-03 same name different type in one group", () => bad(R('<FCInt Name="a" Value="1"/><FCUInt Name="a" Value="1"/>'), /different types/));
t("R2-04 duplicate sibling groups", () => bad(R('<FCParamGroup Name="G"/><FCParamGroup Name="G"/>'), /two groups named "G"/));
t("R2-05 invalid numbers and bools", () => { bad(R('<FCInt Name="a" Value=""/>'), /invalid FCInt/); bad(R('<FCInt Name="a" Value="1.5"/>'), /invalid FCInt/); bad(R('<FCUInt Name="a" Value="-1"/>'), /invalid FCUInt/); bad(R('<FCUInt Name="a" Value="4294967296"/>'), /invalid FCUInt/); bad(R('<FCBool Name="a" Value="true"/>'), /invalid FCBool/); bad(R('<FCFloat Name="a" Value="1,5"/>'), /invalid FCFloat/); assert.equal([...readCfg(parse(R('<FCFloat Name="a" Value="1.5e-3"/><FCUInt Name="b" Value="4294967295"/>'))).values()].length, 2); });
t("R2-10 DOCTYPE and processing instructions rejected", () => { bad('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "y">]><FCParameters><FCParamGroup Name="Root"/></FCParameters>', /DOCTYPE/); bad('<?xml version="1.0"?><?pi data?><FCParameters><FCParamGroup Name="Root"/></FCParameters>', /processing instruction/); bad(R('<?pi x?>'), /processing instruction/); });
t("R2-11 depth and parameter limits", () => { let x = ""; for (let i = 0; i < 40; i++) x += `<FCParamGroup Name="g${i}">`; for (let i = 0; i < 40; i++) x += "</FCParamGroup>"; bad(R(x), /nested too deeply/); let many = ""; for (let i = 0; i < 30; i++) many += `<FCInt Name="p${i}" Value="1"/>`; assert.throws(() => readCfg(parse(R(many)), "old file", { maxDepth: 32, maxParams: 10 }), /more than 10 parameters/); });
t("R2-15 unselected groups keep fresh values; originals untouched", () => { const before = new XMLSerializer().serializeToString(oldDoc); const r = merge(newDoc, oldMap, [], copy, newMap); const m = readCfg(r.doc); assert.equal([...m.values()].find(e => e.name === "Decimals").value, "2"); assert.equal(r.applied, 0); assert.equal(new XMLSerializer().serializeToString(oldDoc), before); });
t("R2-03b type change between files reported as conflict and skipped", () => { const g = cmp.groups.flatMap(g => g.items).filter(e => e.name === "AntiAliasing"); assert.equal(g.length, 1); assert.equal(g[0].conflict, true); });
import { existsSync } from "node:fs";
t("real FreeCAD preference packs parse (local-only fixtures, not published)", () => { if (!existsSync("fixtures/local/dark_pack.cfg")) return; assert.ok(readCfg(parse(readFileSync("fixtures/local/dark_pack.cfg", "utf8"))).size > 100); assert.ok(readCfg(parse(readFileSync("fixtures/local/shortcuts_template.cfg", "utf8"))).size > 900); });

// ---- R3 regression (GPT review R2) ----
import { precheckText } from "./core.js";
t("R3-01 FCInt / FCFloat ranges", () => { bad(R('<FCInt Name="a" Value="2147483648"/>'), /invalid FCInt/); bad(R('<FCInt Name="a" Value="-2147483649"/>'), /invalid FCInt/); assert.equal(readCfg(parse(R('<FCInt Name="a" Value="-2147483648"/><FCInt Name="b" Value="2147483647"/>'))).size, 2); bad(R('<FCFloat Name="a" Value="1e999"/>'), /invalid FCFloat/); bad(R('<FCFloat Name="a" Value="inf"/>'), /invalid FCFloat/); bad(R('<FCUInt Name="a" Value="99999999999999999999"/>'), /invalid FCUInt/); });
t("R3-02 DOCTYPE rejected before parsing; PIs anywhere rejected", () => {
  assert.throws(() => precheckText('<?xml version="1.0"?><!DOCTYPE x SYSTEM "file:///etc/passwd"><FCParameters/>', "old file"), /DOCTYPE/);
  assert.throws(() => precheckText('<?xml version="1.0"?><FCParameters><?pi x?><FCParamGroup Name="Root"/></FCParameters>', "old file"), /processing instruction/);
  assert.throws(() => precheckText(R('<FCText Name="a">x<?pi y?>z</FCText>'), "old file"), /processing instruction/);
  precheckText("\uFEFF<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\" ?>\n<FCParameters><FCParamGroup Name=\"Root\"/></FCParameters>", "old file"); precheckText(R(""), "old file");
  bad('<FCParameters><?pi x?><FCParamGroup Name="Root"/></FCParameters>', /processing instruction/);
  bad(R('<FCText Name="a">x<?pi y?>z</FCText>'), /processing instruction/);
});
console.log(`ALL OK (${n} tests)`);
