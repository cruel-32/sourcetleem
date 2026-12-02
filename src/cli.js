#!/usr/bin/env node
"use strict";
/**
 * 하이브리드 Git 엔진 CLI 데모.
 * 사용법: node src/cli.js <repo경로> <명령> [...인자]
 *
 *   status
 *   log [depth]
 *   commit "<메시지>"
 *   checkout <브랜치>
 *   branch <새이름>
 *   fetch [remote]
 *   pull [remote] [ref]
 *   push [remote] [ref]
 */
const path = require("path");
const engine = require("./hybridEngine");
const git = require("./gitService");

function printDecision({ engineUsed, reason }) {
  const label = engineUsed === "native" ? "libgit2 대역(native, 인프로세스)" : "git.exe 대역(process, 서브프로세스)";
  console.log(`[엔진: ${label} · 이유: ${reason}]`);
}

async function main() {
  const [, , repoArg, cmd, ...args] = process.argv;
  if (!repoArg || !cmd) {
    console.log("사용법: node src/cli.js <repo경로> <status|log|commit|checkout|branch|fetch|pull|push> [...인자]");
    process.exit(1);
  }
  const dir = path.resolve(repoArg);

  let out;
  switch (cmd) {
    case "status":
      out = await engine.status(dir);
      printDecision(out);
      console.table(out.result);
      break;
    case "log":
      out = await engine.log(dir, args[0] ? Number(args[0]) : undefined);
      printDecision(out);
      console.table(out.result);
      break;
    case "commit":
      console.log(await git.commit(dir,{message:args[0]}));
      break;
    case "stage":
      console.log(await git.stage(dir,args));
      break;
    case "unstage":
      console.log(await git.unstage(dir,args));
      break;
    case "checkout":
      out = await engine.checkout(dir, args[0]);
      printDecision(out);
      console.log(out.result);
      break;
    case "branch":
      out = await engine.createBranch(dir, args[0]);
      printDecision(out);
      console.log(out.result);
      break;
    case "fetch":
      out = await engine.fetch(dir, args[0] || "origin");
      printDecision(out);
      console.log(out.result);
      break;
    case "pull":
      out = await engine.pull(dir, args[0] || "origin", args[1]);
      printDecision(out);
      console.log(out.result);
      break;
    case "push":
      out = await engine.push(dir, args[0] || "origin", args[1]);
      printDecision(out);
      console.log(out.result);
      break;
    default:
      console.error(`알 수 없는 명령: ${cmd}`);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("오류:", err.message);
  process.exit(1);
});
