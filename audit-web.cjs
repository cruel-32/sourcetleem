const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const vm = require('vm');
const { createApp } = require('./src/app');
async function main() {
  const root = fs.mkdtempSync(path.join(process.cwd(), 'audit-web-'));
  const git = (...args) => cp.execFileSync('git', args, {cwd:root, encoding:'utf8', windowsHide:true}).trim();
  git('init'); git('config','user.name','Audit'); git('config','user.email','audit@example.test');
  fs.writeFileSync(path.join(root,'file.txt'),'audit'); git('add','.');
  const payload = '<img src=x onerror="window.auditXss=1">';
  git('commit','-m',payload);
  const server = createApp().listen(0);
  await new Promise(resolve=>server.once('listening',resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const log = await (await fetch(`${base}/api/log?repo=${encodeURIComponent(root)}`)).json();
    const elements = new Map();
    const element = key => { if(!elements.has(key)) elements.set(key,{innerHTML:'',value:root,addEventListener(){}}); return elements.get(key); };
    const context = {document:{getElementById:element,querySelector:element},fetch:async()=>({json:async()=>log})};
    vm.createContext(context); vm.runInContext(fs.readFileSync('public/app.js','utf8'),context);
    await context.refreshLog();
    console.log(JSON.stringify({bind:server.address().address, unauthenticatedRead:log.ok, rawHtmlInjected:element('#log-table tbody').innerHTML.includes(payload)}));
    const branch = await (await fetch(`${base}/api/branch`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({repo:root,name:'unauthenticated-audit'})})).json();
    console.log(JSON.stringify({unauthenticatedMutation:branch.ok, actualBranches:git('branch','--list'),fixture:root}));
  } finally {server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
