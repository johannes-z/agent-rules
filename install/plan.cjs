'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readSettings } = require('../hooks/settings.cjs');
const { CONFIG_FILES, emptyConfig, withOwnHooks, withoutOwnHooks } = require('./hook-config.cjs');
const { renderInstructions } = require('./instructions.cjs');

const SKILL = 'skills/compliance/SKILL.md';
const PACKAGE_FILES = [
  'AGENTS.md',
  SKILL,
  'hooks/adapter.cjs',
  'hooks/compliance.cjs',
  'hooks/git.cjs',
  'hooks/inventory.cjs',
  'hooks/settings.cjs',
  'hooks/state.cjs',
];
const VERSION_FILE = 'VERSION';
const SETTINGS_FILE = 'settings.json';
const LINKS = {
  '.claude/CLAUDE.md': 'AGENTS.md',
  '.codex/AGENTS.md': 'AGENTS.md',
  '.copilot/copilot-instructions.md': 'AGENTS.md',
  [`.claude/${SKILL}`]: SKILL,
};
// Earlier hand-copied installs kept the installer, test and notes in ~/.agents; the package owns them now.
const OBSOLETE = [
  `.codex/${SKILL}`,
  `.copilot/${SKILL}`,
  '.agents/install.cjs',
  '.agents/test.cjs',
  '.agents/README.md',
];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function isSameFile(first, second) {
  const a = fs.statSync(first);
  const b = fs.statSync(second);
  return a.ino === b.ino && a.dev === b.dev;
}

function isSymlinkTo(link, target) {
  const stat = fs.lstatSync(link, { throwIfNoEntry: false });
  return stat?.isSymbolicLink() === true && path.resolve(path.dirname(link), fs.readlinkSync(link)) === target;
}

/** Maps each file that needs changing to `{ data, linkTarget? }`; `data: null` deletes the file. */
function planInstall(home, source, hookCommand) {
  const agentsDirectory = path.join(home, '.agents');
  const changes = new Map();
  const write = (file, data) => {
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(data)) {
      changes.set(file, { data });
    }
  };

  const settingsFile = path.join(agentsDirectory, SETTINGS_FILE);
  const settings = readSettings(settingsFile);
  write(settingsFile, Buffer.from(`${JSON.stringify(settings, null, 2)}\n`));

  const contents = new Map(PACKAGE_FILES.map((name) => [name, fs.readFileSync(path.join(source, name))]));
  contents.set('AGENTS.md', Buffer.from(renderInstructions(contents.get('AGENTS.md').toString('utf8'), settings)));
  for (const [name, data] of contents) {
    write(path.join(agentsDirectory, name), data);
  }

  for (const [name, target] of Object.entries(LINKS)) {
    const link = path.join(home, name);
    const targetFile = path.join(agentsDirectory, target);
    // A symlink shows every new target version; a hard link keeps the replaced inode and needs relinking.
    const isLinked =
      isSymlinkTo(link, targetFile) || (!changes.has(targetFile) && fs.existsSync(link) && isSameFile(link, targetFile));
    if (!isLinked) {
      changes.set(link, { data: contents.get(target), linkTarget: targetFile });
    }
  }

  for (const name of OBSOLETE) {
    const file = path.join(home, name);
    if (fs.existsSync(file)) {
      changes.set(file, { data: null });
    }
  }

  for (const [agent, name] of Object.entries(CONFIG_FILES)) {
    const file = path.join(home, name);
    const config = fs.existsSync(file) ? readJson(file) : emptyConfig(agent);
    const updated = withOwnHooks(agent, config, hookCommand);
    write(file, Buffer.from(`${JSON.stringify(updated, null, 2)}\n`));
  }

  return changes;
}

/** Lists what an uninstall changes: own hooks, links that still point to `~/.agents`, package files and session state. */
function planUninstall(home) {
  const agentsDirectory = path.join(home, '.agents');
  const changes = new Map();
  const remove = (file) => {
    if (fs.existsSync(file)) {
      changes.set(file, { data: null });
    }
  };

  for (const [agent, name] of Object.entries(CONFIG_FILES)) {
    const file = path.join(home, name);
    if (!fs.existsSync(file)) {
      continue;
    }
    const config = readJson(file);
    const updated = withoutOwnHooks(agent, config);
    // Install creates the file when it is missing, so one left empty goes too.
    if (JSON.stringify(updated) === JSON.stringify(emptyConfig(agent))) {
      remove(file);
    } else if (JSON.stringify(updated) !== JSON.stringify(config)) {
      changes.set(file, { data: Buffer.from(`${JSON.stringify(updated, null, 2)}\n`) });
    }
  }

  // A file the user put in place of a link is theirs and stays.
  for (const [name, target] of Object.entries(LINKS)) {
    const link = path.join(home, name);
    const targetFile = path.join(agentsDirectory, target);
    if (fs.existsSync(link) && fs.existsSync(targetFile) && isSameFile(link, targetFile)) {
      remove(link);
    }
  }

  for (const name of [...PACKAGE_FILES, VERSION_FILE, SETTINGS_FILE]) {
    remove(path.join(agentsDirectory, name));
  }

  const stateDirectory = path.join(agentsDirectory, 'state');
  if (fs.existsSync(stateDirectory)) {
    for (const entry of fs.readdirSync(stateDirectory, { withFileTypes: true })) {
      if (entry.isFile()) {
        remove(path.join(stateDirectory, entry.name));
      }
    }
  }

  return changes;
}

/** Returns the commit recorded by the last install, or `null` when none is recorded. */
function readInstalledCommit(home) {
  const file = path.join(home, '.agents', VERSION_FILE);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null;
}

function recordInstalledCommit(home, commit) {
  fs.writeFileSync(path.join(home, '.agents', VERSION_FILE), `${commit}\n`);
}

module.exports = { SETTINGS_FILE, planInstall, planUninstall, readInstalledCommit, recordInstalledCommit };
