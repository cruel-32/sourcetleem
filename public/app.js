'use strict';
const $ = id => document.getElementById(id);
let drafts = new Map();
try{drafts=new Map(JSON.parse(localStorage.getItem('sourcetree-node.drafts')||'[]'));}catch{}
function saveDraft(){if(!state.repo)return;drafts.set(state.repo,{message:$('commit-message').value,amend:$('amend').checked,pushImmediately:!!$('push-immediately')?.checked,options:state.commitOptions||{}});try{localStorage.setItem('sourcetree-node.drafts',JSON.stringify([...drafts]));}catch{}}
function pathsFor(files){return [...new Set(files.flatMap(file=>[file.originalPath,file.path].filter(Boolean)))];}
const state = {token:'',repo:'',view:'status',status:{files:[]},branches:[],remotes:[],tags:[],stashes:[],history:[],ref:'',commit:null,selection:null,busy:false,version:0};
let bookmarks=[];
try { bookmarks=JSON.parse(localStorage.getItem('sourcetree-node.repositories')||'[]').filter(x=>typeof x==='string'); } catch {}
function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
function button(text,action,cls){const node=el('button',text,cls);node.type='button';node.addEventListener('click',action);return node;}
function notice(error){$('notice').textContent=error.message||String(error);$('notice').hidden=false;}
$('notice').onclick=()=>{$('notice').hidden=true;};
async function api(endpoint,data,method='GET') {const params={repo:state.repo,...data};const url=new URL('/api/'+endpoint,location.origin);if(method==='GET')for(const [key,value]of Object.entries(params))if(value!==undefined&&value!=='')url.searchParams.set(key,String(value));const response=await fetch(url,{method,headers:{'X-App-Token':state.token,...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(params)}:{})});const body=await response.json();if(!response.ok||body.ok===false)throw new Error(body.error||`HTTP ${response.status}`);return body.result??body;}
const repoCache = new Map();
async function run(label,action){if(state.busy)return;state.busy=true;document.body.classList.add('busy');$('status-message').textContent=label+'…';document.querySelectorAll('.toolbar button,#commit-submit,#stage-all,#unstage-all').forEach(x=>x.disabled=true);try{await action();$('status-message').textContent=label+' 완료';}catch(error){$('status-message').textContent=label+' 실패';notice(error);}finally{state.busy=false;document.body.classList.remove('busy');updateEnabled();}}
async function runSoft(label,action){$('status-message').textContent=label+'…';try{await action();if(!state.busy)$('status-message').textContent='준비';}catch(error){$('status-message').textContent=label+' 실패';notice(error);}}
function snapshotRepo(){if(!state.repo)return;repoCache.set(state.repo,{status:state.status,branches:state.branches,remotes:state.remotes,tags:state.tags,stashes:state.stashes,config:state.config,recentMessages:state.recentMessages,history:state.history,view:state.view});}
function updateEnabled(){document.querySelectorAll('.toolbar button').forEach(x=>x.disabled=!state.repo||state.busy);$('stage-all').disabled=!state.repo||state.busy;$('unstage-all').disabled=!state.repo||state.busy;$('commit-submit').disabled=!state.repo||state.busy;}
function placeholder(target,text){target.replaceChildren(el('div',text,'placeholder'));}
function renderTabs(){
  $('tabs').replaceChildren();
  for(const repo of bookmarks){
    const tab=el('div',undefined,'tab-wrap'+(repo===state.repo?' active':''));
    const open=button(repo.split(/[\\/]/).filter(Boolean).pop(),()=>void runSoft('저장소 전환',()=>openRepo(repo)),'tab');open.title=repo;open.prepend(icon('branch'));
    const close=button('×',()=>closeBookmark(repo),'tab-close');close.title='목록에서 제거 (저장소 파일은 유지)';close.setAttribute('aria-label','저장소 탭 닫기');tab.append(open,close);$('tabs').append(tab);
  }
}
async function openRepo(repo){saveDraft();snapshotRepo();const cached=repoCache.get(repo);const version=++state.version;state.repo=repo;state.selection=null;state.commit=null;state.ref='';state.fileHistoryPath='';const draft=drafts.get(repo);$('commit-message').value=draft?.message||'';$('amend').checked=draft?.amend||false;if($('push-immediately'))$('push-immediately').checked=!!draft?.pushImmediately;state.commitOptions=draft?.options||{};if(!bookmarks.includes(repo))bookmarks=[...bookmarks,repo].slice(-15);try{localStorage.setItem('sourcetree-node.repositories',JSON.stringify(bookmarks));localStorage.setItem('sourcetleem.lastRepo',repo);}catch{}renderTabs();$('repo-path').textContent=repo;$('repo-path').title=repo;$('empty').hidden=true;updateEnabled();if(cached){state.status=cached.status||{files:[]};state.branches=cached.branches||[];state.remotes=cached.remotes||[];state.tags=cached.tags||[];state.stashes=cached.stashes||[];state.config=cached.config||{};state.recentMessages=cached.recentMessages||[];state.history=cached.history||[];showView(cached.view||'status');renderRecentMessages();renderStatus();renderSidebar();renderRemoteManagement();decorateSidebar();renderOperation();$('identity').textContent=[state.config.name,state.config.email].filter(Boolean).join(' · ')||'작성자 설정이 필요합니다';if(state.view==='history')renderHistory();}else{showView('status');}const result=await api('open',{repo},'POST');if(version!==state.version)return;const canonical=result.repo||repo;if(canonical!==state.repo){state.repo=canonical;bookmarks=bookmarks.map(x=>x===repo?canonical:x);try{localStorage.setItem('sourcetree-node.repositories',JSON.stringify(bookmarks));localStorage.setItem('sourcetleem.lastRepo',canonical);}catch{}renderTabs();$('repo-path').textContent=canonical;$('repo-path').title=canonical;}await refresh();}
async function refresh(){if(!state.repo)return;const version=state.version;const results=await Promise.all(['status','branches','remotes','tags','stashes','config','recent-messages'].map(x=>api(x).catch(err=>x==='recent-messages'?[]:Promise.reject(err))));if(version!==state.version)return;[state.status,state.branches,state.remotes,state.tags,state.stashes,state.config,state.recentMessages]=results;if(state.status.mergeMessage&&!$('commit-message').value.trim()){$('commit-message').value=state.status.mergeMessage;saveDraft();}renderRecentMessages();renderStatus();renderSidebar();renderRemoteManagement();decorateSidebar();renderOperation();$('identity').textContent=[state.config.name,state.config.email].filter(Boolean).join(' · ')||'작성자 설정이 필요합니다';snapshotRepo();if(state.view==='history')await loadHistory();}
function renderRecentMessages(){const select=$('recent-messages');if(!select)return;select.replaceChildren(el('option','최근 커밋 메시지…'));select.firstChild.value='';for(const msg of state.recentMessages||[]){const firstLine=msg.split(/\r?\n/)[0];const option=el('option',firstLine.length>70?firstLine.slice(0,70)+'…':firstLine);option.value=msg;select.append(option);}}
async function showBlame(filePath,ref){if(state.busy)return;const text=await api('blame',{path:filePath,...(ref?{ref}:{})});dialog('주석 (Blame) · '+filePath,ref?`커밋 ${ref.slice(0,8)} 기준`:'현재 브랜치 기준',[],()=>{},'닫기',true);const pre=el('pre',text||'주석 정보가 없습니다.','blame-output');$('dialog-fields').append(pre);}
function showView(view){state.view=view;$('status-view').hidden=!state.repo||view!=='status';$('history-view').hidden=!state.repo||view!=='history';if($('search-view'))$('search-view').hidden=!state.repo||view!=='search';document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('selected',x.dataset.view===view));}
function staged(file){return !!file.index&&![' ','?','.'].includes(file.index);}
function unstaged(file){return !!file.worktree&&![' ','.'].includes(file.worktree);}
function renderStatus(){const status=state.status;const files=status.files||[];const fileFilter=($('file-filter')?.value||'').toLowerCase();const visibleFiles=files.filter(file=>file.path.toLowerCase().includes(fileFilter)&&($('file-mode')?.value!=='tracked'||file.worktree!=='?')&&($('file-mode')?.value!=='conflicts'||file.conflicted));const stagedFiles=visibleFiles.filter(staged);const working=visibleFiles.filter(unstaged).filter(x=>$('show-untracked').checked||x.worktree!=='?');$('change-count').textContent=files.length||'';$('branch-summary').textContent=(status.branch||'분리된 HEAD')+(status.unborn?' · 첫 커밋 전':'')+`  ↑ ${status.ahead||0}  ↓ ${status.behind||0}`;$('staged-count').textContent=`(${stagedFiles.length})`;$('unstaged-count').textContent=`(${working.length})`;renderFiles('staged-files',stagedFiles,true);renderFiles('unstaged-files',working,false);if(state.selection){const file=files.find(x=>x.path===state.selection.path);if(!file||(state.selection.staged?!staged(file):!unstaged(file))){state.selection=null;$('diff-title').textContent='변경 내용';placeholder($('working-diff'),'파일을 선택하면 변경 내용을 표시합니다.');}else void showDiff(state.selection.path,state.selection.staged).catch(notice);}else placeholder($('working-diff'),'파일을 선택하면 변경 내용을 표시합니다.');}
function renderFiles(id,files,isStaged){const target=$(id);target.replaceChildren();if(!files.length){placeholder(target,'변경된 파일이 없습니다.');return;}for(const file of files){const row=el('div',undefined,'file-row');row.tabIndex=0;const checkbox=el('input');checkbox.type='checkbox';checkbox.className='file-select';checkbox.value=file.path;checkbox.setAttribute('aria-label',file.path+' 선택');checkbox.onclick=event=>event.stopPropagation();row.append(checkbox);const code=file.conflicted?'!':isStaged?file.index:file.worktree;row.append(el('span',code==='?'?'U':code,'status-badge '+(file.conflicted?'conflict':code==='?'?'U':code)),el('span',file.path,'file-name'));row.title=file.originalPath?`${file.originalPath} → ${file.path}`:file.path;const select=()=>void showDiff(file.path,isStaged).catch(notice);row.onclick=select;row.onkeydown=e=>{if(e.key==='Enter')select();};if(state.selection?.path===file.path&&state.selection.staged===isStaged)row.classList.add('selected');row.append(button(isStaged?'−':'+',e=>{e.stopPropagation();void run(isStaged?'스테이지 내리기':'스테이지 올리기',()=>mutate(isStaged?'unstage':'stage',{paths:pathsFor([file])}));}));if(!isStaged&&file.worktree!=='?')row.append(button('폐기',e=>{e.stopPropagation();confirmAction('변경 폐기',`${file.path}\n추적 중인 파일의 커밋하지 않은 작업 디렉터리 변경을 폐기합니다. 이 변경은 복구할 수 없습니다.`,()=>mutate('discard',{paths:[file.path]}));}));if(file.worktree!=='?'){row.append(button(file.conflicted?'외부 병합':'외부 diff',event=>{event.stopPropagation();void api('open-tool',{kind:file.conflicted?'merge':'diff',path:file.path,staged:isStaged},'POST').catch(notice);}));row.append(button('주석',event=>{event.stopPropagation();void showBlame(file.path).catch(notice);}));row.append(button('기록',event=>{event.stopPropagation();showFileHistory(file.path);}));}if(file.conflicted&&!isStaged)row.append(button('충돌 해결',event=>{event.stopPropagation();resolveConflictDialog(file);}));target.append(row);}}
async function showDiff(path,isStaged){state.selection={path,staged:isStaged};const selection=state.selection;const version=state.version;$('diff-title').textContent=path+(isStaged?' · 스테이지':' · 작업 디렉터리');const diff=await api('diff',{path,staged:isStaged});if(version!==state.version||selection!==state.selection)return;renderDiff($('working-diff'),diff);document.querySelectorAll('#staged-files .file-row,#unstaged-files .file-row').forEach(row=>row.classList.toggle('selected',row.querySelector('.file-name')?.textContent===path&&row.parentElement.id===(isStaged?'staged-files':'unstaged-files')));}
function renderDiff(target,text){target.replaceChildren();if(!text){placeholder(target,'표시할 텍스트 변경이 없습니다. 바이너리 파일 또는 파일 모드 변경일 수 있습니다.');return;}let oldLine=0,newLine=0;const fragment=document.createDocumentFragment();for(const line of String(text).split('\n')){let cls='',old='',next='';const hunk=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);if(hunk){oldLine=Number(hunk[1]);newLine=Number(hunk[2]);cls='hunk';}else if(line.startsWith('+++')||line.startsWith('---')||line.startsWith('diff ')||line.startsWith('index ')||line.startsWith('Binary')||line.startsWith('new file')||line.startsWith('deleted file'))cls='meta';else if(line.startsWith('+')){cls='addition';next=newLine++;}else if(line.startsWith('-')){cls='deletion';old=oldLine++;}else if(line.startsWith(' ')){old=oldLine++;next=newLine++;}const row=el('div',undefined,'diff-line '+cls);row.append(el('span',old,'line-number'),el('span',next,'line-number'),document.createTextNode(line));fragment.append(row);}target.append(fragment);}
function renderSidebar(){const target=$('sidebar-sections');target.replaceChildren();const section=(title,items,action)=>{target.append(el('h3',title));if(!items.length)target.append(el('div','없음','placeholder'));for(const item of items){const node=button(item.label,()=>action(item),'tree-item'+(item.active?' active':''));node.title=item.label;target.append(node);}};section('브랜치',state.branches.filter(x=>!x.remote).map(x=>({...x,label:(x.current?'● ':'⑂ ')+x.name,active:x.current})),item=>branchDialog(item));section('원격',state.branches.filter(x=>x.remote).map(x=>({...x,label:'⑂ '+x.name})),item=>{state.ref=item.name;state.fileHistoryPath='';showView('history');void runSoft('기록 읽기',loadHistory);});section('태그',state.tags.map(x=>({name:typeof x==='string'?x:x.name,label:'◇ '+(typeof x==='string'?x:x.name)})),item=>{state.ref=item.name;state.fileHistoryPath='';showView('history');void runSoft('기록 읽기',loadHistory);});section('스태시',state.stashes.map(x=>({...x,label:'▣ '+x.message})),item=>stashDialog(item));}
async function loadHistory(append=false){const version=state.version;const request={ref:state.ref,path:state.fileHistoryPath,search:$('history-search').value,append};state.historyRequest=request;const rows=await api(state.fileHistoryPath?'file-history':'history',{limit:200,skip:append?state.history.length:0,path:state.fileHistoryPath,search:$('history-search').value,ref:state.ref});if(version!==state.version||state.historyRequest!==request||state.ref!==request.ref||state.fileHistoryPath!==request.path||$('history-search').value!==request.search)return;const page=state.fileHistoryPath&&$('history-search').value?rows.filter(commit=>commit.subject.toLowerCase().includes($('history-search').value.toLowerCase())):rows;state.history=append?[...state.history,...page]:page;$('history-more').hidden=!!state.fileHistoryPath||rows.length<200;$('history-title').textContent=state.fileHistoryPath?'파일 기록 · '+state.fileHistoryPath:state.ref?'기록 · '+state.ref:'기록';renderHistory();if(state.commit){const commit=state.history.find(x=>x.oid===state.commit.oid);if(commit)await selectCommit(commit);else clearCommit();}}
function clearCommit(){state.commit=null;$('commit-subject').textContent='커밋을 선택하세요';$('commit-info').textContent='';$('commit-commands').hidden=true;$('commit-files').replaceChildren();placeholder($('commit-diff'),'커밋에 포함된 파일의 변경 내용을 확인하세요.');}
function svgNode(tag,attrs){const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));return node;}
function renderHistory(){const target=$('history-rows');target.replaceChildren();let lanes=[];if(!state.fileHistoryPath&&state.status.files.length){const working=el('tr',undefined,'working-copy-row');working.tabIndex=0;working.append(el('td',''),el('td','커밋하지 않은 변경'),el('td',''),el('td',''),el('td',''));working.onclick=()=>showView('status');working.onkeydown=event=>{if(event.key==='Enter')working.click();};target.append(working);}for(const commit of state.history){let lane=lanes.indexOf(commit.oid);if(lane<0){lane=lanes.length;lanes.push(commit.oid);}const before=[...lanes];lanes.splice(lane,1);for(const [i,parent]of (commit.parents||[]).entries())if(!lanes.includes(parent))lanes.splice(Math.min(lane+i,lanes.length),0,parent);const svg=svgNode('svg',{viewBox:'0 0 100 28',width:100,height:28,class:'graph','aria-label':`${(commit.parents||[]).length}개 부모 커밋`});const x=i=>12+Math.min(i,6)*12;before.forEach((oid,i)=>{if(i===lane)return;const end=lanes.indexOf(oid);svg.append(svgNode('path',{d:`M ${x(i)} 0 L ${x(i)} 14 L ${x(end)} 28`,class:'graph-line'}));});svg.append(svgNode('path',{d:`M ${x(lane)} 0 L ${x(lane)} 14`,class:'graph-line'}));for(const parent of commit.parents||[])svg.append(svgNode('path',{d:`M ${x(lane)} 14 L ${x(lanes.indexOf(parent))} 28`,class:'graph-line'}));svg.append(svgNode('circle',{cx:x(lane),cy:14,r:4,class:'graph-dot'}));const row=el('tr');row.tabIndex=0;row.dataset.oid=commit.oid;const graphCell=el('td');graphCell.append(svg);const subject=el('td');const refs=Array.isArray(commit.refs)?commit.refs:String(commit.refs||'').split(',').map(x=>x.trim()).filter(Boolean);for(const ref of refs)subject.append(el('span',ref,'ref-badge'));subject.append(document.createTextNode(commit.subject));subject.title=commit.subject;const date=new Date(commit.date);row.append(graphCell,subject,el('td',commit.oid.slice(0,8)),el('td',commit.author),el('td',Number.isNaN(date.getTime())?commit.date:date.toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})));row.onclick=()=>void selectCommit(commit).catch(notice);row.onkeydown=e=>{if(e.key==='Enter')row.click();};target.append(row);}if(!state.history.length){const row=el('tr'),cell=el('td','커밋이 없습니다.','placeholder');cell.colSpan=5;row.append(cell);target.append(row);}}
async function selectCommit(commit){state.commit=commit;const version=state.version;$('commit-subject').textContent=commit.subject;$('commit-info').textContent=`${commit.oid} · ${commit.author} <${commit.email||''}> · ${commit.date}`;$('commit-commands').hidden=false;document.querySelectorAll('#history-rows tr').forEach(x=>x.classList.toggle('selected',x.dataset.oid===commit.oid));const files=await api('commit-files',{commit:commit.oid});if(version!==state.version||state.commit!==commit)return;$('commit-files').replaceChildren();placeholder($('commit-diff'),'파일을 선택하세요.');for(const file of files){const row=el('div',undefined,'file-row');row.tabIndex=0;row.append(el('span',file.status,'status-badge '+file.status),el('span',file.path,'file-name'));row.title=file.path;row.onclick=()=>void(async()=>{const selectedFile={commit,path:file.path};state.commitFile=selectedFile;const diff=await api('diff',{path:file.path,commit:commit.oid});if(state.commit!==commit||state.commitFile!==selectedFile)return;renderDiff($('commit-diff'),diff);$('commit-files').querySelectorAll('.file-row').forEach(x=>x.classList.toggle('selected',x===row));})().catch(notice);row.onkeydown=e=>{if(e.key==='Enter')row.click();};row.append(button('주석',event=>{event.stopPropagation();void showBlame(file.path,commit.oid).catch(notice);}),button('기록',event=>{event.stopPropagation();showFileHistory(file.path);}));$('commit-files').append(row);}if(!files.length)placeholder($('commit-files'),'파일 변경이 없습니다.');else $('commit-files').querySelector('.file-row')?.click();}
async function mutate(endpoint,data){try{await api(endpoint,data,'POST');}catch(error){await refresh().catch(()=>{});throw error;}await refresh();}
let dialogAction=null;let settingsRequest=0;
function dialog(title,description,fields,action,submit='확인',replaceExisting=false){if(state.busy||($('action-dialog').open&&!replaceExisting))return;$('dialog-title').textContent=title;$('dialog-description').textContent=description;$('dialog-error').textContent='';$('dialog-submit').textContent=submit;$('dialog-fields').replaceChildren();for(const field of fields){const isCheck=field.type==='checkbox';const wrapper=el('div',undefined,isCheck?'field field-checkbox':'field');const id='field-'+field.name;const label=el('label',field.label);label.htmlFor=id;let input;if(field.options){input=el('select');for(const option of field.options){const data=typeof option==='string'?{value:option,label:option}:option;const node=el('option',data.label);node.value=data.value;input.append(node);}}else{input=el('input');input.type=field.type||'text';}input.id=id;input.name=field.name;if(isCheck)input.checked=!!field.value;else input.value=field.value??'';input.required=!!field.required;input.placeholder=field.placeholder||'';if(isCheck){wrapper.append(input,label);}else{wrapper.append(label);if(field.folder&&window.electronAPI?.pickFolder){const inline=el('div',undefined,'field-inline');inline.append(input,button('찾아보기',async()=>{try{const path=await window.electronAPI.pickFolder();if(path)input.value=typeof path==='string'?path:path.path||'';}catch(e){$('dialog-error').textContent=e.message;}}));wrapper.append(inline);}else wrapper.append(input);}$('dialog-fields').append(wrapper);}dialogAction=action;if(!$('action-dialog').open)$('action-dialog').showModal();setTimeout(()=>$('dialog-fields').querySelector('input,select')?.focus(),0);}
function closeDialog(){settingsRequest++;if(!$('dialog-submit').disabled)$('action-dialog').close();}
$('dialog-close').onclick=closeDialog;$('dialog-cancel').onclick=closeDialog;
$('action-dialog').addEventListener('cancel',event=>{if($('dialog-submit').disabled)event.preventDefault();});
$('dialog-form').onsubmit=async event=>{event.preventDefault();if(!$('dialog-form').reportValidity()||state.busy)return;const values={};$('dialog-fields').querySelectorAll('input,select').forEach(x=>values[x.name]=x.type==='checkbox'?x.checked:x.value.trim());$('dialog-submit').disabled=true;$('dialog-error').textContent='';state.busy=true;document.body.classList.add('busy');$('status-message').textContent=$('dialog-title').textContent+'…';try{await dialogAction(values);$('action-dialog').close();$('status-message').textContent='작업 완료';}catch(error){$('dialog-error').textContent=error.message;$('status-message').textContent='작업 실패';}finally{$('dialog-submit').disabled=false;state.busy=false;document.body.classList.remove('busy');updateEnabled();}};
function confirmAction(title,description,action){dialog(title,description,[],action,title);}
function repoDialog(kind){if(state.busy)return;const labels={open:'저장소 열기',clone:'저장소 복제',init:'새 저장소 생성'};const fields=[];if(kind==='clone')fields.push({name:'url',label:'원격 저장소 URL',required:true,placeholder:'https://example.com/team/repository.git'});fields.push({name:'repo',label:kind==='open'?'저장소 폴더':'대상 폴더의 전체 경로',required:true,folder:true,placeholder:'C:\\Projects\\my-repository'});dialog(labels[kind],kind==='open'?'기존 Git 저장소의 작업 폴더를 선택하세요.':'선택한 경로에 Git 저장소를 만듭니다.',fields,async values=>{if(kind!=='open')await api(kind,values,'POST');await openRepo(values.repo);},labels[kind]);}
function branchDialog(branch){
  dialog('브랜치 · '+branch.name,'삭제는 로컬 브랜치 참조에만 적용됩니다. 강제 삭제는 병합되지 않은 커밋의 접근을 잃을 수 있습니다.',[
    {name:'action',label:'작업',options:[{value:'history',label:'기록 보기'},{value:'checkout',label:'체크아웃'},{value:'rename',label:'이름 변경'},{value:'delete',label:'브랜치 삭제'}]},
    {name:'newName',label:'새 이름 (이름 변경 시)'},
    {name:'force',label:'병합되지 않은 브랜치도 강제로 삭제',type:'checkbox'},
    {name:'confirm',label:'삭제 시 브랜치 이름을 정확히 입력'}
  ],async values=>{
    if(values.action==='history'){state.ref=branch.name;state.fileHistoryPath='';showView('history');await loadHistory();}
    else if(values.action==='checkout')await mutate('checkout',{ref:branch.name});
    else if(values.action==='rename'){if(!values.newName)throw new Error('새 브랜치 이름을 입력하세요.');await mutate('rename-branch',{name:branch.name,newName:values.newName});}
    else{if(values.confirm!==branch.name)throw new Error('삭제할 브랜치 이름을 정확히 입력하세요.');await mutate('delete-branch',{name:branch.name,force:values.force});}
  });
}
function stashDialog(stash){dialog('스태시',stash.message,[{name:'action',label:'작업',options:[{value:'apply',label:'적용 (스태시 유지)'},{value:'pop',label:'적용 후 스태시 제거'},{value:'drop',label:'스태시 영구 삭제'}]},{name:'confirm',label:'삭제 시 확인란에 DELETE 입력',placeholder:'drop 선택 시 DELETE 입력'}],async values=>{if(values.action==='drop'&&values.confirm!=='DELETE')throw new Error('영구 삭제하려면 DELETE를 입력하세요.');await mutate('stash',{action:values.action,ref:stash.ref});});}
function command(name){if(!state.repo||state.busy)return;if(name==='gitflow'){void gitFlowDialog().catch(notice);return;}if(name==='settings'){settingsDialog();return;}if(['fetch','pull','push'].includes(name)){transportDialog(name);return;}if(name==='remote'){remoteDialog(state.remotes[0]);return;}if(name==='explorer'){void window.electronAPI?.openRepositoryFolder?.(state.repo);return;}if(name==='discard'){if(!state.selection||state.selection.staged){notice(new Error('작업 디렉터리에서 폐기할 파일을 선택하세요.'));return;}const file=state.status.files.find(item=>item.path===state.selection.path);if(!file||file.worktree==='?'){notice(new Error('추적 중인 변경 파일을 선택하세요.'));return;}confirmAction('변경 폐기',file.path+'의 작업 디렉터리 변경을 폐기합니다. 복구할 수 없습니다.',()=>mutate('discard',{paths:[file.path]}));return;}if(name==='refresh')return void run('새로 고침',refresh);if(name==='commit'){showView('status');$('commit-message').focus();return;}if(name==='branch')dialog('브랜치 생성','새 브랜치를 만들 시작 커밋을 지정하세요.',[{name:'name',label:'브랜치 이름',required:true},{name:'startPoint',label:'시작 지점',value:'HEAD'},{name:'checkout',label:'생성 후 체크아웃',type:'checkbox',value:true}],values=>mutate('branch',values));if(name==='merge')dialog('병합 / 리베이스','현재 브랜치에 대상 브랜치를 반영합니다. 충돌 발생 시 파일을 해결한 후 계속하세요.',[{name:'operation',label:'작업',options:[{value:'merge',label:'병합 (merge)'},{value:'rebase',label:'리베이스 (rebase)'}]},{name:'action',label:'진행',options:[{value:'start',label:'시작'},{value:'continue',label:'충돌 해결 후 계속'},{value:'abort',label:'진행 중인 작업 취소'}]},{name:'ref',label:'대상 브랜치 (시작 시 필수)',value:state.branches.find(x=>!x.current&&!x.remote)?.name||''}],values=>mutate(values.operation,{ref:values.ref,action:values.action==='start'?undefined:values.action}));if(name==='stash')dialog('스태시 저장','커밋하지 않은 작업을 보관하고 작업 디렉터리를 정리합니다.',[{name:'message',label:'설명'},{name:'includeUntracked',label:'추적하지 않는 파일 포함',type:'checkbox',value:true}],values=>mutate('stash',{action:'save',...values}));if(name==='tag')dialog('태그 생성','현재 커밋 또는 지정한 커밋에 태그를 만듭니다.',[{name:'name',label:'태그 이름',required:true},{name:'ref',label:'커밋',value:'HEAD',required:true},{name:'message',label:'주석 (비워두면 lightweight 태그)'}],values=>mutate('tag',values));}
async function gitFlowDialog(){
  const info=await api('gitflow');
  if(!info.configured){const local=state.branches.filter(branch=>!branch.remote).map(branch=>branch.name);dialog('Git Flow 설정','기준 브랜치와 저장소별 naming prefix를 설정합니다. develop 브랜치가 없으면 master 기준 브랜치에서 만듭니다.',[
    {name:'master',label:'Main / master 브랜치',options:local.map(name=>({value:name,label:name}))},{name:'develop',label:'Develop 브랜치',value:'develop',required:true},
    {name:'feature',label:'Feature prefix',value:'feature/',required:true},{name:'release',label:'Release prefix',value:'release/',required:true},{name:'hotfix',label:'Hotfix prefix',value:'hotfix/',required:true},{name:'tag',label:'버전 태그 prefix',value:'v'}
  ],async values=>{await api('gitflow/config',values,'POST');await refresh();},'설정 저장');return;}
  const config=info.config;dialog('Git Flow','시작은 develop 또는 master에서 새 분기를 만들고, 완료는 기준 브랜치에 --no-ff 병합한 뒤 분기 브랜치를 삭제합니다. 충돌이 생기면 파일을 해결하고 작업을 계속한 뒤 완료를 다시 실행하세요.',[
    {name:'action',label:'작업',options:[{value:'start',label:'브랜치 시작'},{value:'finish',label:'브랜치 완료'}]},
    {name:'kind',label:'종류',options:[{value:'feature',label:'Feature'},{value:'release',label:'Release'},{value:'hotfix',label:'Hotfix'}]},
    {name:'name',label:'새 이름 또는 완료할 전체 브랜치 이름',value:state.status.branch||'',required:true},{name:'version',label:'Release / hotfix 버전 (예: 1.2.0)'}
  ],values=>values.action==='start'?mutate('gitflow',{action:'start',kind:values.kind,name:values.name}):mutate('gitflow',{action:'finish',kind:values.kind,name:values.name,version:values.version}),'실행');
}
document.querySelectorAll('[data-command]').forEach(x=>x.onclick=()=>command(x.dataset.command));
document.querySelectorAll('[data-view]').forEach(x=>x.onclick=()=>{if(!state.repo)return;showView(x.dataset.view);if(state.view==='history'){if(state.history.length)renderHistory();void runSoft('기록 읽기',loadHistory);}});
document.querySelectorAll('[data-commit-action]').forEach(x=>x.onclick=()=>{if(!state.commit||state.busy)return;const ref=state.commit.oid;const action=x.dataset.commitAction;if(action==='reset')dialog('현재 브랜치 재설정',`${ref}\nHard는 작업 디렉터리 변경을 잃게 합니다.`,[{name:'mode',label:'방식',options:['mixed','soft','hard']},{name:'confirm',label:'Hard 선택 시 RESET 입력'}],values=>{if(values.mode==='hard'&&values.confirm!=='RESET')throw new Error('Hard 재설정하려면 RESET을 입력하세요.');return mutate('reset',{ref,mode:values.mode});});else confirmAction(x.textContent,`${ref}\n${action==='checkout'?'선택한 커밋으로 이동합니다. 브랜치에서 분리된 HEAD 상태가 됩니다.':action==='revert'?'선택한 커밋의 변경을 되돌리는 새 커밋을 만듭니다.':'선택한 커밋을 현재 브랜치에 적용합니다.'}`,()=>mutate(action,{ref}));});
$('open-repo').onclick=()=>repoDialog('open');$('empty-open').onclick=()=>repoDialog('open');$('clone-repo').onclick=()=>repoDialog('clone');$('init-repo').onclick=()=>repoDialog('init');
$('show-untracked').onchange=renderStatus;
$('stage-all').onclick=()=>void run('모두 스테이지 올리기',()=>mutate('stage',{paths:pathsFor(state.status.files.filter(unstaged))}));
$('unstage-all').onclick=()=>void run('모두 스테이지 내리기',()=>mutate('unstage',{paths:pathsFor(state.status.files.filter(staged))}));
$('commit-submit').onclick=()=>{const message=$('commit-message').value;const amend=$('amend').checked;const pushImmediately=!!$('push-immediately')?.checked;if(!message.trim()){notice(new Error('커밋 메시지를 입력하세요.'));$('commit-message').focus();return;}const stagedCount=(state.status.files||[]).filter(staged).length;if(!stagedCount&&!amend&&state.status.operation!=='merge'){notice(new Error('스테이지에 올라간 변경이 없습니다. 파일을 스테이지에 올리거나 마지막 커밋 수정(amend)을 선택하세요.'));return;}const action=async()=>{await api('commit',{message,amend,...state.commitOptions},'POST');$('commit-message').value='';$('amend').checked=false;saveDraft();await refresh();if(pushImmediately){const remote=state.remotes.some(r=>r.name==='origin')?'origin':state.remotes[0]?.name;const branch=state.status.branch;if(!remote||!branch||branch==='(detached)'){notice(new Error('커밋은 완료되었으나 푸시할 원격 또는 로컬 브랜치가 없습니다.'));return;}try{await mutate('push',{remote,refs:[branch]});}catch(pushError){throw new Error('커밋은 완료되었으나 즉시 푸시에 실패했습니다: '+pushError.message);}}};if(amend)confirmAction('마지막 커밋 수정','마지막 커밋의 해시가 변경됩니다. 이미 공유한 커밋인지 확인하세요.',action);else void run(pushImmediately?'커밋 및 푸시':'커밋',action);};
if($('recent-messages'))$('recent-messages').onchange=event=>{if(event.target.value){$('commit-message').value=event.target.value;saveDraft();event.target.value='';$('commit-message').focus();}};
if($('push-immediately'))$('push-immediately').onchange=saveDraft;
$('search-form').onsubmit=event=>{event.preventDefault();void runSoft('기록 검색',loadHistory);};$('history-more').onclick=()=>void runSoft('이전 기록 읽기',()=>loadHistory(true));$('all-history').onclick=()=>{state.ref='';state.fileHistoryPath='';void runSoft('기록 읽기',loadHistory);};
document.addEventListener('keydown',event=>{if(event.key==='F5'){event.preventDefault();void runSoft('새로 고침',refresh);}if((event.ctrlKey||event.metaKey)&&event.key==='o'){event.preventDefault();if(!$('action-dialog').open)repoDialog('open');}});
async function closeBookmark(repo){
  if(state.busy)return;
  saveDraft();repoCache.delete(repo);bookmarks=bookmarks.filter(path=>path!==repo);
  try{localStorage.setItem('sourcetree-node.repositories',JSON.stringify(bookmarks));}catch{}
  if(state.repo===repo){
    state.repo='';state.version++;state.selection=null;clearCommit();
    $('empty').hidden=false;$('repo-path').textContent='';$('sidebar-sections').replaceChildren();$('change-count').textContent='';showView('status');
    if(bookmarks.length)await runSoft('저장소 열기',()=>openRepo(bookmarks[0]));
  }
  renderTabs();updateEnabled();
}
function showFileHistory(path){
  state.fileHistoryPath=path;state.ref='';state.commit=null;clearCommit();$('history-search').value='';showView('history');void runSoft('파일 기록 읽기',loadHistory);
}
function resolveConflictDialog(file){
  dialog('충돌 해결',file.path+'\n선택한 버전으로 파일을 덮어쓰고 해결된 파일을 스테이지에 올립니다. 수동 수정 내용은 사라집니다. 리베이스에서는 ours/theirs의 의미가 일반 병합과 반대일 수 있습니다.',[
    {name:'side',label:'사용할 버전',options:[{value:'ours',label:'Ours (인덱스 stage 2)'},{value:'theirs',label:'Theirs (인덱스 stage 3)'}]},
    {name:'confirm',label:'수동 변경 폐기에 동의',type:'checkbox'}
  ],async values=>{if(!values.confirm)throw new Error('변경 폐기에 동의해야 합니다.');await mutate('resolve-conflict',{paths:[file.path],side:values.side});},'선택한 버전으로 해결');
}
function renderRemoteManagement(){
  const target=$('sidebar-sections');const heading=el('h3','원격 저장소 관리');target.append(heading);
  for(const remote of state.remotes){const item=button('☁ '+remote.name,()=>remoteDialog(remote),'tree-item');item.title=remote.url;target.append(item);}
  target.append(button('+ 원격 추가',()=>remoteDialog(),'tree-item'));
}
function remoteDialog(remote){
  dialog(remote?'원격 · '+remote.name:'원격 저장소 추가',remote?'원격 URL을 수정하거나 로컬 원격 설정을 제거합니다. 서버의 저장소는 삭제하지 않습니다.':'이름과 URL을 입력하세요.',[
    {name:'action',label:'작업',options:remote?[{value:'set-url',label:'URL 수정'},{value:'remove',label:'원격 설정 제거'}]:[{value:'add',label:'원격 추가'}]},
    {name:'name',label:'원격 이름',value:remote?.name||'origin',required:true},
    {name:'url',label:'원격 URL',value:remote?.url||''},
    ...(remote?[{name:'confirm',label:'제거 시 원격 이름을 정확히 입력'}]:[])
  ],async values=>{
    if(remote&&values.name!==remote.name)throw new Error('기존 원격의 이름은 이 대화상자에서 변경할 수 없습니다.');
    if(values.action==='remove'&&values.confirm!==remote.name)throw new Error('제거할 원격 이름을 정확히 입력하세요.');
    if(values.action!=='remove'&&!values.url)throw new Error('원격 URL을 입력하세요.');
    await mutate('remote',{action:values.action,name:values.name,url:values.url});
  });
}
function renderOperation(){let bar=$('operation-bar');if(!bar){bar=el('div',undefined,'operation-bar');bar.id='operation-bar';$('status-view').insertBefore(bar,$('status-view').firstChild);}bar.replaceChildren();bar.hidden=!state.status.operation;if(!state.status.operation)return;const operation=state.status.operation;const route=operation==='cherryPick'?'cherry-pick':operation;bar.append(el('strong',`${route} 작업 진행 중`),el('span','충돌 파일을 수정하고 스테이지에 올린 후 계속하세요.'));bar.append(button('계속',()=>void run('작업 계속',()=>mutate(route,{action:'continue'}))));bar.append(button('중단',()=>confirmAction('진행 중인 작업 중단','현재 진행 중인 작업을 취소하고 시작 전 상태로 돌아갑니다.',()=>mutate(route,{action:'abort'}))));}
const renderBaseDiff=renderDiff;
renderDiff=function(target,text){renderBaseDiff(target,text);if(target.id!=='working-diff'||!text||!state.selection)return;const selection=state.selection;const file=state.status.files.find(x=>x.path===selection.path);if(!file||file.conflicted||file.originalPath||file.index==='?'||/^(new file|deleted file|rename |copy |Binary)/m.test(text))return;const lines=String(text).split('\n');const starts=[];lines.forEach((line,index)=>{if(line.startsWith('@@ '))starts.push(index);});if(!starts.length)return;const header=lines.slice(0,starts[0]).join('\n')+'\n';target.querySelectorAll('.hunk').forEach((row,index)=>{const patch=header+lines.slice(starts[index],starts[index+1]??lines.length).join('\n').replace(/\n*$/,'\n');row.append(button(selection.staged?'이 블록 내리기':'이 블록 올리기',()=>void run('변경 블록 처리',()=>mutate('stage-patch',{patch,reverse:selection.staged})),'hunk-action'));});};
window.addEventListener('focus',()=>{if(state.repo&&!state.busy&&!$('action-dialog').open)void runSoft('새로 고침',refresh);});
$('commit-message').addEventListener('input',saveDraft);
$('amend').addEventListener('change',saveDraft);
function commitOptionsDialog(){
  if(!state.repo||state.busy)return;const options=state.commitOptions||{};
  dialog('커밋 옵션','이 저장소의 다음 커밋에도 적용됩니다. 서명은 Git에 설정된 키를 사용합니다. Hook 건너뛰기는 저장소 검증을 생략하므로 필요한 경우에만 선택하세요.',[
    {name:'signoff',label:'Signed-off-by 추가',type:'checkbox',value:options.signoff},
    {name:'sign',label:'커밋 서명 (--gpg-sign)',type:'checkbox',value:options.sign},
    {name:'noVerify',label:'Hook 건너뛰기 (--no-verify)',type:'checkbox',value:options.noVerify},
    {name:'customAuthor',label:'작성자 직접 지정',type:'checkbox',value:!!options.author},
    {name:'authorName',label:'직접 지정할 작성자 이름',value:options.author?.name||''},
    {name:'authorEmail',label:'직접 지정할 작성자 이메일',type:'email',value:options.author?.email||''}
  ],values=>{
    if(values.customAuthor&&(!values.authorName||!values.authorEmail))throw new Error('작성자 이름과 이메일을 입력하세요.');
    state.commitOptions={signoff:values.signoff,sign:values.sign,noVerify:values.noVerify,...(values.customAuthor?{author:{name:values.authorName,email:values.authorEmail}}:{})};saveDraft();
  },'옵션 저장');
}
function loadSavedOptions(key,defaults){try{return {...defaults,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{return {...defaults};}}
function saveOptions(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
function transportDialog(name){
  const localBranches=state.branches.filter(branch=>!branch.remote);
  const defaultRemote=state.remotes.some(remote=>remote.name==='origin')?'origin':state.remotes[0]?.name||'';
  const fetchSaved=loadSavedOptions('sourcetleem.fetchOptions',{all:false,prune:false,tags:false,overwriteTags:false});
  const pullSaved=loadSavedOptions('sourcetleem.pullOptions',{strategy:'default',noCommit:false,noFf:false,includeLog:false});
  const remoteBranchOptions=remoteName=>{
    const prefix=remoteName+'/';
    const known=state.branches.filter(b=>b.remote&&b.name.startsWith(prefix)&&!b.name.endsWith('/HEAD')).map(b=>b.name.slice(prefix.length));
    return [{value:'',label:'(기본 upstream 사용)'},...known.map(b=>({value:b,label:b}))];
  };
  let fields;
  if(name==='fetch'){
    fields=[
      {name:'all',label:'모든 원격에서 패치 (--all)',type:'checkbox',value:fetchSaved.all},
      {name:'remote',label:'원격',value:defaultRemote,required:!fetchSaved.all,options:state.remotes.map(remote=>remote.name)},
      {name:'ref',label:'브랜치 (비워두면 모든 브랜치 패치)'},
      {name:'prune',label:'삭제된 원격 브랜치 참조 정리 (--prune)',type:'checkbox',value:fetchSaved.prune},
      {name:'tags',label:'모든 태그 가져오기 (--tags)',type:'checkbox',value:fetchSaved.tags},
      {name:'overwriteTags',label:'로컬 태그 덮어쓰기 (--force)',type:'checkbox',value:fetchSaved.tags&&fetchSaved.overwriteTags}
    ];
  }else if(name==='pull'){
    fields=[
      {name:'remote',label:'원격',value:defaultRemote,required:true,options:state.remotes.map(remote=>remote.name)},
      {name:'ref',label:'원격 브랜치',value:'',options:remoteBranchOptions(defaultRemote)},
      {name:'strategy',label:'풀 방식',value:pullSaved.strategy,options:[{value:'default',label:'병합 (merge)'},{value:'rebase',label:'리베이스 (--rebase)'},{value:'ffOnly',label:'Fast-forward만 허용 (--ff-only)'}]},
      {name:'noCommit',label:'병합 후 자동 커밋 안 함 (--no-commit)',type:'checkbox',value:pullSaved.noCommit},
      {name:'noFf',label:'Fast-forward 가능해도 병합 커밋 생성 (--no-ff)',type:'checkbox',value:pullSaved.noFf},
      {name:'includeLog',label:'병합 메시지에 커밋 로그 포함 (--log)',type:'checkbox',value:pullSaved.includeLog}
    ];
  }else{
    fields=[
      {name:'remote',label:'원격',value:defaultRemote,required:true,options:state.remotes.map(remote=>remote.name)},
      ...localBranches.map((branch,index)=>({name:`branch_${index}`,label:branch.name+(branch.current?' (현재 브랜치)':''),type:'checkbox',value:branch.current})),
      {name:'tags',label:'모든 태그 푸시',type:'checkbox'},
      {name:'forceWithLease',label:'Force with lease (원격 기록 변경)',type:'checkbox'},
      {name:'confirm',label:'Force with lease 사용 시 FORCE 입력'}
    ];
  }
  const description=name==='pull'?`현재 로컬 브랜치: ${state.status.branch||'(분리된 HEAD)'}\nGit 자격 증명 도우미를 사용합니다.`:'Git 자격 증명 도우미를 사용합니다. 원격 기록을 변경하는 옵션은 공유 브랜치의 상태를 확인한 후 선택하세요.';
  dialog({fetch:'패치',pull:'Pull',push:'Push'}[name],description,fields,values=>{
    const data={remote:values.remote,ref:values.ref};
    if(name==='fetch'){
      const opts={all:values.all,prune:values.prune,tags:values.tags,overwriteTags:values.tags&&values.overwriteTags};
      saveOptions('sourcetleem.fetchOptions',opts);
      Object.assign(data,opts);
      if(opts.all){delete data.remote;delete data.ref;}
    }
    if(name==='pull'){
      const rebase=values.strategy==='rebase',ffOnly=values.strategy==='ffOnly';
      const opts={strategy:values.strategy,noCommit:!rebase&&!ffOnly&&values.noCommit,noFf:!rebase&&!ffOnly&&values.noFf,includeLog:!rebase&&values.includeLog};
      saveOptions('sourcetleem.pullOptions',opts);
      Object.assign(data,{rebase,ffOnly,noCommit:opts.noCommit,noFf:opts.noFf,includeLog:opts.includeLog});
    }
    if(name==='push'){
      if(values.forceWithLease&&values.confirm!=='FORCE')throw new Error('Force with lease를 사용하려면 FORCE를 입력하세요.');
      const selected=localBranches.filter((branch,index)=>values[`branch_${index}`]);
      if(!selected.length&&!values.tags)throw new Error('푸시할 브랜치 또는 태그를 하나 이상 선택하세요.');
      if(selected.length)data.refs=selected.map(branch=>branch.name);
      Object.assign(data,{tags:values.tags,forceWithLease:values.forceWithLease});
    }
    return mutate(name,data);
  });
  if(name==='fetch'){
    const allBox=$('field-all'),remoteSel=$('field-remote'),refInp=$('field-ref'),tagsBox=$('field-tags'),owBox=$('field-overwriteTags');
    const syncFetch=()=>{
      if(remoteSel){remoteSel.disabled=allBox.checked;remoteSel.required=!allBox.checked;}
      if(refInp)refInp.disabled=allBox.checked;
      if(owBox){owBox.disabled=!tagsBox.checked;if(!tagsBox.checked)owBox.checked=false;}
    };
    allBox?.addEventListener('change',syncFetch);tagsBox?.addEventListener('change',syncFetch);syncFetch();
  }
  if(name==='pull'){
    const remoteSel=$('field-remote'),refSel=$('field-ref'),stratSel=$('field-strategy'),nc=$('field-noCommit'),nf=$('field-noFf'),il=$('field-includeLog');
    const setBranchOptions=list=>{
      if(!refSel)return;const current=refSel.value;refSel.replaceChildren();
      for(const opt of list){const node=el('option',opt.label);node.value=opt.value;refSel.append(node);}
      if(list.some(o=>o.value===current))refSel.value=current;
    };
    remoteSel?.addEventListener('change',()=>setBranchOptions(remoteBranchOptions(remoteSel.value)));
    const refreshBtn=button('원격 브랜치 새로고침',async()=>{
      if(!remoteSel?.value)return;refreshBtn.disabled=true;$('dialog-error').textContent='원격 브랜치 목록을 조회하는 중…';
      try{
        const live=await api('remote-branches',{remote:remoteSel.value});
        setBranchOptions([{value:'',label:'(기본 upstream 사용)'},...live.map(b=>({value:b,label:b}))]);
        $('dialog-error').textContent='';
      }catch(err){$('dialog-error').textContent=err.message;}finally{refreshBtn.disabled=false;}
    },'dialog-inline-action');
    refSel?.parentElement?.append(refreshBtn);
    const syncPull=()=>{
      const rebase=stratSel?.value==='rebase',ffOnly=stratSel?.value==='ffOnly';
      if(nc){nc.disabled=rebase||ffOnly;if(nc.disabled)nc.checked=false;}
      if(nf){nf.disabled=rebase||ffOnly;if(nf.disabled)nf.checked=false;}
      if(il){il.disabled=rebase;if(il.disabled)il.checked=false;}
    };
    stratSel?.addEventListener('change',syncPull);syncPull();
  }
}
async function externalToolsSettings(){
  if(state.busy)return;const version=state.version,request=++settingsRequest;const info=await api('external-tools');if(version!==state.version||state.busy||request!==settingsRequest||!$('action-dialog').open)return;
  const tools=[...new Set([...info.available,info.diffTool,info.mergeTool].filter(Boolean))];const choices=[{value:'',label:'Git에 지정된 도구 없음'},...tools.map(tool=>({value:tool,label:tool}))];
  dialog('외부 diff / merge 도구','Git 설정에 저장할 비교 도구와 병합 도구를 선택합니다. 도구가 PC에 설치되어 있어야 하며, 실행 버튼을 누르면 Git이 해당 도구를 엽니다.',[
    {name:'diffTool',label:'비교 도구',options:choices,value:info.diffTool},{name:'mergeTool',label:'병합 도구',options:choices,value:info.mergeTool}
  ],values=>api('external-tools',values,'POST'),'설정 저장',true);
  settingsNavigation();
}
function settingsNavigation(){
  const nav=el('div',undefined,'settings-navigation');
  nav.append(button('작성자',()=>{settingsRequest++;settingsDialog();}),button('서브모듈',()=>void moduleSettings().catch(settingsError)),button('Git LFS',()=>void lfsSettings().catch(settingsError)),button('외부 도구',()=>void externalToolsSettings().catch(settingsError)));
  $('dialog-fields').prepend(nav);
}
function settingsError(error){if($('action-dialog').open)$('dialog-error').textContent=error.message||String(error);else notice(error);}
function settingsDialog(){
  dialog('저장소 설정','이 저장소에서 사용할 작성자 정보입니다.',[{name:'name',label:'이름',value:state.config?.name,required:true},{name:'email',label:'이메일',type:'email',value:state.config?.email,required:true}],values=>mutate('config',values),'저장',true);
  if($('action-dialog').open)settingsNavigation();
}
async function moduleSettings(){
  if(state.busy)return;const version=state.version;const request=++settingsRequest;$('dialog-error').textContent='서브모듈 정보를 읽는 중…';const modules=await api('submodules');if(version!==state.version||state.busy||request!==settingsRequest||!$('action-dialog').open)return;
  dialog('서브모듈','등록된 서브모듈을 초기화하고 상위 저장소가 기록한 커밋으로 업데이트합니다. 원격 인증이 필요할 수 있습니다.',[
    {name:'path',label:'대상',options:[{value:'',label:'모든 서브모듈'},...modules.map(module=>({value:module.path,label:module.path+' · '+module.state}))]},
    {name:'recursive',label:'하위 서브모듈까지 업데이트',type:'checkbox',value:true}
  ],values=>{if(!modules.length)throw new Error('등록된 서브모듈이 없습니다.');return mutate('submodules',{...(values.path?{paths:[values.path]}:{}),recursive:values.recursive});},'초기화 / 업데이트',true);
  const listing=el('pre',modules.length?modules.map(module=>`${module.path}\n${module.oid.slice(0,12)} · ${module.state}${module.description?' · '+module.description:''}`).join('\n\n'):'등록된 서브모듈이 없습니다.','settings-info');$('dialog-fields').prepend(listing);settingsNavigation();
}
async function lfsSettings(){
  if(state.busy)return;const version=state.version;const request=++settingsRequest;$('dialog-error').textContent='Git LFS 정보를 읽는 중…';const info=await api('lfs');if(version!==state.version||state.busy||request!==settingsRequest||!$('action-dialog').open)return;
  dialog('Git LFS',info.available?info.version+'\n추적 규칙은 .gitattributes를 변경합니다. 이후 해당 파일을 스테이지에 올리고 커밋하세요.':'Git LFS를 사용할 수 없습니다. 시스템에 Git LFS가 설치되고 Git에서 실행 가능한지 확인하세요.',[
    {name:'action',label:'작업',options:[{value:'track',label:'LFS 추적 규칙 추가'},{value:'untrack',label:'LFS 추적 규칙 제거'}]},
    {name:'pattern',label:'저장소 상대 경로 패턴',placeholder:'*.psd',required:true}
  ],values=>{if(!info.available)throw new Error('Git LFS를 사용할 수 없습니다.');return mutate('lfs',{action:values.action,patterns:[values.pattern]});},'규칙 적용',true);
  const listing=el('pre',info.available?String(info.patterns||'추적 규칙 없음')+'\n'+String(info.status||''):info.error||'Git LFS 실행 파일이 없습니다.','settings-info');$('dialog-fields').prepend(listing);settingsNavigation();
}
const iconPaths={
  commit:'M5 12l4 4L19 6',pull:'M12 3v13m-5-5 5 5 5-5M4 18v3h16v-3',push:'M12 17V4m-5 5 5-5 5 5M4 18v3h16v-3',fetch:'M7 3v12m-4-4 4 4 4-4m6 10V9m-4 4 4-4 4 4',
  branch:'M7 7v10m0-7c0 4 10 0 10-4M7 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4m0 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  merge:'M7 7v10m10-10c0 6-10 3-10 10M7 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4m0 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  stash:'M4 9h16v12H4zM3 4h18v5H3zM9 12h6',discard:'M5 7h14M9 3h6l1 4H8l1-4M7 7l1 14h8l1-14M10 10v7m4-7v7',tag:'M3 3h9l9 9-9 9-9-9V3m4 4h.01',
  refresh:'M20 9a8 8 0 0 0-14-5L3 7m0-5v5h5m-4 8a8 8 0 0 0 14 5l3-3m0 5v-5h-5',
  settings:'M9 3h6l1 4 4 2v6l-4 2-1 4H9l-1-4-4-2V9l4-2 1-4m3 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  remote:'M7 18H5a4 4 0 0 1-1-8 7 7 0 0 1 13-2 5 5 0 0 1 2 10h-2m-5-7v11m-4-4 4 4 4-4',explorer:'M3 6h7l2 3h9v12H3V6m0 3h18',status:'M5 3h14v18H5zM8 7h8m-8 5h8m-8 5h5',history:'M4 5v5h5M4 10a8 8 0 1 1 1 8m7-12v6l4 2',search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 6 6'
};
function icon(name){const svg=svgNode('svg',{viewBox:'0 0 24 24',width:22,height:22,class:'ui-icon','aria-hidden':'true'});svg.append(svgNode('path',{d:iconPaths[name]||iconPaths.branch,fill:'none',stroke:'currentColor','stroke-width':1.45,'stroke-linecap':'round','stroke-linejoin':'round'}));return svg;}
const collapsedSections=new Set();
function filterSidebar(){const filter=($('sidebar-filter')?.value||'').toLowerCase();document.querySelectorAll('.sidebar-group').forEach(group=>{let matches=0;group.querySelectorAll('.tree-item').forEach(item=>{item.hidden=!item.textContent.toLowerCase().includes(filter);if(!item.hidden)matches++;});group.hidden=!!filter&&!matches;group.open=!!filter||!collapsedSections.has(group.dataset.title);});}
function decorateSidebar(){
  const target=$('sidebar-sections');let group=null;
  for(const child of [...target.children]){
    if(child.tagName==='H3'){const title=child.textContent;group=el('details',undefined,'sidebar-group');group.dataset.title=title;group.open=!collapsedSections.has(title);const summary=el('summary',title);group.append(summary);target.insertBefore(group,child);child.remove();const section=group;group.addEventListener('toggle',()=>{if($('sidebar-filter')?.value)return;if(section.open)collapsedSections.delete(title);else collapsedSections.add(title);});}
    else if(group){if(child.classList.contains('tree-item')){child.textContent=child.textContent.replace(/^[●⑂◇▣☁]\s*/, '');child.prepend(icon(group.dataset.title.includes('태그')?'tag':group.dataset.title.includes('스태시')?'stash':group.dataset.title.includes('원격')?'remote':'branch'));}group.append(child);}
  }
  filterSidebar();
}
function setupChrome(){
  for(const [listId,commandName,label,allId] of [['staged-files','unstage','선택 내리기','unstage-all'],['unstaged-files','stage','선택 올리기','stage-all']]){
    const selectedButton=button(label,()=>{const paths=[...$(listId).querySelectorAll('.file-select:checked')].map(input=>input.value);if(!paths.length){notice(new Error('체크박스로 파일을 선택하세요.'));return;}const files=state.status.files.filter(file=>paths.includes(file.path));void run(label,()=>mutate(commandName,{paths:pathsFor(files)}));},'selected-files-action');
    $(allId).before(selectedButton);
  }
  document.querySelector('.commit-actions').insertBefore(button('커밋 옵션…',commitOptionsDialog,'commit-options'),$('commit-submit'));
  const detailLayout=document.querySelector('.history-detail-layout');const detailLeft=el('div',undefined,'history-details-left');
  detailLeft.append(document.querySelector('.detail-heading'),$('commit-files'));detailLayout.prepend(detailLeft);
  if(window.electronAPI?.showMenu){
    document.body.classList.add('native-desktop');
    const header=document.querySelector('header');const menu=el('nav',undefined,'native-menu');menu.setAttribute('aria-label','앱 메뉴');
    for(const [name,label]of [['file','파일'],['edit','편집'],['view','보기'],['repository','저장소'],['actions','액션'],['tools','도구'],['help','도움말']])menu.append(button(label,()=>window.electronAPI.showMenu(name)));
    header.prepend(menu);$('engine-label').replaceChildren(document.createTextNode('SourceTlee'),Object.assign(el('span','m','brand-m'),{ariaHidden:'true'}),document.createTextNode(' · 소스틀림'));
  }
  document.querySelector('.empty-icon').replaceChildren(icon('branch'));const toolbar=document.querySelector('.toolbar');toolbar.replaceChildren();
  const labels={commit:'커밋',pull:'Pull',push:'Push',fetch:'패치',branch:'브랜치',merge:'병합',gitflow:'Git Flow',stash:'스태시',discard:'폐기',tag:'태그',remote:'원격',explorer:'탐색기',settings:'설정'};
  for(const name of ['commit','|','pull','push','fetch','|','branch','merge','gitflow','|','stash','|','discard','tag','spacer','remote','explorer','settings']){
    if(name==='|'){toolbar.append(el('i'));continue;}if(name==='spacer'){toolbar.append(el('span',undefined,'toolbar-spacer'));continue;}
    if(name==='explorer'&&!window.electronAPI?.openRepositoryFolder)continue;
    const item=button(labels[name],()=>command(name));item.dataset.command=name;item.prepend(icon(name));toolbar.append(item);
  }
  const path=el('span');path.id='repo-path';path.hidden=true;toolbar.append(path);
  document.querySelectorAll('[data-view]').forEach(item=>{const name=item.dataset.view;const count=$('change-count');item.replaceChildren(icon(name),document.createTextNode(name==='status'?'파일 상태':'History'));if(name==='status')item.append(count);});
  const history=document.querySelector('[data-view="history"]');const search=button('Search',()=>{if(!state.repo)return;showView('search');$('dedicated-search-input')?.focus();},'view-button');search.id='search-nav';search.dataset.view='search';search.prepend(icon('search'));history.after(search);
  const filter=el('input');filter.type='search';filter.id='sidebar-filter';filter.placeholder='브랜치·태그 필터';filter.setAttribute('aria-label','사이드바 브랜치와 태그 필터');filter.oninput=filterSidebar;search.after(filter);
  $('file-filter').oninput=renderStatus;$('file-mode').onchange=renderStatus;
  document.addEventListener('keydown',event=>{if(!(event.ctrlKey||event.metaKey)||!['1','2','3'].includes(event.key)||$('action-dialog').open)return;event.preventDefault();if(event.key==='3')search.click();else document.querySelector(`[data-view="${event.key==='1'?'status':'history'}"]`).click();});
}
setupChrome();renderTabs();updateEnabled();clearCommit();
window.SourceTleem={$,state,api,mutate,refresh,openRepo,dialog,closeDialog,confirmAction,notice,run,el,button,icon,svgNode,placeholder,pathsFor,staged,unstaged,showView,loadHistory,selectCommit,showDiff,showBlame,showFileHistory,resolveConflictDialog,branchDialog,stashDialog,remoteDialog,repoDialog,renderStatus,renderFiles,renderDiff,renderHistory,renderTabs,saveDraft,updateEnabled,getCommand:()=>command,setCommand:fn=>{command=fn;},getTransportDialog:()=>transportDialog,setTransportDialog:fn=>{transportDialog=fn;},getGitFlowDialog:()=>gitFlowDialog,setGitFlowDialog:fn=>{gitFlowDialog=fn;},getRenderFiles:()=>renderFiles,setRenderFiles:fn=>{renderFiles=fn;},getRenderDiff:()=>renderDiff,setRenderDiff:fn=>{renderDiff=fn;},getRenderHistory:()=>renderHistory,setRenderHistory:fn=>{renderHistory=fn;},getShowDiff:()=>showDiff,setShowDiff:fn=>{showDiff=fn;}};
window.electronAPI?.onCommand?.(name=>{if(state.busy||$('action-dialog').open)return;if(['open','clone','init'].includes(name))repoDialog(name);else if(name==='search')$('search-nav').click();else if(['status','history'].includes(name))document.querySelector(`[data-view="${name}"]`).click();else command(name);});
void(async()=>{const response=await fetch('/api/session');if(!response.ok)throw new Error('앱 세션을 시작하지 못했습니다.');const body=await response.json();state.token=body.token||body.result?.token;if(!state.token)throw new Error('앱 보안 토큰이 없습니다.');const initial=new URL(location.href).searchParams.get('repo');let savedLast='';try{savedLast=localStorage.getItem('sourcetleem.lastRepo')||'';}catch{}const autoRepo=initial||(savedLast&&bookmarks.includes(savedLast)?savedLast:bookmarks[0]||'');if(autoRepo)await runSoft('저장소 열기',()=>openRepo(autoRepo));})().catch(notice);
