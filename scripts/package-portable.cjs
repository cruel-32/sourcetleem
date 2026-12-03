'use strict';
// Electron's Node mode must copy ASAR archives as ordinary files.
process.noAsar = true;
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname,'..');

async function main() {
  const output = path.join(root,'dist','SourceTleem');
  try { await fs.access(output); if(!process.argv.includes('--replace')) throw new Error('dist/SourceTleem already exists. Pass --replace to rebuild the generated portable package.'); await fs.rm(output,{recursive:true,force:true}); }
  catch(error) { if(error.code !== 'ENOENT') throw error; }
  const runtime = path.join(root,'node_modules','electron','dist');
  await fs.access(path.join(runtime,'electron.exe'));
  await fs.mkdir(path.dirname(output),{recursive:true});
  await fs.cp(runtime,output,{recursive:true});
  const exePath = path.join(output,'SourceTleem.exe');
  await fs.rename(path.join(output,'electron.exe'), exePath);
  const icoPath = path.join(root,'electron','icon.ico');
  const embedScript = path.join(root,'scripts','embed-exe-icon.ps1');
  try {
    await fs.access(icoPath);
    await fs.access(embedScript);
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', embedScript, '-ExePath', exePath, '-IcoPath', icoPath], { stdio: 'inherit', windowsHide: true });
  } catch (err) {
    console.warn('Warning: could not embed EXE icon:', err.message);
  }
  const app = path.join(output,'resources','app');
  await fs.mkdir(app,{recursive:true});
  for(const name of ['src','public','electron']) await fs.cp(path.join(root,name),path.join(app,name),{recursive:true});
  const pkg = JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
  delete pkg.scripts; delete pkg.devDependencies;
  pkg.dependencies = { express: pkg.dependencies.express };
  await fs.writeFile(path.join(app,'package.json'),JSON.stringify(pkg,null,2));
  const copied = new Set();
  async function dependency(name, from) {
    const manifest = require.resolve(name+'/package.json',{paths:[from]});
    const source = path.dirname(manifest);
    if(copied.has(source))return;
    copied.add(source);
    const data = JSON.parse(await fs.readFile(manifest,'utf8'));
    // Preserve nested dependency placement when npm installed multiple versions.
    const relative = path.relative(path.join(root,'node_modules'),source);
    if(relative.startsWith('..') || path.isAbsolute(relative))throw new Error('Dependency resolved outside local node_modules: '+name);
    await fs.cp(source,path.join(app,'node_modules',relative),{recursive:true});
    for(const child of Object.keys(data.dependencies||{}))await dependency(child,source);
  }
  await dependency('express',root);
  for(const document of ['README.md','RECONSTRUCTION.md','GUI-PARITY.md']) await fs.copyFile(path.join(root,document),path.join(output,document));
  await fs.writeFile(path.join(output,'START-HERE.txt'),'Run SourceTleem.exe. Git for Windows must be installed and available on PATH.\r\nSourceTleem (소스틀림) is an independent SourceTree parody; it is not an official Atlassian product.\r\n');
  console.log(output);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
