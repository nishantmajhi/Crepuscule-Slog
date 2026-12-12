"use strict";

// The dependency tree under the three libraries pasted scripts call.
//
// docx, exceljs and pptxgenjs are the API a pasted script is written against,
// so they stay at the versions the footer names. Everything under them that
// `npm audit` or `npm install` complained about is replaced with `overrides`
// in package.json instead (see review.md, 2026-12-04). An override swaps a
// package out from under a library that was never tested with the new one,
// so the first half of this file drives each code path that reaches a
// replaced package and checks the output, and the second half checks the
// lockfile still says what the overrides were for.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const ExcelJS = require("exceljs");

const { compileXlsx } = require("../src/compile");
const { readZip } = require("./zip");

const ROOT = path.join(__dirname, "..");
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const page = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");

function installed() {
  const out = [];
  for (const [where, meta] of Object.entries(lock.packages)) {
    if (!where) continue;
    const name = where.slice(where.lastIndexOf("node_modules/") + "node_modules/".length);
    out.push({ where, name, version: meta.version });
  }
  return out;
}

function versionsOf(name) {
  return installed().filter((p) => p.name === name);
}

function cmp(a, b) {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

// ─── Code paths that reach an overridden package ────────────────────────────

// uuid: exceljs stamps a GUID on any conditional format that needs the x14
// extension (data bars, and icon sets beyond the basic ones).
test("uuid: a data bar written by a pasted script carries a GUID", async () => {
  const buf = await compileXlsx(`
const ExcelJS = require('exceljs');
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Scores');
[10, 40, 70, 100].forEach(n => ws.addRow([n]));
ws.addConditionalFormatting({
  ref: 'A1:A4',
  rules: [{ type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } }],
});
await wb.xlsx.writeFile('/home/claude/scores.xlsx');
`);
  const xml = readZip(buf)["xl/worksheets/sheet1.xml"].toString("utf8");
  const guid = "\\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\\}";
  const ref = xml.match(new RegExp(`<x14:id>(${guid})</x14:id>`));
  const rule = xml.match(new RegExp(`<x14:cfRule type="dataBar" id="(${guid})"`));
  assert.ok(ref, "the data bar's cfRule names no v4 GUID");
  assert.ok(rule, "the x14 extension's cfRule carries no v4 GUID");
  assert.strictEqual(ref[1], rule[1], "the rule and its extension name different GUIDs");
});

// fast-csv: workbook.csv.write formats, workbook.csv.read parses.
test("fast-csv: a sheet survives a CSV write and read", async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Data");
  ws.addRow(["Region", "Revenue", "Note"]);
  ws.addRow(["North", 42000, "has, a comma"]);
  ws.addRow(["South", 17, 'has "quotes"']);

  const chunks = [];
  const sink = new PassThrough();
  sink.on("data", (c) => chunks.push(c));
  await wb.csv.write(sink);
  const csv = Buffer.concat(chunks).toString("utf8");
  assert.match(csv, /"has, a comma"/);

  const back = new ExcelJS.Workbook();
  const source = new PassThrough();
  source.end(csv);
  const sheet = await back.csv.read(source);
  assert.deepStrictEqual(sheet.getRow(2).values.slice(1), ["North", 42000, "has, a comma"]);
  assert.deepStrictEqual(sheet.getRow(3).values.slice(1), ["South", 17, 'has "quotes"']);
});

// archiver (and the glob that archiver-utils loads): the streaming writer.
// unzipper: the streaming reader. Each reads the other's output.
test("archiver and unzipper: the streaming writer and reader round-trip", async () => {
  const chunks = [];
  const out = new PassThrough();
  out.on("data", (c) => chunks.push(c));
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useSharedStrings: true });
  const ws = writer.addWorksheet("Stream");
  for (let i = 1; i <= 200; i++) ws.addRow([`row ${i}`, i * 3]).commit();
  ws.commit();
  await writer.commit();
  const buf = Buffer.concat(chunks);
  assert.strictEqual(buf.subarray(0, 2).toString(), "PK", "the streaming writer produced no zip");

  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buf);
  assert.strictEqual(loaded.getWorksheet("Stream").rowCount, 200);

  const source = new PassThrough();
  source.end(buf);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(source, {
    sharedStrings: "cache",
    worksheets: "emit",
  });
  const rows = [];
  for await (const sheet of reader) {
    for await (const row of sheet) rows.push(row.values.slice(1));
  }
  assert.strictEqual(rows.length, 200);
  assert.deepStrictEqual(rows[0], ["row 1", 3]);
  assert.deepStrictEqual(rows[199], ["row 200", 600]);
});

// ─── What the lockfile installs ─────────────────────────────────────────────

// The three libraries a pasted script is written against: changing any of
// these is an API change for the person pasting, and the footer says which
// versions they are getting.
test("the three script libraries are the versions the page names", () => {
  const footer = page.match(/docx ([\d.]+) · exceljs ([\d.]+) · pptxgenjs ([\d.]+)/);
  assert.ok(footer, "the footer no longer names the library versions");
  const [, docx, exceljs, pptxgenjs] = footer;
  assert.strictEqual(lock.packages["node_modules/docx"].version, docx);
  assert.strictEqual(lock.packages["node_modules/exceljs"].version, exceljs);
  assert.strictEqual(lock.packages["node_modules/pptxgenjs"].version, pptxgenjs);
});

// What `npm audit` reported on 2026-12-04, and the first fixed versions.
test("no installed version is one npm audit flagged", () => {
  for (const p of versionsOf("uuid")) {
    assert.ok(cmp(p.version, "11.1.1") >= 0, `${p.where} ${p.version}: GHSA-w5hq-g745-h8pq`);
  }
  for (const p of versionsOf("image-size")) {
    assert.ok(
      cmp(p.version, "2.0.3") >= 0,
      `${p.where} ${p.version}: GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr`,
    );
  }
});

// What `npm install` printed a deprecation warning for on 2026-12-04.
test("nothing npm install warned was deprecated is installed", () => {
  for (const name of ["inflight", "fstream", "lodash.isequal"]) {
    assert.deepStrictEqual(versionsOf(name), [], `${name} is deprecated`);
  }
  for (const p of versionsOf("rimraf")) {
    assert.ok(cmp(p.version, "4.0.0") >= 0, `${p.where} ${p.version}: rimraf < 4 is deprecated`);
  }
  for (const p of versionsOf("glob")) {
    assert.ok(cmp(p.version, "13.0.0") >= 0, `${p.where} ${p.version}: glob < 13 is deprecated`);
  }
});

// Every override has to be something npm actually installed, or it is a
// line in package.json that does nothing.
test("every override is what the lockfile installed", () => {
  for (const [name, range] of Object.entries(pkg.overrides || {})) {
    const found = versionsOf(name);
    assert.ok(found.length > 0, `override for ${name} but nothing installs it`);
    const floor = range.replace(/^[\^~]/, "");
    for (const p of found) {
      assert.ok(cmp(p.version, floor) >= 0, `${p.where} ${p.version} is below the override ${range}`);
    }
  }
});

// The browser's JSZip (XML mode, from the CDN) and the server's (inside
// exceljs and pptxgenjs) are separate copies; keep them the same release.
test("the page's CDN JSZip is the release the server installs", () => {
  const cdn = page.match(/ajax\/libs\/jszip\/([\d.]+)\/jszip\.min\.js/);
  assert.ok(cdn, "index.html no longer loads JSZip from cdnjs");
  assert.strictEqual(cdn[1], lock.packages["node_modules/jszip"].version);
});

// minimatch 11.0.8, the first release without the advisories glob 14 pulls
// in, declares Node 20 or newer; the README has to say what engines says.
test("README states the Node floor package.json declares", () => {
  const floor = pkg.engines.node.match(/^>=(\d+)$/);
  assert.ok(floor, `engines.node is ${pkg.engines.node}`);
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  assert.match(readme, new RegExp(`^Node ${floor[1]} or newer\\.$`, "m"));
});

test("package.json is private and keeps its licence pointer", () => {
  assert.strictEqual(pkg.private, true);
  assert.strictEqual(pkg.license, "SEE LICENSE IN LICENSE");
  assert.strictEqual(lock.packages[""].license, "SEE LICENSE IN LICENSE");
});
