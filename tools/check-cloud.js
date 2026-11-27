#!/usr/bin/env node
'use strict';
// check-cloud.js - cloud governance check for northlight.cloud.json. READ-ONLY, built-in modules only.
// Fails (exit code 1, with a clear message per problem) if any resource:
//   - is missing a required tag (owner, env, cost-center) or has an empty tag value,
//   - or breaks the naming rules below.
// Also checks the file is valid, has a resource group, web app and storage account, and that
// resource names are unique and point at a resource group that exists.
// Usage: node tools/check-cloud.js [path-to-spec.json]
const fs = require('node:fs');
const path = require('node:path');

const REQUIRED_TAGS = ['owner', 'env', 'cost-center'];
const REQUIRED_TYPES = ['resourceGroup', 'webApp', 'storageAccount'];

// Azure's own limits plus our convention: <prefix>-<workload>-<env> in lowercase.
const NAMING = {
  resourceGroup: {
    label: 'resource group', prefix: 'rg-', min: 1, max: 90,
    shape: /^rg(-[a-z0-9]+)+$/,
    shapeText: 'lowercase letters, numbers and single hyphens, like rg-northlight-prod',
  },
  webApp: {
    label: 'web app', prefix: 'app-', min: 2, max: 60,
    shape: /^app(-[a-z0-9]+)+$/,
    shapeText: 'lowercase letters, numbers and single hyphens, not starting or ending with a hyphen, like app-northlight-prod',
  },
  storageAccount: {
    label: 'storage account', prefix: 'st', min: 3, max: 24,
    shape: /^st[a-z0-9]+$/,
    shapeText: 'lowercase letters and numbers only (no hyphens), like stnorthlightprod',
  },
};

function nameErrors(type, name) {
  const rule = NAMING[type];
  if (typeof name !== 'string' || name.trim() === '') return ['name is missing or empty'];
  const errs = [];
  if (!name.startsWith(rule.prefix)) errs.push(`${rule.label} name "${name}" must start with "${rule.prefix}"`);
  if (name.length < rule.min || name.length > rule.max) {
    errs.push(`${rule.label} name must be ${rule.min}-${rule.max} characters long (this one is ${name.length})`);
  }
  if (!rule.shape.test(name) && name.startsWith(rule.prefix)) {
    errs.push(`${rule.label} name "${name}" must use ${rule.shapeText}`);
  } else if (!name.startsWith(rule.prefix) && !/^[a-z0-9-]+$/.test(name)) {
    errs.push(`${rule.label} name "${name}" must use ${rule.shapeText}`);
  }
  return errs;
}

function tagErrors(tags) {
  if (tags === undefined || tags === null || typeof tags !== 'object' || Array.isArray(tags)) {
    return [`has no tags (required: ${REQUIRED_TAGS.join(', ')})`];
  }
  const errs = [];
  for (const t of REQUIRED_TAGS) {
    if (!Object.prototype.hasOwnProperty.call(tags, t)) errs.push(`missing required tag "${t}"`);
    else if (typeof tags[t] !== 'string') errs.push(`tag "${t}" must be a text value`);
    else if (tags[t].trim() === '') errs.push(`tag "${t}" is empty`);
  }
  return errs;
}

// Returns { resources: [{ type, name, errors }], specErrors, errorCount }.
function check(spec) {
  const specErrors = [];
  const resources = [];
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.resources) || spec.resources.length === 0) {
    return { resources, specErrors: ['the file must contain a non-empty "resources" list'], errorCount: 1 };
  }
  const groups = new Set(spec.resources.filter((r) => r && r.type === 'resourceGroup' && typeof r.name === 'string').map((r) => r.name));
  const seen = new Map();
  for (const r of spec.resources) {
    const entry = { type: r && r.type, name: r && r.name, errors: [] };
    resources.push(entry);
    if (!r || typeof r !== 'object') { entry.errors.push('resource must be an object'); continue; }
    if (!Object.prototype.hasOwnProperty.call(NAMING, r.type)) {
      entry.errors.push(`unknown resource type "${r.type}" (expected one of: ${Object.keys(NAMING).join(', ')})`);
    } else {
      entry.errors.push(...nameErrors(r.type, r.name));
    }
    entry.errors.push(...tagErrors(r.tags));
    if (r.type && r.type !== 'resourceGroup' && Object.prototype.hasOwnProperty.call(NAMING, r.type)) {
      if (typeof r.resourceGroup !== 'string' || r.resourceGroup === '') entry.errors.push('must name its "resourceGroup"');
      else if (!groups.has(r.resourceGroup)) entry.errors.push(`resource group "${r.resourceGroup}" is not defined in this file`);
    }
    if (typeof r.name === 'string' && r.name) {
      if (seen.has(r.name)) entry.errors.push(`duplicate resource name "${r.name}"`);
      seen.set(r.name, true);
    }
  }
  const types = new Set(spec.resources.map((r) => r && r.type));
  for (const t of REQUIRED_TYPES) if (!types.has(t)) specErrors.push(`the specification must define a ${NAMING[t].label} (type "${t}")`);
  const errorCount = specErrors.length + resources.reduce((n, e) => n + e.errors.length, 0);
  return { resources, specErrors, errorCount };
}

function formatReport(result, file) {
  const lines = ['Northlight cloud governance check', `  File: ${file}`, `  Required tags: ${REQUIRED_TAGS.join(', ')}`, ''];
  for (const r of result.resources) {
    lines.push(`  ${r.errors.length ? 'FAIL' : 'PASS'}  ${String(r.type).padEnd(15)} ${r.name}`);
    for (const e of r.errors) lines.push(`        - ${e}`);
  }
  for (const e of result.specErrors) lines.push(`  FAIL  specification: ${e}`);
  lines.push('', result.errorCount
    ? `RESULT: FAILED - ${result.errorCount} problem${result.errorCount === 1 ? '' : 's'} found. Fix northlight.cloud.json and run this check again.`
    : `RESULT: PASSED - ${result.resources.length} resources, all tags present and all names valid.`);
  return lines.join('\n');
}

function main(argv) {
  const file = path.resolve(argv[0] || path.join(__dirname, '..', 'northlight.cloud.json'));
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`ERROR: cannot read ${file} as JSON: ${err.message}`);
    return 1;
  }
  const result = check(spec);
  const report = formatReport(result, path.relative(process.cwd(), file) || file);
  (result.errorCount ? console.error : console.log)(report);
  return result.errorCount ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { check, formatReport, nameErrors, tagErrors, main, REQUIRED_TAGS, NAMING };
