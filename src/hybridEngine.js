"use strict";
const processEngine = require("./engines/processEngine");
const decisionLog = [];
function record(dir,method) {
  decisionLog.unshift({at:new Date().toISOString(),dir,method,engine:"process",reason:"Git CLI compatibility"});
  if(decisionLog.length>100)decisionLog.length=100;
}
async function decide(dir) {
  record(dir,"decide");
  return {engine:processEngine,reason:"Git CLI compatibility"};
}
const api = {decide,getDecisionLog:()=>decisionLog.slice()};
for(const method of ["currentBranch","status","commitAll","log","checkout","createBranch","listBranches","listRemotes","fetch","pull","push"]) {
  api[method] = async(dir,...args)=>{
    record(dir,method);
    return {engineUsed:"process",reason:"Git CLI compatibility",result:await processEngine[method](dir,...args)};
  };
}
module.exports=api;

