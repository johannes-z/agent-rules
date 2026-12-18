'use strict';
const fs = require('node:fs');

const DEFAULT_SETTINGS = { promptTips: true, compliance: true };

/** Validates parsed settings and fills in the defaults of missing ones. */
function parseSettings(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('settings.json must contain a JSON object');
  }
  for (const [name, setting] of Object.entries(value)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, name)) {
      throw new Error(`Unknown setting ${name} in settings.json`);
    }
    if (typeof setting !== 'boolean') {
      throw new Error(`Setting ${name} in settings.json must be true or false`);
    }
  }
  return { ...DEFAULT_SETTINGS, ...value };
}

/** Reads `settings.json`, or returns the defaults when it does not exist. */
function readSettings(file) {
  if (!fs.existsSync(file)) {
    return { ...DEFAULT_SETTINGS };
  }
  return parseSettings(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
}

module.exports = { DEFAULT_SETTINGS, readSettings };
