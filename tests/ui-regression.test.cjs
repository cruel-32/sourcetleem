const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const node = (tag,text='') => ({tag,textContent:text,children:[],append(...items){this.children.push(...items);},prepend(...items){this.children.unshift(...items);},replaceChildren(...items){this.children=items;}});

test('empty repository and unmatched file history render without stale file variables',()=>{
  const rows=node('tbody');
  const context=vm.createContext({state:{history:[],status:{files:[]}},$:()=>rows,el:node});
  vm.runInContext(source.slice(source.indexOf('function renderHistory(){'),source.indexOf('\nasync function selectCommit')),context);
  for(const fileHistoryPath of ['', 'missing.txt']) {
    context.state.fileHistoryPath=fileHistoryPath;
    vm.runInContext('renderHistory()',context);
    assert.equal(rows.children.length,1);
    assert.equal(rows.children[0].children[0].textContent,'커밋이 없습니다.');
  }
});

test('LFS settings replace an open dialog and discard a response after cancellation',async()=>{
  for(const cancel of [false,true]) {
    const nodes={'action-dialog':{open:true},'dialog-error':{textContent:''},'dialog-fields':node('div')};
    let resolve,rendered;
    const response=new Promise(done=>{resolve=done;});
    const context=vm.createContext({state:{version:1,busy:false},settingsRequest:0,$:id=>nodes[id],api:()=>response,dialog:(...args)=>{rendered=args;},el:node,settingsNavigation:()=>{},mutate:()=>{}});
    vm.runInContext(source.slice(source.indexOf('async function lfsSettings(){'),source.indexOf('\nconst iconPaths=')),context);
    const pending=vm.runInContext('lfsSettings()',context);
    if(cancel) {nodes['action-dialog'].open=false;vm.runInContext('settingsRequest++',context);}
    resolve({available:true,version:'LFS fixture',patterns:'',status:''});
    await pending;
    if(cancel) assert.equal(rendered,undefined);
    else {assert.equal(rendered[0],'Git LFS');assert.equal(rendered[5],true);}
  }
});
