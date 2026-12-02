"use strict";
// Compatibility for the original demo API. Git semantics take priority over
// reproducing LibGit2Sharp's internal optimization in a different language.
const git = require("../gitService");
async function currentBranch(dir) {
  const state = await git.status(dir);
  return state.branch === "(detached)" ? null : state.branch;
}
async function status(dir) {
  return (await git.status(dir)).files.map(file => ({
    ...file, filepath:file.path,
    state:file.conflicted ? "conflicted" : file.index === "?" ? "untracked" :
      file.index !== " " ? "staged" : file.worktree === "D" ? "deleted" : "modified"
  }));
}
async function commitAll(dir,message) {
  const changed = (await git.status(dir)).files;
  if(changed.length) await git.stage(dir,[...new Set(changed.flatMap(f=>f.originalPath ? [f.path,f.originalPath] : [f.path]))]);
  await git.commit(dir,{message});
  return {sha:(await git.status(dir)).oid,filesChanged:changed.length};
}
module.exports = {
  id:"process", currentBranch,status,commitAll,
  isValid: async dir=>{try{await git.validateRepository(dir);return true;}catch{return false;}},
  log: async(dir,depth=20)=>(await git.history(dir,{limit:depth})).map(c=>({...c,message:c.subject})),
  checkout:git.checkout,
  createBranch:(dir,name)=>git.createBranch(dir,{name}),
  listBranches:async dir=>(await git.branches(dir)).filter(b=>!b.remote).map(b=>b.name),
  listRemotes:git.remotes,
  fetch:(dir,remote="origin")=>git.fetch(dir,{remote}),
  pull:(dir,remote="origin",ref)=>git.pull(dir,{remote,ref}),
  push:(dir,remote="origin",ref)=>git.push(dir,{remote,ref})
};

