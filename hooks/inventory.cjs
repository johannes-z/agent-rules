'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { absolutePath, git, repositoryRoot } = require('./git.cjs');

const MAX_HASHED_BYTES = 32 * 1024 * 1024;
// shortcut: folder scans outside a repository stop after this many entries, use Git for large trees
const MAX_SCAN_ENTRIES = 3000;
const SKIPPED_DIRECTORIES = new Set([
  '.git',
  '.agents',
  '.codex',
  '.claude',
  '.copilot',
  'node_modules',
  '.venv',
  '__pycache__',
  'target',
  'dist',
  'build',
  '.next',
]);
const UNSCANNED_FOLDERS = [os.homedir(), os.tmpdir()].map((folder) => absolutePath(folder));

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

function fingerprint(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return 'missing';
  }
  if (stat.isSymbolicLink()) {
    return `link:${sha256(fs.readlinkSync(file))}`;
  }
  if (!stat.isFile()) {
    return 'other';
  }
  // shortcut: large files are compared by metadata, stream full hashes if binary reviews require them
  if (stat.size > MAX_HASHED_BYTES) {
    return `${stat.mode}:${stat.size}:${stat.mtimeMs}`;
  }
  return `${stat.mode}:${sha256(fs.readFileSync(file))}`;
}

function addRepository(root, inventory) {
  inventory.roots.push(root);
  const changed = git(root, ['ls-files', '-z', '--modified', '--others', '--exclude-standard']);
  const staged = git(root, ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '-z']);

  // `diff --raw -z` alternates ":<modes> <old blob> <new blob> <status>" and the path.
  const fields = staged.split('\0');
  for (let index = 1; index < fields.length; index += 2) {
    const file = absolutePath(root, fields[index]);
    inventory.stagedPaths.push(file);
    inventory.blobs[file] = fields[index - 1].split(' ')[3];
  }

  for (const name of changed.split('\0').filter(Boolean)) {
    const file = absolutePath(root, name);
    inventory.files[file] = fingerprint(file);
  }
  for (const file of inventory.stagedPaths) {
    inventory.files[file] = fingerprint(file);
  }
}

function addFolder(folder, inventory) {
  let remaining = MAX_SCAN_ENTRIES;

  const scan = (directory) => {
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    // Nested repositories go through Git, so ignored build output and committed files never count as changes.
    if (directory !== folder && entries.some((entry) => entry.name === '.git')) {
      addRepository(directory, inventory);
      return;
    }
    for (const entry of entries) {
      remaining -= 1;
      if (remaining < 0) {
        return;
      }
      if (SKIPPED_DIRECTORIES.has(entry.name)) {
        continue;
      }
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        scan(file);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        inventory.files[file] = fingerprint(file);
      }
    }
  };

  scan(folder);
}

/** Changed files in `directory`: through Git inside a repository, by a bounded folder scan outside one. */
function takeInventory(directory) {
  const inventory = { roots: [], files: {}, stagedPaths: [], blobs: {} };
  const root = repositoryRoot(directory);
  const isDriveRoot = path.parse(directory).root === directory;
  if (root) {
    addRepository(root, inventory);
  } else if (!isDriveRoot && !UNSCANNED_FOLDERS.includes(directory)) {
    addFolder(directory, inventory);
  }
  return inventory;
}

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** The blob `git add` would store for each file, with line-ending filters applied. */
function blobsAsStaged(roots, files) {
  const blobs = {};
  for (const root of roots) {
    const inside = files.filter((file) => isInside(root, file));
    if (inside.length === 0) {
      continue;
    }
    const ids = git(root, ['hash-object', '--stdin-paths'], `${inside.join('\n')}\n`).trim().split('\n');
    inside.forEach((file, index) => {
      blobs[file] = ids[index];
    });
  }
  return blobs;
}

module.exports = { blobsAsStaged, fingerprint, takeInventory };
