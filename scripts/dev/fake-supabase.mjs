#!/usr/bin/env node
/**
 * Local, in-memory fake of Supabase (GoTrue + PostgREST) for clicking the real
 * app through in a browser with no database. LOCAL DEV ONLY. Never point a real
 * deployment or a production key at this, and never put real data in it.
 *
 *   node scripts/dev/fake-supabase.mjs [--port 54321] [--state file.json]
 *
 * No npm dependencies (node 20+). Tables, primary keys, unique constraints,
 * column defaults and foreign keys are read from supabase/migrations/*.sql, so
 * embeds like `agents(name)` or `groups!inner(name)` resolve generically.
 * See scripts/dev/README.md for what is and is not supported.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ───────────────────────────── JWT / keys ─────────────────────────────────
export const JWT_SECRET = "fake-supabase-dev-secret-local-only-0123456789abcdef";
const b64u = (v) => Buffer.from(v).toString("base64url");

export function signJwt(payload) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64u(JSON.stringify(payload));
  const s = crypto.createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${s}`;
}

/** Returns the payload, `{expired:true}` for a bad-time token, or null when invalid. */
export function verifyJwt(tok) {
  const parts = String(tok || "").split(".");
  if (parts.length !== 3) return null;
  const want = crypto.createHmac("sha256", JWT_SECRET).update(`${parts[0]}.${parts[1]}`).digest();
  let got;
  try { got = Buffer.from(parts[2], "base64url"); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return null; }
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return { expired: true };
  return payload;
}

const FIXED_IAT = 1700000000;
const FAR_EXP = 4102444800; // year 2100
export const ANON_KEY = signJwt({ iss: "fake-supabase", role: "anon", iat: FIXED_IAT, exp: FAR_EXP });
export const SERVICE_KEY = signJwt({ iss: "fake-supabase", role: "service_role", iat: FIXED_IAT, exp: FAR_EXP });

// ───────────────────────────── helpers ────────────────────────────────────
class ApiError extends Error {
  constructor(status, body) { super(body.message || body.msg || "error"); this.status = status; this.body = body; }
}
const pgErr = (status, code, message, details = null, hint = null) =>
  new ApiError(status, { code, message, details, hint });
const authErr = (status, error_code, msg) => new ApiError(status, { code: status, error_code, msg });

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const nowIso = () => new Date().toISOString();

function stripComments(sql) {
  let out = "", q = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") q = !q;
    if (!q && c === "-" && sql[i + 1] === "-") { while (i < sql.length && sql[i] !== "\n") i++; out += "\n"; continue; }
    out += c;
  }
  return out;
}
function matchParen(s, open) { // index of the ")" closing s[open]
  let depth = 0, q = false;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "'") q = !q;
    if (q) continue;
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return s.length;
}
function splitTop(s, sep = ",") {
  const out = []; let depth = 0, q = false, dq = false, cur = "";
  for (const c of s) {
    if (c === "'" && !dq) q = !q;
    else if (c === '"' && !q) dq = !dq;
    if (!q && !dq) { if (c === "(" || c === "{") depth++; else if (c === ")" || c === "}") depth--; }
    if (c === sep && depth === 0 && !q && !dq) { out.push(cur); cur = ""; } else cur += c;
  }
  if (cur.trim() !== "" || out.length) out.push(cur);
  return out;
}

// ───────────────────────────── schema from migrations ─────────────────────
function emptyTable() { return { cols: new Map(), pk: null, uniques: [] }; }

function parseDefault(expr, type) {
  if (expr == null) return undefined;
  const d = expr.trim();
  if (/^(now\(\)|current_timestamp|timezone\()/i.test(d)) return () => nowIso();
  if (/^(gen_random_uuid\(\)|uuid_generate_v4\(\))/i.test(d)) return () => crypto.randomUUID();
  if (/^null\b/i.test(d)) return () => null;
  if (/^(true|false)\b/i.test(d)) return () => /^true/i.test(d);
  if (/^-?\d+(\.\d+)?$/.test(d)) return () => Number(d);
  if (/^array\[\s*\]/i.test(d)) return () => [];
  const m = d.match(/^'((?:[^']|'')*)'(?:::[\w\[\] ]+)?$/s);
  if (m) {
    const s = m[1].replace(/''/g, "'");
    if (/\[\]/.test(type)) return () => (s === "{}" ? [] : s.replace(/^\{|\}$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")));
    if (/json/i.test(type)) return () => { try { return JSON.parse(s); } catch { return s; } };
    return () => s;
  }
  return undefined;
}

function addColumn(schema, table, def) {
  def = def.trim();
  const m = def.match(/^"?(\w+)"?\s+(.*)$/s);
  if (!m || /^(primary|unique|constraint|check|foreign|exclude)$/i.test(m[1])) return;
  const [, name, rest] = m;
  const t = schema.tables[table] || (schema.tables[table] = emptyTable());
  const type = rest.split(/\s+(?:not\s+null|null|default|primary\s+key|references|unique|check|generated|constraint)\b/i)[0].trim();
  const dm = rest.match(/\bdefault\s+(.+?)(?=\s+(?:not\s+null|null|primary|references|unique|check|constraint)\b|$)/is);
  const col = { name, type, notNull: /\bnot\s+null\b/i.test(rest), default: parseDefault(dm?.[1], type) };
  if (/\bprimary\s+key\b/i.test(rest)) { t.pk = [name]; col.notNull = true; }
  if (/\bunique\b/i.test(rest.replace(/\bunique\s+index/i, ""))) t.uniques.push({ cols: [name], name: `${table}_${name}_key` });
  t.cols.set(name, col);
  const rm = rest.match(/\breferences\s+([\w.]+)\s*\(\s*(\w+)\s*\)/i);
  if (rm) {
    const od = rest.match(/\bon\s+delete\s+(cascade|set\s+null|restrict|no\s+action)/i);
    schema.fks.push({ table, col: name, refTable: rm[1].replace(/^public\./, ""), refCol: rm[2], onDelete: (od?.[1] || "no action").toLowerCase().replace(/\s+/g, " ") });
  }
}

function parseWhere(w) { // tiny subset: `a is null and b is not null and c = 'x' or c like 'p:%'`
  const ors = [];
  for (const group of w.trim().split(/\s+or\s+/i)) {
    const tests = [];
    for (const p of group.split(/\s+and\s+/i)) {
      let m;
      if ((m = p.match(/^\(?\s*(\w+)\s+is\s+null\s*\)?$/i))) tests.push((r) => r[m[1]] == null);
      else if ((m = p.match(/^\(?\s*(\w+)\s+is\s+not\s+null\s*\)?$/i))) tests.push((r) => r[m[1]] != null);
      else if ((m = p.match(/^\(?\s*(\w+)\s*=\s*'([^']*)'\s*\)?$/i))) tests.push((r) => r[m[1]] === m[2]);
      else if ((m = p.match(/^\(?\s*(\w+)\s+like\s+'([^']*)'\s*\)?$/i))) { const re = new RegExp(`^${m[2].replace(/[.+?^${}()|[\]\\*]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`, "s"); tests.push((r) => r[m[1]] != null && re.test(String(r[m[1]]))); }
      else return null;
    }
    ors.push((r) => tests.every((t) => t(r)));
  }
  return (r) => ors.some((t) => t(r));
}

export function loadSchema(dir) {
  const schema = { tables: {}, fks: [] };
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort(); } catch { /* no migrations: schemaless */ }
  for (const f of files) {
    const sql = stripComments(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)\s*\(/gi)) {
      const table = m[1].replace(/^public\./, "");
      const open = m.index + m[0].length - 1;
      const body = sql.slice(open + 1, matchParen(sql, open));
      schema.tables[table] = emptyTable();
      for (const part of splitTop(body)) {
        const p = part.trim();
        let pm;
        if ((pm = p.match(/^(?:constraint\s+\w+\s+)?primary\s+key\s*\(([^)]*)\)/i))) {
          const cols = pm[1].split(",").map((x) => x.trim());
          schema.tables[table].pk = cols;
          for (const c of cols) { const cc = schema.tables[table].cols.get(c); if (cc) cc.notNull = true; }
        } else if ((pm = p.match(/^(?:constraint\s+(\w+)\s+)?unique\s*\(([^)]*)\)/i))) {
          const cols = pm[2].split(",").map((x) => x.trim());
          schema.tables[table].uniques.push({ cols, name: pm[1] || `${table}_${cols.join("_")}_key` });
        } else addColumn(schema, table, p);
      }
    }
    for (const m of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w.]+)\s+([^;]*?);/gis)) {
      const table = m[1].replace(/^public\./, "");
      if (!schema.tables[table]) continue;
      for (const clause of splitTop(m[2])) {
        const c = clause.trim();
        let cm;
        if ((cm = c.match(/^add\s+column\s+(?:if\s+not\s+exists\s+)?(.*)$/is))) addColumn(schema, table, cm[1]);
        else if ((cm = c.match(/^alter\s+column\s+"?(\w+)"?\s+drop\s+not\s+null/i))) { const col = schema.tables[table].cols.get(cm[1]); if (col) col.notNull = false; }
      }
    }
    for (const m of sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)\s+on\s+([\w.]+)\s*(?:using\s+\w+\s*)?\(/gi)) {
      const table = m[2].replace(/^public\./, "");
      const open = m.index + m[0].length - 1;
      const close = matchParen(sql, open);
      const cols = sql.slice(open + 1, close).split(",").map((x) => x.trim().replace(/\s+(asc|desc)$/i, ""));
      if (!schema.tables[table] || !cols.every((c) => /^\w+$/.test(c))) continue;
      const tail = sql.slice(close + 1, sql.indexOf(";", close)).trim();
      let where = null;
      if (tail) { const wm = tail.match(/^where\s+(.*)$/is); where = wm ? parseWhere(wm[1]) : null; if (!where) continue; }
      schema.tables[table].uniques.push({ cols, name: m[1], where });
    }
  }
  return schema;
}

// ───────────────────────────── query parsing ──────────────────────────────
function parseSelect(str) {
  const items = [];
  for (const raw of splitTop(String(str ?? "*").replace(/\s+/g, " "))) {
    const item = raw.trim();
    if (!item) continue;
    if (item === "*") { items.push({ star: true }); continue; }
    const paren = item.indexOf("(");
    if (paren >= 0) {
      const head = item.slice(0, paren);
      const inner = item.slice(paren + 1, item.lastIndexOf(")"));
      const ci = head.search(/(?<!:):(?!:)/);
      const alias = ci >= 0 ? head.slice(0, ci) : null;
      const [target, ...hints] = (ci >= 0 ? head.slice(ci + 1) : head).split("!");
      items.push({ embed: true, alias, target, hints, inner: parseSelect(inner) });
    } else {
      const ci = item.search(/(?<!:):(?!:)/);
      const alias = ci >= 0 ? item.slice(0, ci) : null;
      const col = (ci >= 0 ? item.slice(ci + 1) : item).replace(/::.*$/, "");
      items.push({ col, alias });
    }
  }
  return items;
}

function parseArg(op, arg) {
  if (op === "in") { const inner = arg.replace(/^\(|\)$/g, ""); return splitTop(inner).map((x) => x.trim().replace(/^"(.*)"$/s, "$1")); }
  if (op === "cs" || op === "cd" || op === "ov") return arg.replace(/^[{[(]|[}\])]$/g, "").split(",").map((x) => x.trim().replace(/^"(.*)"$/s, "$1")).filter((x) => x !== "");
  return arg;
}

function parseLeaf(col, rest) {
  let neg = false;
  if (rest.startsWith("not.")) { neg = true; rest = rest.slice(4); }
  const i = rest.indexOf(".");
  const op = i < 0 ? rest : rest.slice(0, i);
  const arg = i < 0 ? "" : rest.slice(i + 1);
  return { type: "leaf", col, neg, op, arg: parseArg(op, arg) };
}

function parseGroup(str, kind, neg = false) {
  const inner = str.replace(/^\(|\)$/g, "");
  const items = [];
  for (const part of splitTop(inner)) {
    const p = part.trim();
    let m;
    if ((m = p.match(/^(not\.)?(and|or)(\(.*\))$/s))) items.push(parseGroup(m[3], m[2], !!m[1]));
    else { const di = p.indexOf("."); items.push(parseLeaf(p.slice(0, di), p.slice(di + 1))); }
  }
  return { type: kind, neg, items };
}

function parseQuery(sp) {
  const q = { select: sp.get("select"), conds: [], emb: [], order: null, limit: null, offset: 0, onConflict: null };
  for (const [key, value] of sp.entries()) {
    if (key === "select") continue;
    if (key === "on_conflict") { q.onConflict = value.split(",").map((x) => x.trim()); continue; }
    if (key === "columns" || key === "count") continue;
    if (key === "limit") { q.limit = Number(value); continue; }
    if (key === "offset") { q.offset = Number(value); continue; }
    if (key === "order") { q.order = value; continue; }
    const segs = key.split(".");
    if (segs.length > 1 && !key.includes("->")) { // filter/order/limit on an embedded resource
      q.emb.push({ path: segs.slice(0, -1), last: segs[segs.length - 1], value });
      continue;
    }
    if (key === "or" || key === "and") { q.conds.push(parseGroup(value, key)); continue; }
    if (key === "not.or" || key === "not.and") { q.conds.push(parseGroup(value, key.slice(4), true)); continue; }
    q.conds.push(parseLeaf(key, value));
  }
  return q;
}

// ───────────────────────────── value comparison ───────────────────────────
const isoLike = (s) => typeof s === "string" && /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d)?/.test(s);
function getVal(row, col) {
  if (!col.includes("->")) return row[col];
  const [base, ...path] = col.split(/->>?/);
  let v = row[base];
  for (const k of path) { if (v == null) return null; v = typeof v === "object" ? v[k] : undefined; }
  return v === undefined ? null : v;
}
function looseEq(v, s) {
  if (v == null) return false;
  if (typeof v === "number") return Number(s) === v;
  if (typeof v === "boolean") return String(v) === String(s);
  if (typeof v === "object") return JSON.stringify(v) === s;
  if (isoLike(v) && isoLike(s) && v !== s) return Date.parse(v) === Date.parse(s);
  return v === s;
}
function compare(v, s) {
  if (typeof v === "number") return v - Number(s);
  if (isoLike(v) && isoLike(s)) return Date.parse(v) - Date.parse(s);
  return v < s ? -1 : v > s ? 1 : 0;
}
function likeRe(p, ci) {
  const esc = String(p).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "%").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${esc}$`, ci ? "is" : "s");
}
function testLeaf(row, c) {
  const v = getVal(row, c.col);
  let r;
  switch (c.op) {
    case "eq": r = looseEq(v, c.arg); break;
    case "neq": r = v != null && !looseEq(v, c.arg); break;
    case "gt": r = v != null && compare(v, c.arg) > 0; break;
    case "gte": r = v != null && compare(v, c.arg) >= 0; break;
    case "lt": r = v != null && compare(v, c.arg) < 0; break;
    case "lte": r = v != null && compare(v, c.arg) <= 0; break;
    case "is": r = c.arg === "null" ? v == null : c.arg === "true" ? v === true : c.arg === "false" ? v === false : false; break;
    case "in": r = c.arg.some((a) => looseEq(v, a)); break;
    case "like": r = v != null && likeRe(c.arg, false).test(String(v)); break;
    case "ilike": r = v != null && likeRe(c.arg, true).test(String(v)); break;
    case "cs": r = Array.isArray(v) && c.arg.every((a) => v.map(String).includes(a)); break;
    case "cd": r = Array.isArray(v) && v.every((x) => c.arg.includes(String(x))); break;
    case "ov": r = Array.isArray(v) && v.some((x) => c.arg.includes(String(x))); break;
    default: throw pgErr(400, "PGRST100", `Operator "${c.op}" is not supported by the fake`);
  }
  return c.neg ? !r : r;
}
function testCond(row, c) {
  if (c.type === "leaf") return testLeaf(row, c);
  const r = c.type === "or" ? c.items.some((i) => testCond(row, i)) : c.items.every((i) => testCond(row, i));
  return c.neg ? !r : r;
}
function orderRows(rows, spec) {
  if (!spec) return rows;
  const keys = spec.split(",").map((s) => {
    const parts = s.trim().split(".");
    const col = parts[0];
    const desc = parts.includes("desc");
    const nulls = parts.includes("nullsfirst") ? "first" : parts.includes("nullslast") ? "last" : desc ? "first" : "last";
    return { col, desc, nulls };
  });
  return rows.map((r, i) => [r, i]).sort(([a, ai], [b, bi]) => {
    for (const k of keys) {
      const av = getVal(a, k.col), bv = getVal(b, k.col);
      if (av == null && bv == null) continue;
      if (av == null) return k.nulls === "first" ? -1 : 1;
      if (bv == null) return k.nulls === "first" ? 1 : -1;
      const c = typeof av === "number" && typeof bv === "number" ? av - bv : isoLike(av) && isoLike(bv) ? Date.parse(av) - Date.parse(bv) : av < bv ? -1 : av > bv ? 1 : 0;
      if (c) return k.desc ? -c : c;
    }
    return ai - bi;
  }).map(([r]) => r);
}

// ───────────────────────────── server ─────────────────────────────────────
const OPERATOR_ONLY = ["lead_matches", "lead_distributions", "lead_assignments", "account_switches", "collector_runs", "pool_access_log", "rate_limits"];
const NO_USER_WRITE = ["user_credits", "credit_transactions", "subscriptions", "service_areas"];

export function createFake(opts = {}) {
  const schema = loadSchema(opts.migrations || path.resolve(HERE, "../../supabase/migrations"));
  const operatorOnly = new Set([...OPERATOR_ONLY, ...(opts.operatorOnly || [])]);
  const lenient = !!opts.lenient;
  const statePath = opts.state || null;
  let state = { tables: {}, users: [], sessions: {}, refresh: {}, links: {} };
  if (statePath && fs.existsSync(statePath)) {
    try { state = { ...state, ...JSON.parse(fs.readFileSync(statePath, "utf8")) }; } catch (e) { console.error("could not read state file, starting empty:", e.message); }
  }
  const persist = () => { if (statePath) fs.writeFileSync(statePath, JSON.stringify(state)); };
  const rowsOf = (t) => state.tables[t] || (state.tables[t] = []);
  const tinfo = (t) => schema.tables[t];
  const hasCol = (t, c) => !tinfo(t) || tinfo(t).cols.has(c) || lenient || c.includes("->");
  const pkOf = (t) => tinfo(t)?.pk || ["id"];

  // ── relations ────────────────────────────────────────────────────────────
  function resolveEmbed(parent, e) {
    const hint = e.hints.find((h) => h !== "inner" && h !== "left");
    const m2o = schema.fks.filter((f) => f.table === parent && (f.col === e.target || f.refTable === e.target) && (!hint || f.col === hint));
    const o2m = schema.fks.filter((f) => f.refTable === parent && f.table === e.target && (!hint || f.col === hint));
    const byCol = m2o.find((f) => f.col === e.target);
    if (byCol || (m2o.length && !o2m.length)) { const f = byCol || m2o[0]; return { kind: "m2o", child: f.refTable, pcol: f.col, ccol: f.refCol }; }
    if (o2m.length) { const f = o2m[0]; return { kind: "o2m", child: f.table, pcol: f.refCol, ccol: f.col }; }
    if (m2o.length) { const f = m2o[0]; return { kind: "m2o", child: f.refTable, pcol: f.col, ccol: f.refCol }; }
    throw pgErr(400, "PGRST200", `Could not find a relationship between '${parent}' and '${e.target}' in the schema cache`, null, "Add a foreign key to the migrations (the fake reads `references` lines).");
  }
  const embName = (e) => e.alias || e.target;

  function childRows(parent, row, e, rel, ctx, emb) {
    if (rel.child === "auth.users") return [];
    let rows = visibleRows(rel.child, ctx, "read").filter((c) => row[rel.pcol] != null && c[rel.ccol] === row[rel.pcol]);
    const mine = emb.filter((x) => (x.path[0] === embName(e) || x.path[0] === e.target));
    const conds = [];
    let order = null, limit = null;
    for (const x of mine) {
      const rest = x.path.slice(1);
      if (rest.length) continue; // deeper levels are handled when the nested embed recurses
      if (x.last === "order") order = x.value;
      else if (x.last === "limit") limit = Number(x.value);
      else if (x.last === "or" || x.last === "and") conds.push(parseGroup(x.value, x.last));
      else conds.push(parseLeaf(x.last, x.value));
    }
    rows = rows.filter((c) => conds.every((cd) => testCond(c, cd)));
    rows = orderRows(rows, order);
    if (limit != null) rows = rows.slice(0, limit);
    return rows;
  }
  const deeperEmb = (e, emb) => emb.filter((x) => (x.path[0] === embName(e) || x.path[0] === e.target) && x.path.length > 1).map((x) => ({ ...x, path: x.path.slice(1) }));

  function applyInner(table, rows, sel, ctx, emb) {
    for (const e of sel.filter((s) => s.embed && s.hints.includes("inner"))) {
      const rel = resolveEmbed(table, e);
      rows = rows.filter((r) => {
        const kids = childRows(table, r, e, rel, ctx, emb);
        if (!kids.length) return false;
        const inner = e.inner.filter((s) => s.embed && s.hints.includes("inner"));
        return !inner.length || applyInner(rel.child, kids, e.inner, ctx, deeperEmb(e, emb)).length > 0;
      });
    }
    return rows;
  }

  function project(table, row, sel, ctx, emb) {
    const out = {};
    for (const s of sel) {
      if (s.star) Object.assign(out, clone(row));
      else if (!s.embed) {
        if (!hasCol(table, s.col)) throw pgErr(400, "42703", `column ${table}.${s.col} does not exist`);
        out[s.alias || s.col] = getVal(row, s.col) ?? null;
      } else {
        const rel = resolveEmbed(table, s);
        const kids = childRows(table, row, s, rel, ctx, emb).map((k) => project(rel.child, k, s.inner, ctx, deeperEmb(s, emb)));
        out[embName(s)] = rel.kind === "m2o" ? kids[0] ?? null : kids;
      }
    }
    return out;
  }

  // ── RLS ──────────────────────────────────────────────────────────────────
  function visibleRows(table, ctx) {
    const rows = rowsOf(table);
    if (ctx.role === "service_role") return rows;
    if (operatorOnly.has(table)) return [];
    const t = tinfo(table);
    if (t?.cols.has("user_id")) return ctx.sub ? rows.filter((r) => r.user_id === ctx.sub) : [];
    return rows; // no user_id column: readable by everyone (service_areas, views, ...)
  }
  function checkWrite(table, ctx, rowsToCheck) {
    if (ctx.role === "service_role") return;
    if (operatorOnly.has(table) || NO_USER_WRITE.includes(table) || !ctx.sub || !tinfo(table)?.cols.has("user_id"))
      throw pgErr(ctx.sub ? 403 : 401, "42501", ctx.sub ? `permission denied for table ${table}` : `permission denied for table ${table}`);
    for (const r of rowsToCheck) if (r.user_id !== ctx.sub) throw pgErr(403, "42501", `new row violates row-level security policy for table "${table}"`);
  }

  // ── writes ───────────────────────────────────────────────────────────────
  function buildRow(table, input) {
    const t = tinfo(table);
    const row = {};
    if (t) {
      for (const k of Object.keys(input)) if (!t.cols.has(k) && !lenient) throw pgErr(400, "PGRST204", `Could not find the '${k}' column of '${table}' in the schema cache`);
      for (const [name, col] of t.cols) {
        if (input[name] !== undefined) row[name] = clone(input[name]);
        else row[name] = col.default ? col.default() : null;
        if (col.notNull && row[name] == null) throw pgErr(400, "23502", `null value in column "${name}" of relation "${table}" violates not-null constraint`, `Failing row contains (${Object.values(row).join(", ")}).`);
      }
      for (const k of Object.keys(input)) if (!(k in row)) row[k] = clone(input[k]);
    } else {
      Object.assign(row, clone(input));
      if (row.id === undefined) row.id = crypto.randomUUID();
      if (row.created_at === undefined) row.created_at = nowIso();
    }
    return row;
  }
  function uniqueSets(table) {
    const t = tinfo(table);
    const sets = [];
    if (t?.pk) sets.push({ cols: t.pk, name: `${table}_pkey` });
    else if (!t) sets.push({ cols: ["id"], name: `${table}_pkey` });
    if (t) sets.push(...t.uniques);
    return sets;
  }
  function checkUnique(table, rows, cand, selfIdx) {
    for (const u of uniqueSets(table)) {
      if (u.where && !u.where(cand)) continue;
      if (u.cols.some((c) => cand[c] == null)) continue;
      const dup = rows.findIndex((r, i) => i !== selfIdx && (!u.where || u.where(r)) && u.cols.every((c) => JSON.stringify(r[c]) === JSON.stringify(cand[c])));
      if (dup >= 0) throw pgErr(409, "23505", `duplicate key value violates unique constraint "${u.name}"`, `Key (${u.cols.join(", ")})=(${u.cols.map((c) => cand[c]).join(", ")}) already exists.`);
    }
  }
  /** Inserts (or upserts) into a working copy; returns { rows, returned }. Atomic: commit only on success. */
  function insertRows(table, inputs, { ctx, resolution, onConflict } = {}) {
    const working = rowsOf(table).slice();
    const returned = [];
    for (const input of inputs) {
      const row = buildRow(table, input);
      if (ctx) checkWrite(table, ctx, [row]);
      const keyCols = onConflict || pkOf(table);
      let idx = -1;
      if (resolution && keyCols.every((c) => row[c] != null)) idx = working.findIndex((r) => keyCols.every((c) => JSON.stringify(r[c]) === JSON.stringify(row[c])));
      if (idx >= 0) {
        if (resolution === "ignore-duplicates") continue;
        if (ctx) checkWrite(table, ctx, [working[idx]]);
        const merged = { ...working[idx] };
        for (const k of Object.keys(input)) merged[k] = row[k];
        checkUnique(table, working, merged, idx);
        working[idx] = merged; returned.push(merged);
      } else {
        checkUnique(table, working, row, -1);
        working.push(row); returned.push(row);
      }
    }
    state.tables[table] = working;
    return returned;
  }
  function deleteRows(table, victims) {
    if (!victims.length) return;
    const set = new Set(victims);
    state.tables[table] = rowsOf(table).filter((r) => !set.has(r));
    for (const fk of schema.fks) {
      if (fk.refTable !== table) continue;
      const ids = new Set(victims.map((v) => v[fk.refCol]));
      const kids = rowsOf(fk.table).filter((r) => r[fk.col] != null && ids.has(r[fk.col]));
      if (!kids.length) continue;
      if (fk.onDelete === "cascade") deleteRows(fk.table, kids);
      else if (fk.onDelete === "set null") for (const k of kids) k[fk.col] = null;
    }
  }

  // ── PostgREST ────────────────────────────────────────────────────────────
  function parsePrefer(h) { const m = new Map(); for (const p of String(h || "").split(",")) { const [k, v] = p.trim().split("="); if (k) m.set(k, v ?? true); } return m; }

  function checkCols(table, q) {
    const walk = (c) => { if (c.type === "leaf") { if (!hasCol(table, c.col)) throw pgErr(400, "42703", `column ${table}.${c.col} does not exist`); } else c.items.forEach(walk); };
    q.conds.forEach(walk);
  }

  function handleRest(req, url, body, ctx) {
    const rest = decodeURIComponent(url.pathname.replace(/^\/rest\/v1\/?/, ""));
    if (rest.startsWith("rpc/")) return handleRpc(rest.slice(4), body, ctx);
    if (!rest) return { status: 200, json: { swagger: "2.0", info: { title: "fake-supabase" } } };
    const table = rest;
    const q = parseQuery(url.searchParams);
    const prefer = parsePrefer(req.headers.prefer);
    const wantObject = /vnd\.pgrst\.object\+json/.test(req.headers.accept || "");
    const sel = parseSelect(q.select);
    const method = req.method;
    const wantRows = method === "GET" || method === "HEAD" || prefer.get("return") === "representation";
    const respondRows = (rows, status, extra = {}) => {
      const shaped = rows.map((r) => project(table, r, sel, ctx, q.emb));
      if (wantObject) {
        if (shaped.length !== 1) throw pgErr(406, "PGRST116", "Cannot coerce the result to a single JSON object", `The result contains ${shaped.length} rows`);
        return { status, json: shaped[0], headers: extra.headers };
      }
      return { status, json: shaped, headers: extra.headers };
    };
    const filtered = (rows) => { checkCols(table, q); return applyInner(table, rows.filter((r) => q.conds.every((c) => testCond(r, c))), sel, ctx, q.emb); };

    if (method === "GET" || method === "HEAD") {
      let rows = orderRows(filtered(visibleRows(table, ctx, "read")), q.order);
      const total = rows.length;
      let off = q.offset, lim = q.limit;
      const range = req.headers.range;
      if (range && /^\d+-\d*$/.test(range)) { const [a, b] = range.split("-"); off = Number(a); if (b !== "") lim = Number(b) - Number(a) + 1; }
      rows = rows.slice(off, lim == null ? undefined : off + lim);
      const cr = `${rows.length ? `${off}-${off + rows.length - 1}` : "*"}/${prefer.get("count") ? total : "*"}`;
      const headers = { "content-range": cr };
      if (method === "HEAD") return { status: 200, headers };
      return respondRows(rows, 200, { headers });
    }
    if (method === "POST") {
      const inputs = Array.isArray(body) ? body : [body ?? {}];
      const resolution = prefer.get("resolution");
      const returned = insertRows(table, inputs, { ctx, resolution: resolution === "merge-duplicates" || resolution === "ignore-duplicates" ? resolution : null, onConflict: q.onConflict });
      return wantRows ? respondRows(returned, 201) : { status: 201 };
    }
    if (method === "PATCH") {
      checkCols(table, q);
      const victims = filtered(visibleRows(table, ctx, "write"));
      if (ctx.role !== "service_role") checkWrite(table, ctx, victims);
      const working = rowsOf(table).slice();
      const updated = [];
      for (const v of victims) {
        const i = working.indexOf(v);
        const next = { ...v };
        for (const k of Object.keys(body || {})) {
          if (!hasCol(table, k)) throw pgErr(400, "PGRST204", `Could not find the '${k}' column of '${table}' in the schema cache`);
          next[k] = clone(body[k]);
        }
        if (ctx.role !== "service_role") checkWrite(table, ctx, [next]);
        checkUnique(table, working, next, i);
        working[i] = next; updated.push(next);
      }
      state.tables[table] = working;
      return wantRows ? respondRows(updated, 200) : { status: 204 };
    }
    if (method === "DELETE") {
      const victims = filtered(visibleRows(table, ctx, "write"));
      if (ctx.role !== "service_role") checkWrite(table, ctx, victims);
      const copy = victims.slice();
      deleteRows(table, victims);
      return wantRows ? respondRows(copy, 200) : { status: 204 };
    }
    throw pgErr(405, "PGRST117", `Unsupported HTTP method: ${method}`);
  }

  function handleRpc(fn, body, ctx) {
    const needService = () => { if (ctx.role !== "service_role") throw pgErr(403, "42501", `permission denied for function ${fn}`); };
    if (fn === "adjust_credits") {
      needService();
      const { p_user_id: uid, p_amount: amt, p_reason: reason, p_metadata: meta } = body || {};
      const all = rowsOf("user_credits");
      if (!all.some((r) => r.user_id === uid)) insertRows("user_credits", [{ user_id: uid, balance: 0 }]);
      const row = rowsOf("user_credits").find((r) => r.user_id === uid);
      const nb = (row.balance || 0) + Number(amt);
      if (nb < 0) throw pgErr(400, "P0001", "insufficient_credits");
      insertRows("credit_transactions", [{ user_id: uid, amount: Number(amt), reason, balance_after: nb, metadata: meta ?? {} }]);
      row.balance = nb; row.updated_at = nowIso();
      return { status: 200, json: nb };
    }
    if (fn === "bump_rate_limit") {
      needService();
      const rows = rowsOf("rate_limits");
      let r = rows.find((x) => x.key === body.p_key && x.window_start === body.p_window_start);
      if (!r) { r = { key: body.p_key, window_start: body.p_window_start, count: 0 }; rows.push(r); }
      r.count++;
      return { status: 200, json: r.count };
    }
    throw pgErr(404, "PGRST202", `Could not find the function public.${fn} in the schema cache`, null, "The fake only implements adjust_credits and bump_rate_limit.");
  }

  // ── GoTrue ───────────────────────────────────────────────────────────────
  const hashPw = (pw) => crypto.createHash("sha256").update(`fake-salt:${pw}`).digest("hex");
  const userJson = (u) => ({
    id: u.id, aud: "authenticated", role: "authenticated", email: u.email, phone: "",
    email_confirmed_at: u.email_confirmed_at, confirmed_at: u.email_confirmed_at,
    last_sign_in_at: u.last_sign_in_at, app_metadata: u.app_metadata, user_metadata: u.user_metadata,
    identities: [], created_at: u.created_at, updated_at: u.updated_at, is_anonymous: false,
  });
  function createUser({ email, password, user_metadata, app_metadata, created_at, id, email_confirm = true }) {
    email = String(email || "").trim().toLowerCase();
    if (!email) throw authErr(422, "validation_failed", "To signup, please provide your email");
    if (state.users.some((u) => u.email === email)) throw authErr(422, "email_exists", "A user with this email address has already been registered");
    const ts = created_at || nowIso();
    const u = { id: id || crypto.randomUUID(), email, password_hash: password ? hashPw(password) : null, email_confirmed_at: email_confirm === false ? null : ts, created_at: ts, updated_at: ts, last_sign_in_at: null, app_metadata: { provider: "email", providers: ["email"], ...(app_metadata || {}) }, user_metadata: user_metadata || {} };
    state.users.push(u);
    return u;
  }
  function issueSession(u, base) {
    const sid = crypto.randomUUID();
    const refresh = crypto.randomBytes(9).toString("base64url");
    state.sessions[sid] = { user_id: u.id, created_at: nowIso() };
    state.refresh[refresh] = { user_id: u.id, session_id: sid };
    u.last_sign_in_at = nowIso();
    return sessionResponse(u, sid, refresh, base);
  }
  function sessionResponse(u, sid, refresh, base) {
    const iat = Math.floor(Date.now() / 1000), exp = iat + 3600;
    const access = signJwt({ iss: `${base}/auth/v1`, aud: "authenticated", exp, iat, sub: u.id, email: u.email, phone: "", app_metadata: u.app_metadata, user_metadata: u.user_metadata, role: "authenticated", aal: "aal1", amr: [{ method: "password", timestamp: iat }], session_id: sid, is_anonymous: false });
    return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: refresh, user: userJson(u) };
  }
  function bearerClaims(req) {
    const m = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
    return m ? verifyJwt(m[1]) : null;
  }
  function requireUser(req) {
    const c = bearerClaims(req);
    if (!c) throw authErr(401, "no_authorization", "This endpoint requires a Bearer token");
    if (c.expired) throw authErr(403, "bad_jwt", "invalid JWT: token is expired");
    if (c.role !== "authenticated" || !c.sub) throw authErr(403, "bad_jwt", "invalid claim: missing sub claim");
    if (c.session_id && !state.sessions[c.session_id]) throw authErr(403, "session_not_found", "Session from session_id claim in JWT does not exist");
    const u = state.users.find((x) => x.id === c.sub);
    if (!u) throw authErr(403, "user_not_found", "User from sub claim in JWT does not exist");
    return { user: u, claims: c };
  }
  function requireAdmin(req) {
    const c = bearerClaims(req);
    if (!c || c.expired || c.role !== "service_role") throw authErr(403, "not_admin", "User not allowed");
  }
  function pageOf(list, url) {
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const per = Math.max(1, Number(url.searchParams.get("per_page")) || 50);
    const last = Math.max(1, Math.ceil(list.length / per));
    const mk = (p) => `<${url.origin}${url.pathname}?page=${p}&per_page=${per}>`;
    const links = [];
    if (page < last) links.push(`${mk(page + 1)}; rel="next"`);
    links.push(`${mk(last)}; rel="last"`);
    return { slice: list.slice((page - 1) * per, page * per), headers: { "x-total-count": String(list.length), link: links.join(", ") } };
  }
  const linkResponse = (u, type, base, redirect) => {
    const hashed = crypto.randomBytes(24).toString("hex");
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    state.links[hashed] = { user_id: u.id, type, otp, exp: Date.now() + 3600_000 };
    return { action_link: `${base}/auth/v1/verify?token=${hashed}&type=${type}&redirect_to=${encodeURIComponent(redirect || "")}`, email_otp: otp, hashed_token: hashed, redirect_to: redirect || "", verification_type: type, ...userJson(u) };
  };

  function handleAuth(req, url, body, base) {
    const p = url.pathname.replace(/^\/auth\/v1/, "") || "/";
    const m = req.method;
    if (p === "/settings") return { status: 200, json: { external: { email: true, phone: false }, disable_signup: false, mailer_autoconfirm: true, phone_autoconfirm: false, sms_provider: "" } };
    if (p === "/.well-known/jwks.json") return { status: 200, json: { keys: [] } };
    if (p === "/health") return { status: 200, json: { name: "GoTrue", version: "fake", description: "fake" } };
    if (p === "/token" && m === "POST") {
      const gt = url.searchParams.get("grant_type");
      if (gt === "password") {
        const u = state.users.find((x) => x.email === String(body.email || "").trim().toLowerCase());
        if (!u || !u.password_hash || u.password_hash !== hashPw(body.password || "")) throw authErr(400, "invalid_credentials", "Invalid login credentials");
        return { status: 200, json: issueSession(u, base) };
      }
      if (gt === "refresh_token") {
        const r = state.refresh[body.refresh_token];
        const u = r && state.users.find((x) => x.id === r.user_id);
        if (!r || !u || !state.sessions[r.session_id]) throw authErr(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
        // Old refresh token stays valid (lenient rotation): Next.js middleware and a server component can both refresh in one request.
        const next = crypto.randomBytes(9).toString("base64url");
        state.refresh[next] = { user_id: u.id, session_id: r.session_id };
        return { status: 200, json: sessionResponse(u, r.session_id, next, base) };
      }
      throw authErr(400, "validation_failed", `Unsupported grant_type '${gt}' (the fake supports password and refresh_token)`);
    }
    if (p === "/user" && m === "GET") return { status: 200, json: userJson(requireUser(req).user) };
    if (p === "/user" && m === "PUT") {
      const { user } = requireUser(req);
      if (body.password) user.password_hash = hashPw(body.password);
      if (body.email) user.email = String(body.email).toLowerCase();
      if (body.data) user.user_metadata = { ...user.user_metadata, ...body.data };
      user.updated_at = nowIso();
      return { status: 200, json: userJson(user) };
    }
    if (p === "/logout" && m === "POST") {
      const { user, claims } = requireUser(req);
      const scope = url.searchParams.get("scope") || "global";
      for (const [sid, s] of Object.entries(state.sessions)) {
        if (s.user_id !== user.id) continue;
        if (scope === "global" || (scope === "local" && sid === claims.session_id) || (scope === "others" && sid !== claims.session_id)) delete state.sessions[sid];
      }
      return { status: 204 };
    }
    if (p === "/signup" && m === "POST") {
      const u = createUser({ email: body.email, password: body.password, user_metadata: body.data });
      return { status: 200, json: issueSession(u, base) };
    }
    if ((p === "/otp" || p === "/magiclink") && m === "POST") {
      let u = state.users.find((x) => x.email === String(body.email || "").toLowerCase());
      if (!u && body.create_user !== false) u = createUser({ email: body.email, user_metadata: body.data });
      if (u) { const l = linkResponse(u, "magiclink", base); console.log(`[fake-supabase] sign-in code for ${u.email}: ${l.email_otp}  (token_hash ${l.hashed_token})`); }
      return { status: 200, json: {} };
    }
    if (p === "/recover" && m === "POST") {
      const u = state.users.find((x) => x.email === String(body.email || "").toLowerCase());
      if (u) { const l = linkResponse(u, "recovery", base); console.log(`[fake-supabase] recovery for ${u.email}: ${l.action_link}`); }
      return { status: 200, json: {} };
    }
    if (p === "/verify" && m === "POST") {
      let rec, u;
      if (body.token_hash) rec = state.links[body.token_hash];
      else if (body.token && body.email) { u = state.users.find((x) => x.email === String(body.email).toLowerCase()); rec = Object.values(state.links).find((l) => l.user_id === u?.id && l.otp === String(body.token)); }
      if (!rec || rec.exp < Date.now()) throw authErr(403, "otp_expired", "Email link is invalid or has expired");
      u = state.users.find((x) => x.id === rec.user_id);
      if (!u) throw authErr(403, "otp_expired", "Email link is invalid or has expired");
      for (const [k, l] of Object.entries(state.links)) if (l === rec) delete state.links[k];
      if (!u.email_confirmed_at) u.email_confirmed_at = nowIso();
      return { status: 200, json: issueSession(u, base) };
    }
    if (p === "/admin/generate_link" && m === "POST") {
      requireAdmin(req);
      let u = state.users.find((x) => x.email === String(body.email || "").toLowerCase());
      if (!u) u = createUser({ email: body.email, password: body.password, user_metadata: body.data });
      return { status: 200, json: linkResponse(u, body.type || "magiclink", base, body.redirect_to || body.options?.redirectTo) };
    }
    if (p === "/admin/users" && m === "GET") {
      requireAdmin(req);
      const pg = pageOf(state.users, url);
      return { status: 200, json: { users: pg.slice.map(userJson), aud: "authenticated" }, headers: pg.headers };
    }
    if (p === "/admin/users" && m === "POST") {
      requireAdmin(req);
      // `created_at` and `id` are fake-only extras so a seed can backdate accounts.
      return { status: 200, json: userJson(createUser({ ...body, email_confirm: body.email_confirm ?? true })) };
    }
    const um = p.match(/^\/admin\/users\/([^/]+)(?:\/.*)?$/);
    if (um) {
      requireAdmin(req);
      const u = state.users.find((x) => x.id === um[1]);
      if (!u) throw authErr(404, "user_not_found", "User not found");
      if (m === "GET") return { status: 200, json: userJson(u) };
      if (m === "PUT") {
        if (body.email) u.email = String(body.email).toLowerCase();
        if (body.password) u.password_hash = hashPw(body.password);
        if (body.email_confirm) u.email_confirmed_at = u.email_confirmed_at || nowIso();
        if (body.user_metadata) u.user_metadata = { ...u.user_metadata, ...body.user_metadata };
        if (body.app_metadata) u.app_metadata = { ...u.app_metadata, ...body.app_metadata };
        u.updated_at = nowIso();
        return { status: 200, json: userJson(u) };
      }
      if (m === "DELETE") {
        state.users = state.users.filter((x) => x !== u);
        for (const [sid, s] of Object.entries(state.sessions)) if (s.user_id === u.id) delete state.sessions[sid];
        for (const fk of schema.fks.filter((f) => f.refTable === "auth.users")) {
          const kids = rowsOf(fk.table).filter((r) => r[fk.col] === u.id);
          if (fk.onDelete === "cascade") deleteRows(fk.table, kids); else if (fk.onDelete === "set null") kids.forEach((k) => (k[fk.col] = null));
        }
        return { status: 200, json: {} };
      }
    }
    throw authErr(404, "not_found", `fake-supabase: ${m} ${p} is not implemented`);
  }

  // ── http ─────────────────────────────────────────────────────────────────
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS", "access-control-expose-headers": "content-range,x-total-count,link", "access-control-max-age": "86400" };

  function requestCtx(req) {
    const c = bearerClaims(req);
    const apikey = verifyJwt(req.headers.apikey);
    if (String(req.headers.authorization || "").startsWith("Bearer ")) {
      if (!c) throw pgErr(401, "PGRST301", "JWSError JWSInvalidSignature");
      if (c.expired) throw pgErr(401, "PGRST303", "JWT expired");
    }
    const claims = c || apikey;
    if (!claims || claims.expired) return { role: "anon", sub: null };
    if (claims.role === "service_role") return { role: "service_role", sub: null };
    if (claims.role === "authenticated" && claims.sub) {
      if (claims.session_id && !state.sessions[claims.session_id]) return { role: "anon", sub: null };
      return { role: "authenticated", sub: claims.sub };
    }
    return { role: "anon", sub: null };
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      const base = `http://${req.headers.host || "127.0.0.1"}`;
      const url = new URL(req.url, base);
      const send = (status, json, headers = {}) => {
        const payload = json === undefined ? "" : JSON.stringify(json);
        res.writeHead(status, { ...CORS, ...(payload ? { "content-type": "application/json; charset=utf-8" } : {}), ...headers });
        res.end(req.method === "HEAD" ? undefined : payload);
      };
      if (req.method === "OPTIONS") {
        res.writeHead(204, { ...CORS, "access-control-allow-headers": req.headers["access-control-request-headers"] || "*" });
        return res.end();
      }
      try {
        let body = {};
        const raw = Buffer.concat(chunks).toString("utf8");
        if (raw) { try { body = JSON.parse(raw); } catch { body = {}; } }
        let out;
        if (url.pathname.startsWith("/auth/v1")) out = handleAuth(req, url, body, base);
        else if (url.pathname.startsWith("/rest/v1")) out = handleRest(req, url, body, requestCtx(req), res);
        else if (url.pathname === "/__fake/reset" && req.method === "POST") {
          if (bearerClaims(req)?.role !== "service_role") throw authErr(403, "not_admin", "service key required");
          state = { tables: {}, users: [], sessions: {}, refresh: {}, links: {} };
          out = { status: 200, json: { ok: true } };
        } else if (url.pathname === "/" || url.pathname === "/__fake/health") out = { status: 200, json: { name: "fake-supabase", note: "local dev only" } };
        else out = { status: 404, json: { message: `fake-supabase: no route for ${url.pathname}` } };
        if (req.method !== "GET" && req.method !== "HEAD") persist();
        send(out.status, out.json, out.headers);
      } catch (e) {
        if (e instanceof ApiError) return send(e.status, e.body);
        console.error("[fake-supabase] internal error:", e);
        send(500, { code: "XX000", message: String(e?.message || e), details: null, hint: null });
      }
    });
  });

  return {
    server, state: () => state, schema,
    listen: (port = 54321, host = "127.0.0.1") => new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(() => resolve())),
    persist,
  };
}

// ───────────────────────────── CLI ────────────────────────────────────────
function arg(name) { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; }

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(arg("port") || process.env.FAKE_SUPABASE_PORT || 54321);
  const fake = createFake({
    state: arg("state") || process.env.FAKE_SUPABASE_STATE,
    migrations: arg("migrations"),
    lenient: process.argv.includes("--lenient"),
  });
  const actual = await fake.listen(port);
  console.log(`fake-supabase listening on http://127.0.0.1:${actual}  (LOCAL DEV ONLY, in-memory${arg("state") ? ", state: " + arg("state") : ""})`);
  console.log(`tables read from migrations: ${Object.keys(fake.schema.tables).length}`);
  console.log(`\nNEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:${actual}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}\n`);
  const bye = () => { try { fake.persist(); } catch { /* ignore */ } process.exit(0); };
  process.on("SIGINT", bye); process.on("SIGTERM", bye);
}
