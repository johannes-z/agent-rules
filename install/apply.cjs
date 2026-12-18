'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const isWindows = process.platform === 'win32';

function backUp(home, changes, backupDirectory) {
  const manifest = [];
  for (const file of changes.keys()) {
    const name = path.relative(home, file);
    if (name.startsWith('..')) {
      throw new Error(`Unexpected destination ${file}`);
    }
    const exists = fs.existsSync(file);
    if (exists) {
      const copy = path.join(backupDirectory, name);
      fs.mkdirSync(path.dirname(copy), { recursive: true, mode: 0o700 });
      fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
      if (!fs.readFileSync(copy).equals(fs.readFileSync(file))) {
        throw new Error(`Backup mismatch ${file}`);
      }
    }
    manifest.push({ name, exists });
  }
  fs.mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(backupDirectory, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return manifest;
}

function assertUnchangedSinceBackup(file, exists, copy) {
  const changed = exists !== fs.existsSync(file) || (exists && !fs.readFileSync(file).equals(fs.readFileSync(copy)));
  if (changed) {
    throw new Error(`Concurrent modification ${file}`);
  }
}

function link(target, file) {
  try {
    fs.symlinkSync(target, file, 'file');
  } catch (error) {
    // Windows allows symlinks only with Developer Mode or elevation; a hard link needs neither.
    if (!isWindows || error.code !== 'EPERM') {
      throw error;
    }
    fs.linkSync(target, file);
  }
}

function applyChange(file, { data, linkTarget }) {
  if (data === null) {
    fs.unlinkSync(file);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}`;
  if (linkTarget) {
    link(linkTarget, temporary);
  } else {
    fs.writeFileSync(temporary, data, { flag: 'wx', mode: 0o600 });
  }
  fs.renameSync(temporary, file);

  if (!fs.readFileSync(file).equals(data)) {
    throw new Error(`Installed bytes differ ${file}`);
  }
}

function describe(file, linkTarget) {
  if (!linkTarget) {
    return '';
  }
  return fs.lstatSync(file).isSymbolicLink() ? 'symlink' : 'hard link';
}

function restore(home, names, backupDirectory) {
  for (const name of [...names].reverse()) {
    const file = path.join(home, name);
    fs.rmSync(file, { force: true });
    const copy = path.join(backupDirectory, name);
    if (fs.existsSync(copy)) {
      fs.copyFileSync(copy, file, fs.constants.COPYFILE_EXCL);
    }
  }
}

/** Backs up every file in `changes`, applies them, and restores the backups if any step fails. */
function applyChanges(home, changes, backupDirectory) {
  const manifest = backUp(home, changes, backupDirectory);
  console.log('Verified backup', backupDirectory);

  const applied = [];
  try {
    for (const { name, exists } of manifest) {
      const file = path.join(home, name);
      const change = changes.get(file);
      assertUnchangedSinceBackup(file, exists, path.join(backupDirectory, name));
      applyChange(file, change);
      applied.push(name);
      if (change.data === null) {
        console.log('Removed', name);
      } else {
        console.log('Verified', name, describe(file, change.linkTarget));
      }
    }
  } catch (error) {
    restore(home, applied, backupDirectory);
    throw error;
  }
}

/** Removes each directory under `home` that exists and is empty. */
function removeEmptyDirectories(home, names) {
  for (const name of names) {
    const directory = path.join(home, name);
    if (fs.existsSync(directory) && fs.readdirSync(directory).length === 0) {
      fs.rmdirSync(directory);
    }
  }
}

module.exports = { applyChanges, removeEmptyDirectories };
