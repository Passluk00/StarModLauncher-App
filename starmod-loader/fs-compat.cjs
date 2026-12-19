"use strict";
/** Minimal fs-extra replacement (built-in fs only). */
const nodeFs = require("fs");
const path = require("path");
const fsp = nodeFs.promises;

const pathExists = async (p) => { try { await fsp.access(p); return true; } catch { return false; } };
const ensureDir = (d) => fsp.mkdir(d, { recursive: true });
const readJson = async (f) => { const r = await fsp.readFile(f, "utf8"); return JSON.parse(r.charCodeAt(0) === 0xfeff ? r.slice(1) : r); };
const writeJson = (f, d, o = {}) => fsp.writeFile(f, JSON.stringify(d, o.replacer, o.spaces) + "\n", "utf8");
const remove = (t) => fsp.rm(t, { recursive: true, force: true });
async function copy(src, dest, o = {}) {
  await ensureDir(path.dirname(dest));
  await fsp.cp(src, dest, { recursive: true, force: o.overwrite !== false, errorOnExist: false });
}
async function emptyDir(d) {
  if (!(await pathExists(d))) return ensureDir(d);
  for (const e of await fsp.readdir(d)) await remove(path.join(d, e));
}
async function move(src, dest, o = {}) {
  if (!o.overwrite && (await pathExists(dest))) throw new Error("dest already exists.");
  await ensureDir(path.dirname(dest));
  if (o.overwrite) await remove(dest);
  try { await fsp.rename(src, dest); }
  catch (e) { if (e.code !== "EXDEV") throw e; await copy(src, dest); await remove(src); }
}

module.exports = { ...nodeFs, ...fsp, pathExists, ensureDir, readJson, writeJson, remove, copy, emptyDir, move };
