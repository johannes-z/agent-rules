#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');
if (process.argv[2] !== 'install' || process.argv.length > 3) {
  console.error('Usage: agent-rules install');
  process.exit(1);
}
const source = path.join(__dirname,'..');
const home = os.homedir();
const root = path.join(home,'.agents');
const read = p => fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const skill = 'skills/compliance/SKILL.md';
const files = ['AGENTS.md',skill,'hooks/adapter.cjs','hooks/compliance.cjs'];
const configs = {claude:'.claude/settings.json',codex:'.codex/hooks.json',copilot:'.copilot/hooks/compliance.json'};
const links = {'.claude/CLAUDE.md':'AGENTS.md','.copilot/copilot-instructions.md':'AGENTS.md','.codex/AGENTS.md':'AGENTS.md',['.claude/'+skill]:skill};
// Earlier hand-copied installs kept the installer, test and notes in ~/.agents; the package owns them now.
const obsolete = ['.copilot/'+skill,'.codex/'+skill,'.agents/install.cjs','.agents/test.cjs','.agents/README.md'];
const backup = path.join(root,'backups',new Date().toISOString().replace(/[:.]/g,'-'));
const changes = new Map();
const linkTargets = new Map();
const win = process.platform==='win32';
const script = path.join(root,'hooks','adapter.cjs');
// Hooks need node itself, also when the installer runs under bunx.
const found = spawnSync('node',['-p','process.execPath'],{encoding:'utf8'});
if (found.status !== 0) throw Error('node not found on PATH');
const node = found.stdout.trim();
if (/["$'^\x60%!\r\n]/.test(script+node)) throw Error('Cannot safely quote command paths');
const quote = s => /^[A-Za-z0-9_:.\\/-]+$/.test(s)?s:'"'+s+'"';
const command = (agent,phase) => quote(node)+' '+quote(script)+' '+agent+' '+phase;
function plan(file,data) {
  if (fs.existsSync(file) && data!==null && fs.readFileSync(file).equals(Buffer.from(data))) return;
  if (data===null && !fs.existsSync(file)) return;
  changes.set(file,data);
}
for (const name of files) plan(path.join(root,name),fs.readFileSync(path.join(source,name)));
for (const [name,target] of Object.entries(links)) {
  const dst = path.join(home,name);
  const src = path.join(root,target);
  if (!changes.has(src) && fs.existsSync(dst) && fs.statSync(dst).ino===fs.statSync(src).ino && fs.statSync(dst).dev===fs.statSync(src).dev) continue;
  linkTargets.set(dst,src);
  changes.set(dst,fs.readFileSync(path.join(source,target)));
}
for (const name of obsolete) plan(path.join(home,name),null);
for (const [agent,name] of Object.entries(configs)) {
  const file = path.join(home,name);
  const pilot = agent==='copilot';
  const config = fs.existsSync(file)?JSON.parse(read(file)):pilot?{version:1}:{};
  const hooks = config.hooks ??= {};
  const ours = h => [h.command,h.bash,h.powershell].some(s=>s && /[\\/](require-compliance\.(py|ps1)|adapter\.cjs)(["' ]|$)/.test(s));
  for (const [phase,standard,legacy] of [['pre','PreToolUse','preToolUse'],['post','PostToolUse','postToolUse'],['stop','Stop','agentStop']]) {
    const key = pilot?legacy:standard;
    const cmd = command(agent,phase);
    const keep = hooks[key] ?? [];
    if (pilot) {
      hooks[key] = [...keep.filter(h=>!ours(h)),{type:'command',bash:win?cmd.replaceAll('\\','/'):cmd,timeoutSec:20}];
    } else {
      const groups = keep.map(group=>({...group,hooks:group.hooks.filter(h=>!ours(h))})).filter(g=>g.hooks.length);
      const shell = agent==='claude' && win ? {shell:'powershell'}:{};
      const matcher = phase==='stop'?{}:{matcher:agent==='codex'?(phase==='pre'?'^(Bash|apply_patch)$':'^apply_patch$'):(phase==='pre'?'^(Bash|PowerShell|Edit|Write|NotebookEdit|MultiEdit)$':'^(Edit|Write|NotebookEdit|MultiEdit)$')};
      hooks[key]=[...groups,{...matcher,hooks:[{type:'command',...shell,command:cmd,timeout:20}]}];
    }
  }
  plan(file,JSON.stringify(config,null,2)+'\n');
}
if (!changes.size) { console.log('Already installed and verified.'); process.exit(0); }
const manifest = [];
for (const file of changes.keys()) {
  const name = path.relative(home,file);
  if (name.startsWith('..')) throw Error('Unexpected destination');
  const exists = fs.existsSync(file);
  if (exists) {
    const dest = path.join(backup,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
    fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
    if (!fs.readFileSync(dest).equals(fs.readFileSync(file))) throw Error('Backup mismatch '+file);
  }
  manifest.push({name,exists});
}
fs.mkdirSync(backup,{recursive:true,mode:0o700});
fs.writeFileSync(path.join(backup,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
console.log('Verified backup',backup);
const installed = [];
try {
  for (const {name,exists} of manifest) {
    const file = path.join(home,name);
    const data = changes.get(file);
    if (exists!==fs.existsSync(file) || (exists && !fs.readFileSync(file).equals(fs.readFileSync(path.join(backup,name))))) throw Error('Concurrent modification '+file);
    if (data===null) { fs.unlinkSync(file); installed.push(name); continue; }
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    const tmp = file+'.'+randomUUID();
    if (linkTargets.has(file)) {
      try { fs.symlinkSync(linkTargets.get(file),tmp,'file'); }
      catch (error) {
        if (!win || error.code!=='EPERM') throw error;
        fs.linkSync(linkTargets.get(file),tmp);
      }
    } else fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
    installed.push(name);
    if (!fs.readFileSync(file).equals(Buffer.from(data))) throw Error('Installed bytes differ '+file);
    console.log('Verified',name,linkTargets.has(file)?fs.lstatSync(file).isSymbolicLink()?'symlink':'hard link':'');
  }
} catch (error) {
  for (const name of installed.reverse()) {
    const dst = path.join(home,name);
    if (fs.existsSync(dst)) fs.unlinkSync(dst);
    const original = path.join(backup,name);
    if (fs.existsSync(original)) fs.copyFileSync(original,dst,fs.constants.COPYFILE_EXCL);
  }
  throw error;
}
