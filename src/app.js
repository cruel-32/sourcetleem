"use strict";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const git = require("./gitService");
const jobs = require("./processManager");
const store = require("./store");
const hosting = require("./hostingService");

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
  app.get("/api/history", route(req => git.history(repo(req), {
    limit:req.query.limit ? Number(req.query.limit) : 200,
    skip:req.query.skip ? Number(req.query.skip) : 0,
    search:req.query.search,
    ref:req.query.ref,
    author:req.query.author,
    pickaxe:req.query.pickaxe,
    since:req.query.since,
    until:req.query.until,
    sha:req.query.sha
  })));
  app.get("/api/diff", route(req => git.diff(repo(req), {
    path:req.query.path,
    staged:req.query.staged === "true",
    commit:req.query.commit,
    ignoreWhitespace:req.query.ignoreWhitespace === "true",
    contextLines:req.query.contextLines !== undefined && req.query.contextLines !== "" ? Number(req.query.contextLines) : 3
  })));
  app.get("/api/image-diff", route(req => git.imageDiff(repo(req), {path:req.query.path,staged:req.query.staged === "true",commit:req.query.commit})));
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
  app.post("/api/undo-last-commit", route(req => git.undoLastCommit(repo(req))));
  app.post("/api/discard-all", route(req => git.discardAll(repo(req))));
  app.get("/api/stash-show", route(req => git.stashShow(repo(req), { ref: req.query.ref || "stash@{0}" })));
  app.get("/api/conflict-blocks", route(req => git.conflictBlocks(repo(req), { path: req.query.path })));
  app.post("/api/resolve-conflict-block", route(req => git.resolveConflictBlock(repo(req), req.body)));
  app.post("/api/stage-patch", route(req => git.stagePatch(repo(req),req.body)));
  app.post("/api/discard-patch", route(req => git.discardPatch(repo(req),req.body)));
  app.get("/api/compare-commits", route(req => git.compareCommits(repo(req),{base:req.query.base,target:req.query.target})));
  app.get("/api/compare-diff", route(req => git.compareDiff(repo(req),{base:req.query.base,target:req.query.target,path:req.query.path,ignoreWhitespace:req.query.ignoreWhitespace === "true",contextLines:req.query.contextLines !== undefined && req.query.contextLines !== "" ? Number(req.query.contextLines) : 3})));
  app.get("/api/patch/create", route(req => git.createPatch(repo(req),{commit:req.query.commit,staged:req.query.staged === "true"})));
  app.post("/api/patch/apply", route(req => git.applyPatch(repo(req),req.body)));
  app.post("/api/submodules/add", route(req => git.addSubmodule(repo(req),req.body)));
  app.post("/api/submodules/remove", route(req => git.removeSubmodule(repo(req),req.body)));
  app.post("/api/lfs/action", route(req => git.lfsAction(repo(req),req.body)));
  app.get("/api/worktrees", route(req => git.worktrees(repo(req))));
  app.post("/api/worktrees/add", route(req => git.addWorktree(repo(req),req.body)));
  app.post("/api/worktrees/remove", route(req => git.removeWorktree(repo(req),req.body)));
  app.get("/api/ssh-keys", route(() => git.sshKeys()));
  app.post("/api/ssh-keys/generate", route(req => git.generateSshKey(req.body || {})));
  app.post("/api/remote", route(req => git.manageRemote(repo(req),req.body)));
  app.post("/api/delete-branch", route(req => git.deleteBranch(repo(req),req.body)));
  app.post("/api/rename-branch", route(req => git.renameBranch(repo(req),req.body)));
  app.post("/api/resolve-conflict", route(req => git.resolveConflict(repo(req),req.body)));
  app.get("/api/file-history", route(req => git.fileHistory(repo(req),{path:req.query.path,limit:req.query.limit ? Number(req.query.limit) : 200})));
  app.get("/api/blame", route(req => git.blame(repo(req),{path:req.query.path,ref:req.query.ref})));
  app.get("/api/recent-messages", route(req => git.recentMessages(repo(req),{limit:req.query.limit ? Number(req.query.limit) : 20})));
  app.get("/api/remote-branches", route(req => git.remoteBranches(repo(req),{remote:req.query.remote})));
  app.get("/api/submodules", route(req => git.submodules(repo(req))));
  app.get("/api/submodules/push-check", route(req => git.checkSubmodulesForPush(repo(req))));
  app.post("/api/submodules", route(req => git.updateSubmodules(repo(req),req.body)));
  app.get("/api/lfs", route(req => git.lfsInfo(repo(req))));
  app.post("/api/lfs", route(req => git.lfs(repo(req),req.body)));
  app.post("/api/delete-untracked", route(req => git.deleteUntracked(repo(req),req.body.paths)));
  app.post("/api/ignore", route(req => git.ignorePaths(repo(req),req.body)));
  app.post("/api/delete-tag", route(req => git.deleteTag(repo(req),req.body)));
  app.get("/api/rebase-plan", route(req => git.rebasePlan(repo(req),{base:req.query.base})));
  app.post("/api/interactive-rebase", route(req => git.interactiveRebase(repo(req),req.body)));
  app.post("/api/jobs/start", route(async req => {
    const kind = req.body.kind;
    if (["fetch", "pull", "push"].includes(kind)) {
      const dir = repo(req);
      const args = await git.buildTransportArgs(dir, kind, req.body);
      return jobs.startGitJob({ label: { fetch: "패치", pull: "Pull", push: "Push" }[kind], cwd: dir, args });
    }
    if (kind === "clone") {
      const target = inputPath(req);
      const url = typeof req.body.url === "string" ? req.body.url.trim() : "";
      if (!url || url.includes("\0") || url.startsWith("-")) throw new Error("올바른 원격 저장소 URL을 입력하세요.");
      try { if (fs.readdirSync(target).length) throw new Error("Clone destination must be empty"); } catch (e) { if (e.code !== "ENOENT") throw e; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const cloneArgs = ["clone", "--progress"];
      if (req.body.recurseSubmodules) cloneArgs.push("--recurse-submodules");
      if (typeof req.body.branch === "string" && req.body.branch.trim() && !req.body.branch.trim().startsWith("-") && !req.body.branch.includes("\0")) {
        cloneArgs.push("--branch", req.body.branch.trim());
      }
      cloneArgs.push("--", url, target);
      return jobs.startGitJob({
        label: "저장소 복제",
        cwd: path.dirname(target),
        args: cloneArgs,
        onComplete: async () => {
          const dir = fs.realpathSync(await git.validateRepository(target));
          repositories.add(dir);
        }
      });
    }
    if (kind === "submodules") {
      const dir = repo(req);
      const recursive = req.body.recursive !== false;
      const args = ["submodule", "update", "--init", ...(recursive ? ["--recursive"] : [])];
      return jobs.startGitJob({ label: "서브모듈 업데이트", cwd: dir, args });
    }
    throw new Error("지원하지 않는 백그라운드 작업입니다.");
  }));
  app.get("/api/jobs", route(() => jobs.listJobs()));
  app.get("/api/jobs/:id", route(req => jobs.getJob(req.params.id)));
  app.post("/api/jobs/:id/cancel", route(req => jobs.cancelJob(req.params.id)));
  app.get("/api/git-info", route(() => git.gitInfo()));
  app.get("/api/app-version", route(() => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
    return { name: pkg.productName || pkg.name, version: pkg.version, releasesUrl: "https://github.com/cruel-32/sourcetleem/releases/latest" };
  }));
  app.get("/api/app-store", route(async () => {
    const data = await store.readStore();
    return { ...data, hostingAccounts: store.sanitizeAccounts(data.hostingAccounts) };
  }));
  app.post("/api/app-settings", route(req => store.updateSettings(req.body || {})));
  app.post("/api/bookmarks", route(req => store.saveBookmarks(req.body || {})));
  app.post("/api/custom-actions", route(req => store.saveCustomAction(req.body || {})));
  app.post("/api/custom-actions/run", route(async req => {
    const dir = repo(req);
    const data = await store.readStore();
    const action = data.customActions.find(a => a.id === req.body.id);
    if (!action) throw new Error("사용자 지정 액션을 찾을 수 없습니다.");
    return git.runCustomAction(dir, { command: action.command, args: action.args, file: req.body.file, sha: req.body.sha, branch: req.body.branch });
  }));
  app.post("/api/hosting-accounts", route(req => store.saveHostingAccount(req.body || {})));
  app.get("/api/hosting-repos", route(async req => {
    const account = await store.getHostingAccountSecret(req.query.accountId);
    return hosting.listHostingRepos(account, req.query.q || "");
  }));
  app.get("/api/pr-url", route(async req => {
    const dir = repo(req);
    const remotes = await git.remotes(dir);
    const status = await git.status(dir);
    const remote = remotes.find(r => r.name === (req.query.remote || "origin")) || remotes[0];
    const branch = req.query.branch || status.branch;
    const url = hosting.buildPullRequestUrl(remote?.url, branch);
    if (!url) throw new Error("이 원격 저장소에서 Pull Request URL을 생성할 수 없습니다.");
    return { url };
  }));
  app.use("/api", (req,res) => res.status(404).json({ok:false,error:"지원하지 않는 API입니다."}));
  app.use(express.static(path.join(__dirname,"..","public")));
  app.use((error,req,res,next) => res.status(400).json({ok:false,error:error.type === "entity.parse.failed" ? "올바른 JSON 요청이 필요합니다." : error.message}));
  return app;
}
module.exports = {createApp};

