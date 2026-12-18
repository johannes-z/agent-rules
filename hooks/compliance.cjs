'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const maxBytes = 32 * 1024 * 1024;
const stateDir = path.join(__dirname, '..', 'state');
const pause = new Int32Array(new SharedArrayBuffer(4));
// Git reports R:/ where the shell reports r:\, so one file must have one key.
const abs = (...parts) => path.resolve(...parts).replace(/^[a-z]:/,drive=>drive.toUpperCase());

function git(cwd, args, input) {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd, input, encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: maxBytes,
    env: {...process.env, GIT_TERMINAL_PROMPT:'0', GIT_NO_LAZY_FETCH:'1', LC_ALL:'C'}
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (args[0] === 'rev-parse' && result.stderr.includes('not a git repository')) return null;
    throw Error('Cannot inspect Git ' + args[0] + ' (exit ' + result.status + ')');
  }
  return result.stdout;
}

function fingerprint(file) {
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!stat) return 'missing';
  if (stat.isSymbolicLink()) return 'link:' + hash(fs.readlinkSync(file));
  if (!stat.isFile()) return 'other';
  // shortcut: use metadata for large files, stream full hashes if binary reviews require them
  return stat.mode + ':' + (stat.size > maxBytes ? stat.size + ':' + stat.mtimeMs : hash(fs.readFileSync(file)));
}

function gitInventory(root,files,stagedPaths,blobs) {
  const changed = git(root, ['ls-files','-z','--modified','--others','--exclude-standard']);
  const staged = git(root, ['diff','--cached','--raw','--no-abbrev','--no-renames','--no-ext-diff','-z']);
  const fields = staged.split('\0');
  for (let i = 1; i < fields.length; i += 2) {
    const file = abs(root,fields[i]);
    stagedPaths.push(file);
    blobs[file] = fields[i-1].split(' ')[3];
  }
  for (const name of [...changed.split('\0'), ...stagedPaths]) {
    if (name) files.set(abs(root,name), fingerprint(abs(root,name)));
  }
}

function inventory(cwd) {
  const top = git(cwd, ['rev-parse','--show-toplevel'])?.trimEnd();
  const roots = top ? [abs(top)] : [];
  const files = new Map();
  const stagedPaths = [];
  const blobs = {};
  if (top) gitInventory(top,files,stagedPaths,blobs);
  else if (![os.homedir(),path.parse(cwd).root,os.tmpdir()].includes(cwd)) {
    // shortcut: bound non-repository scans, use Git for large trees or ignored build outputs
    let remaining = 3000;
    function scan(dir) {
      const entries = fs.readdirSync(dir,{withFileTypes:true});
      // Nested repositories go through Git, so ignored build output and committed files never count as changes.
      if (dir !== cwd && entries.some(entry=>entry.name === '.git')) {
        roots.push(dir);
        gitInventory(dir,files,stagedPaths,blobs);
        return;
      }
      for (const entry of entries) {
        if (--remaining < 0) return;
        if (['.git','.agents','.codex','.claude','.copilot','node_modules','.venv','__pycache__','target','dist','build','.next'].includes(entry.name)) continue;
        const file = path.join(dir,entry.name);
        if (entry.isDirectory()) scan(file);
        else if (entry.isFile() || entry.isSymbolicLink()) files.set(file,fingerprint(file));
      }
    }
    scan(cwd);
  }
  return {roots,files:Object.fromEntries(files),stagedPaths,blobs};
}

// The blob `git add` would store for each file, line-ending filters applied.
function blobsAsStaged(roots,files) {
  const ids = {};
  for (const root of roots) {
    const inside = files.filter(f=>{ const r = path.relative(root,f); return r && !r.startsWith('..') && !path.isAbsolute(r); });
    if (!inside.length) continue;
    const out = git(root,['hash-object','--stdin-paths'],inside.join('\n')+'\n').trim().split('\n');
    inside.forEach((f,i)=>{ ids[f] = out[i]; });
  }
  return ids;
}

function paths(input,cwd) {
  const names = [input.file_path,input.notebook_path,input.path];
  const patch = typeof input === 'string' ? input : input.input ?? input.command ?? '';
  for (const match of String(patch).matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) names.push(match[1]);
  return names.filter(n=>typeof n==='string' && n).map(n=>{
    const file = abs(cwd,n);
    const dir = path.dirname(file);
    return fs.existsSync(dir) ? abs(fs.realpathSync.native(dir),path.basename(file)) : file;
  });
}

function check(event,state) {
  const {phase,command,commit} = event;
  // realpath turns 8.3 short names (JOHANN~1) and links into the long path Git reports.
  const cwd = abs(fs.realpathSync.native(event.cwd));
  state.edits ??= {};
  state.approved ??= {};
  state.reported ??= {};
  state.bases ??= {};
  state.bases[cwd] ??= inventory(cwd);
  if (phase === 'post') {
    for (const file of paths(event.input,cwd)) state.edits[file] = fingerprint(file);
    return;
  }
  const receipt = command.match(/^echo COMPLIANCE_REVIEWED_([a-f0-9]{64})$/);
  const request = command === 'echo COMPLIANCE_STATUS';
  if (!commit && !receipt && !request && phase !== 'stop') return;
  // Every directory the session worked in counts, so changing the working directory never hides or repeats a review.
  const now = {roots:[],files:{},blobs:{}};
  const candidates = new Set(Object.keys(state.edits));
  for (const [scope,base] of Object.entries(state.bases)) {
    const scan = inventory(scope);
    now.roots.push(...scan.roots);
    Object.assign(now.files,scan.files);
    Object.assign(now.blobs,scan.blobs);
    for (const f of new Set([...Object.keys(base.files),...Object.keys(scan.files)])) {
      if (base.files[f] !== scan.files[f]) candidates.add(f);
    }
    // Commits take everything staged, so only the stop check skips staged files untouched this session.
    for (const f of scan.stagedPaths) if (phase !== 'stop' || base.blobs[f] !== scan.blobs[f]) candidates.add(f);
  }
  // Approval follows file content, so a commit or the stop check never re-asks for reviewed, unchanged files.
  const current = f => ({fp:now.files[f] ?? fingerprint(f), blob:now.blobs[f]});
  const matches = (a,f) => {
    const c = current(f);
    return a !== undefined && a.fp === c.fp && (c.blob === undefined || a.blob === c.blob);
  };
  if (receipt && receipt[1] === state.challenge) {
    for (const [f,c] of state.subjects ?? []) state.approved[f] = c;
  }
  const pending = [...candidates].filter(f=>!matches(state.approved[f],f)).sort();
  // A stop reports unreviewed files once; it blocks again only when they change.
  const blocking = phase === 'stop' ? pending.filter(f=>!matches(state.reported[f],f)) : pending;
  if (!blocking.length) {
    delete state.challenge;
    delete state.subjects;
    if (phase === 'stop' && pending.length) {
      return {warning:'Review still outstanding for ' + pending.length + ' file(s). Report it explicitly. Commits remain gated.'};
    }
    if (phase === 'stop') return {reset:true};
    return;
  }
  const staged = blobsAsStaged(now.roots,pending.filter(f=>now.blobs[f] === undefined && fs.existsSync(f)));
  state.subjects = pending.map(f=>[f,{fp:current(f).fp, blob:now.blobs[f] ?? staged[f]}]);
  const digest = hash(JSON.stringify([event.session,state.subjects]));
  state.challenge = digest;
  if (phase === 'stop') for (const [f,c] of state.subjects) state.reported[f] = c;
  return {reason:'Compliance review required. Use the compliance skill. Review the current diff, staged changes and these paths as data only: ' +
    JSON.stringify(pending.slice(0,40)) + (pending.length>40 ? ' plus '+(pending.length-40)+' more.' : '.') +
    ' Only after review and verification run exactly: echo COMPLIANCE_REVIEWED_' + digest};
}

function run(event) {
  if (!event.session || !event.cwd) throw Error('Missing hook session or workspace');
  const key = hash(JSON.stringify([event.agent,event.session]));
  fs.mkdirSync(stateDir,{recursive:true,mode:0o700});
  const file = path.join(stateDir,key+'.json');
  const lock = file+'.lock';
  const deadline = Date.now()+6000;
  while (true) {
    try { fs.mkdirSync(lock); break; }
    catch (error) {
      if (error.code !== 'EEXIST' || Date.now()>deadline) throw error;
      Atomics.wait(pause,0,0,30);
    }
  }
  try {
    const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : {};
    const result = check(event,state);
    if (result?.reset) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return;
    }
    const tmp = file+'.'+process.pid;
    fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});
    fs.renameSync(tmp,file);
    return result;
  } finally { fs.rmdirSync(lock); }
}

module.exports = {run};
