#!/usr/bin/env node
/**
 * Auditoría estática de imports/exports ESM en src/ (FASE 8, sección 1.2).
 *
 * Recorre TODOS los archivos .js/.jsx de src/ y verifica que cada
 * `import { X } from '...'` (y `import X from '...'` / `export { X } from`)
 * sobre un módulo LOCAL exista realmente como named/default export en el
 * módulo destino. Cualquier discrepancia provoca un SyntaxError en el dev
 * server de Vite ("does not provide an export named ...") → pantalla en blanco.
 *
 * Uso:  node tools/audit-esm-imports.mjs [--fix]
 * Exit 0 = todo correcto · Exit 1 = discrepancias encontradas.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const ALIAS = { '@': SRC };

const EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.json'];
// Extensiones gestionadas por plugins de Vite (asset modules: siempre tienen
// default export; CSS es side-effect; JSON tiene default export). No son ESM de código.
const ASSET_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.css', '.scss', '.json', '.woff', '.woff2', '.ttf', '.mp4', '.webm'];

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, acc);
    else if (['.js', '.jsx', '.mjs', '.cjs'].includes(extname(entry))) acc.push(full);
  }
  return acc;
}

function resolveSpecifier(spec, fromFile) {
  let base = null;
  if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else {
    const aliasKey = Object.keys(ALIAS).find((a) => spec === a || spec.startsWith(a + '/'));
    if (aliasKey) base = join(ALIAS[aliasKey], spec.slice(aliasKey.length));
    else return null; // paquete externo (node_modules): fuera de alcance
  }
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, 'index' + e))];
  for (const c of candidates) if (existsSync(c) && statSync(c).isFile()) {
    if (ASSET_EXT.includes(extname(c))) return { asset: true, file: c };
    return c;
  }
  return undefined; // no resuelve
}

const readCode = (file) => readFileSync(file, 'utf8').replace(/^﻿/, ''); // sin BOM

function parseModule(file) {
  const code = readCode(file);
  // Módulo CJS (module.exports = ...): Vite lo expone con default export.
  if (/module\.exports\s*=/.test(code)) return { named: new Set(['*']), hasDefault: true, reexports: [], code };
  let ast;
  try {
    ast = parse(code, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript', 'classProperties', 'dynamicImport', 'importMeta', 'topLevelAwait', 'decorators-legacy', 'exportDefaultFrom', 'throwExpressions', 'optionalChaining', 'nullishCoalescingOperator'],
      errorRecovery: true,
    });
  } catch (e) {
    return { named: new Set(), hasDefault: false, reexports: [], code, parseError: e.message };
  }
  const named = new Set();
  let hasDefault = false;
  const reexports = [];
  for (const node of ast.program.body) {
    if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        const d = node.declaration;
        if (d.type === 'VariableDeclaration') for (const v of d.declarations) collectPattern(v.id, named);
        else if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') named.add(d.id.name);
      }
      for (const s of node.specifiers || []) {
        named.add(s.exported.name || s.exported.value);
        if (s.type === 'ExportNamespaceSpecifier') named.add('*');
      }
      if (node.source) reexports.push({ source: node.source.value, specifiers: (node.specifiers || []).map((s) => ({ local: s.local.name, exported: s.exported.name || s.exported.value })) });
    } else if (node.type === 'ExportDefaultDeclaration') {
      hasDefault = true;
    } else if (node.type === 'ExportAllDeclaration') {
      reexports.push({ source: node.source.value, all: true });
    } else if (node.type === 'ImportDeclaration') {
      // imports no añaden exports
    }
  }
  return { named, hasDefault, reexports, code };
}

function collectPattern(pat, set) {
  if (!pat) return;
  if (pat.type === 'Identifier') set.add(pat.name);
  else if (pat.type === 'ObjectPattern') for (const p of pat.properties) collectPattern(p.value ?? p.argument ?? p, set);
  else if (pat.type === 'ArrayPattern') for (const el of pat.elements) collectPattern(el, set);
  else if (pat.type === 'RestElement') collectPattern(pat.argument, set);
  else if (pat.type === 'AssignmentPattern') collectPattern(pat.left, set);
}

const files = walk(SRC);
const moduleCache = new Map();
const getModule = (file) => {
  if (!moduleCache.has(file)) moduleCache.set(file, parseModule(file));
  return moduleCache.get(file);
};

// Resuelve re-exports transitivamente para obtener el conjunto efectivo de named exports.
const effectiveExports = (file, seen = new Set()) => {
  if (seen.has(file)) return { named: new Set(), hasDefault: false };
  seen.add(file);
  const mod = getModule(file);
  if (mod.parseError) return { named: new Set(), hasDefault: false, parseError: mod.parseError, parseErrorFile: file };
  const named = new Set(mod.named);
  let hasDefault = mod.hasDefault;
  for (const re of mod.reexports) {
    const target = resolveSpecifier(re.source, file);
    if (!target || target.asset) continue;
    const t = effectiveExports(target, seen);
    if (re.all) { for (const n of t.named) named.add(n); hasDefault = hasDefault || t.hasDefault; }
    else for (const s of re.specifiers) { named.add(s.exported); if (s.local === 'default') hasDefault = true; }
  }
  return { named, hasDefault };
};

const problems = [];
let checkedImports = 0;

for (const file of files) {
  const code = readCode(file);
  let ast;
  try {
    ast = parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript', 'dynamicImport', 'importMeta', 'topLevelAwait'], errorRecovery: true });
  } catch (e) {
    problems.push({ file, error: `PARSE_ERROR: ${e.message}` });
    continue;
  }
  for (const node of ast.program.body) {
    if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') continue;
    const spec = node.source?.value;
    if (!spec) continue;
    const target = resolveSpecifier(spec, file);
    if (target === null) continue;           // paquete externo
    if (target && target.asset) continue;   // asset de Vite (default export implícito)
    if (target === undefined) {              // local que no resuelve
      problems.push({ file, spec, error: 'UNRESOLVED_LOCAL_MODULE' });
      continue;
    }
    const { named, hasDefault, parseError, parseErrorFile } = effectiveExports(target);
    if (parseError) { problems.push({ file: parseErrorFile || file, spec, error: `PARSE_ERROR_TARGET: ${parseError}` }); continue; }
    if (node.type === 'ImportDeclaration') {
      for (const s of node.specifiers) {
        checkedImports++;
        if (s.type === 'ImportDefaultSpecifier' && !hasDefault) {
          problems.push({ file, spec, name: s.local.name, error: 'MISSING_DEFAULT_EXPORT' });
        } else if (s.type === 'ImportNamespaceSpecifier') {
          // namespace siempre válido
        } else if (s.type === 'ImportSpecifier') {
          const imported = s.imported.name || s.imported.value;
          if (imported !== 'default' && !named.has(imported) && !named.has('*')) {
            problems.push({ file, spec, name: imported, error: 'MISSING_NAMED_EXPORT' });
          }
        }
      }
    } else if (node.type === 'ExportNamedDeclaration' && node.source) {
      for (const s of node.specifiers || []) {
        const local = s.local.name || s.local.value;
        if (local !== 'default' && !named.has(local) && !named.has('*')) {
          problems.push({ file, spec, name: local, error: 'REEXPORT_MISSING_IN_TARGET' });
        }
      }
    }
  }
}

console.log(`[audit-esm] archivos escaneados: ${files.length} · imports verificados: ${checkedImports}`);
if (problems.length === 0) {
  console.log('[audit-esm] ✅ OK — todos los imports locales resuelven a exports existentes.');
  process.exit(0);
}
console.error(`[audit-esm] ❌ ${problems.length} discrepancia(s):`);
for (const p of problems) {
  console.error(`  - ${relative(ROOT, p.file)}: import '${p.spec}' → ${p.error}${p.name ? ` '${p.name}'` : ''}${p.error?.startsWith('PARSE') ? ' ' + p.error : ''}`);
}
process.exit(1);
