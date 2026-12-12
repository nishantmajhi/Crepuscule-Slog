"use strict";

// The page's head and root styles (2026-12-04 web pass). Crepuscule Slog is a
// local tool on 127.0.0.1, not a website: there is no public address, so the
// page gets what makes sense for a tab and a bookmark (language, title,
// description) and nothing that names a URL.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PUBLIC = path.join(__dirname, "..", "public");
const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
const css = fs.readFileSync(path.join(PUBLIC, "style.css"), "utf8");
const head = html.slice(0, html.indexOf("</head>"));

test("the page declares its language and has a title", () => {
  assert.match(html, /<html lang="en">/);
  assert.match(head, /<title>Crepuscule Slog<\/title>/);
});

test("the page has one meta description that says what it does", () => {
  const found = [...head.matchAll(/<meta\s+name="description"\s+content="([^"]+)"/g)];
  assert.strictEqual(found.length, 1, "expected exactly one meta description");
  const text = found[0][1];
  for (const word of ["docx", "exceljs", "pptxgenjs", ".docx", ".xlsx", ".pptx", "XML"]) {
    assert.ok(text.includes(word), `description does not mention ${word}`);
  }
  assert.ok(text.length <= 170, `description is ${text.length} characters`);
});

test("nothing in the head points at a public address", () => {
  assert.doesNotMatch(head, /rel="canonical"/);
  assert.doesNotMatch(head, /property="og:/);
  assert.doesNotMatch(head, /name="twitter:/);
  for (const file of ["robots.txt", "sitemap.xml"]) {
    assert.strictEqual(fs.existsSync(path.join(PUBLIC, file)), false, `public/${file}`);
  }
});

test("overscroll bounce is off on the root", () => {
  const rule = css.match(/html,\s*body\s*\{([^}]*)\}/);
  assert.ok(rule, "no `html, body` rule in style.css");
  assert.match(rule[1], /overscroll-behavior:\s*none;/);
});
