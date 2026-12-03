"use strict";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const git = require("./gitService");

function createApp() {
  const app = express();
  const token = crypto.randomBytes(32).toString("hex");
  const repositories = new Set();
  app.locals.isRegisteredRepository = value => { try { return repositories.has(fs.realpathSync(value)); } catch { return false; } };
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
    });
    let host;
    try { host = new URL("http://" + req.headers.host); } catch { return res.status(403).json({ok:false,error:"허용되지 않은 호스트입니다."}); }
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host.hostname) || Number(host.port || 80) !== req.socket.localPort) {
      return res.status(403).json({ok:false,error:"로컬 앱 주소로 접속하세요."});
    }
    if (req.headers.origin && req.headers.origin !== host.origin) {
      return res.status(403).json({ok:false,error:"다른 출처의 요청은 허용하지 않습니다."});
    }
    if (req.headers["sec-fetch-site"] === "cross-site") {
      return res.status(403).json({ok:false,error:"다른 사이트의 요청은 허용하지 않습니다."});
    }
    next();
  });
  app.use(express.json({limit:"1mb", strict:true}));
  app.get("/api/session", (req, res) => res.json({ok:true,token}));
  app.use("/api", (req, res, next) => {
    const supplied = req.get("X-App-Token") || "";
    if (Buffer.byteLength(supplied) !== Buffer.byteLength(token) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) {
      return res.status(401).json({ok:false,error:"앱 세션이 만료되었습니다. 새로고침하세요."});
    }
    next();
  });
  const route = fn => async (req, res) => {
    try { res.json({ok:true,result:(await fn(req)) ?? null}); }
    catch (error) { res.status(error.status || 400).json({ok:false,error:error.message}); }
  };
  function inputPath(req) {
    const value = req.query.repo || req.body?.repo;
    if (typeof value !== "string" || !value.trim() || value.includes("\0")) throw new Error("저장소 경로를 입력하세요.");
    return path.resolve(value);
  }
  function repo(req) {
    const dir = fs.realpathSync(inputPath(req));
    if (!repositories.has(dir)) throw new Error("먼저 앱에서 이 저장소를 열어 주세요.");
    return dir;
  }
  app.post("/api/open", route(async req => {
    const dir = fs.realpathSync(await git.validateRepository(inputPath(req)));
    repositories.add(dir);
    return {repo:dir};
  }));
  for (const name of ["init", "clone"]) app.post("/api/" + name, route(async req => {
    const target = inputPath(req);
    if (name === "clone") await git.clone(target, {url:req.body.url});
    else await git.init(target);
    const dir = fs.realpathSync(await git.validateRepository(target));
    repositories.add(dir);
    return {repo:dir};
  }));
  app.get("/api/status", route(req => git.status(repo(req))));
  app.get("/api/history", route(req => git.history(repo(req), {limit:req.query.limit ? Number(req.query.limit) : 200, skip:req.query.skip ? Number(req.query.skip) : 0, search:req.query.search, ref:req.query.ref})));
  app.get("/api/diff", route(req => git.diff(repo(req), {path:req.query.path,staged:req.query.staged === "true",commit:req.query.commit})));
  app.get("/api/commit-files", route(req => git.commitFiles(repo(req), req.query.commit)));
  for (const name of ["branches", "remotes", "tags", "stashes"]) app.get("/api/" + name, route(req => git[name](repo(req))));
  app.get("/api/config", route(req => git.getConfig(repo(req))));
  app.post("/api/config", route(req => git.setConfig(repo(req),req.body)));
  app.get("/api/external-tools", route(req => git.externalTools(repo(req))));
  app.post("/api/external-tools", route(req => git.setExternalTools(repo(req),req.body)));
  app.post("/api/open-tool", route(req => git.openExternalTool(repo(req),req.body)));
  app.get("/api/gitflow", route(req => git.gitFlowInfo(repo(req))));
  app.post("/api/gitflow/config", route(req => git.configureGitFlow(repo(req),req.body)));
  app.post("/api/gitflow", route(req => git.gitFlow(repo(req),req.body)));
  for (const name of ["stage","unstage","discard"]) app.post("/api/" + name, route(req => git[name](repo(req),req.body.paths)));
  app.post("/api/checkout", route(req => git.checkout(repo(req),req.body.ref)));
  app.post("/api/branch", route(req => git.createBranch(repo(req),req.body)));
  for (const name of ["commit","fetch","pull","push","stash","merge","rebase","revert","tag","reset"]) {
    app.post("/api/" + name, route(req => git[name](repo(req),req.body)));
  }
  app.post("/api/cherry-pick", route(req => git.cherryPick(repo(req),req.body)));
  app.post("/api/stage-patch", route(req => git.stagePatch(repo(req),req.body)));
  app.post("/api/remote", route(req => git.manageRemote(repo(req),req.body)));
  app.post("/api/delete-branch", route(req => git.deleteBranch(repo(req),req.body)));
  app.post("/api/rename-branch", route(req => git.renameBranch(repo(req),req.body)));
  app.post("/api/resolve-conflict", route(req => git.resolveConflict(repo(req),req.body)));
  app.get("/api/file-history", route(req => git.fileHistory(repo(req),{path:req.query.path,limit:req.query.limit ? Number(req.query.limit) : 200})));
  app.get("/api/submodules", route(req => git.submodules(repo(req))));
  app.post("/api/submodules", route(req => git.updateSubmodules(repo(req),req.body)));
  app.get("/api/lfs", route(req => git.lfsInfo(repo(req))));
  app.post("/api/lfs", route(req => git.lfs(repo(req),req.body)));
  app.use("/api", (req,res) => res.status(404).json({ok:false,error:"지원하지 않는 API입니다."}));
  app.use(express.static(path.join(__dirname,"..","public")));
  app.use((error,req,res,next) => res.status(400).json({ok:false,error:error.type === "entity.parse.failed" ? "올바른 JSON 요청이 필요합니다." : error.message}));
  return app;
}
module.exports = {createApp};

