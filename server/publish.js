// Git operations for the editor, in pure JS (isomorphic-git), so no git install is needed.
// Only content paths are ever staged: the JSON data file and the public media folder.

import fs from 'fs';
import path from 'path';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { contentMergeDriver } from './jsonMerge.js';

// Exactly the content: the data file and the media folder (never code, even if it lives next to them).
export const CONTENT_PATHS = ['src/data/portfolioData.json', 'public'];

/** git@github.com:owner/repo.git or ssh://git@github.com/owner/repo → https://github.com/owner/repo.git */
export function toHttpsUrl(url) {
  if (!url) return '';
  const trimmed = url.trim();
  const scp = trimmed.match(/^[\w.-]+@([^:/]+):(.+)$/);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const ssh = trimmed.match(/^ssh:\/\/[\w.-]+@([^/:]+)(?::\d+)?\/(.+)$/);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return trimmed;
}

function friendlyGitError(error) {
  const status = error?.data?.statusCode;
  if (error?.code === 'HttpError' && (status === 401 || status === 403)) {
    return new Error('GitHub refused the access token. Check the token in Settings (it needs Contents: read & write on this repository).');
  }
  if (error?.code === 'HttpError' && status === 404) {
    return new Error('Repository not found. Check the repository URL in Settings, and that the token can access it.');
  }
  if (error?.code === 'MergeConflictError') {
    return new Error(
      'The website was changed elsewhere in the same places you edited, so your changes could not be combined automatically. ' +
        'Your changes are saved on this computer; ask the developer to help publish them.'
    );
  }
  if (error?.code === 'PushRejectedError') {
    return new Error('GitHub rejected the update because the website changed in the meantime. Please press Publish again.');
  }
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT'].includes(error?.code)) {
    return new Error('Cannot reach GitHub. Check the internet connection and try again.');
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * @param {object} opts
 * @param {string} opts.repoRoot           working tree
 * @param {() => object} opts.getGithub    returns { repoUrl, branch, token, authorName, authorEmail }
 * @param {boolean} [opts.managed=false]   true for the desktop app's own clone: allowed to merge
 *                                          remote changes into the working tree. False for a developer
 *                                          checkout, where we never touch files outside a commit + push.
 */
export function createPublisher({ repoRoot, getGithub, managed = false }) {
  const dir = repoRoot;
  let busy = null; // name of the running operation, to refuse overlapping ones

  function github() {
    const gh = getGithub() || {};
    const url = toHttpsUrl(gh.repoUrl);
    if (!url) throw new Error('Set the GitHub repository URL in Settings first.');
    if (!gh.token) throw new Error('Add a GitHub access token in Settings first.');
    return {
      ...gh,
      url,
      branch: gh.branch || 'main',
      author: { name: gh.authorName || 'Portfolio Editor', email: gh.authorEmail || 'editor@users.noreply.github.com' },
      onAuth: () => ({ username: 'x-access-token', password: gh.token }),
    };
  }

  async function exclusive(name, fn) {
    if (busy) throw new Error(`Please wait: ${busy} is still running.`);
    busy = name;
    try {
      return await fn();
    } catch (error) {
      throw friendlyGitError(error);
    } finally {
      busy = null;
    }
  }

  async function changedFiles() {
    const rows = await git.statusMatrix({ fs, dir, filepaths: CONTENT_PATHS });
    const changes = [];
    for (const [filepath, head, workdir] of rows) {
      if (head === 0 && workdir !== 0) changes.push({ path: filepath, change: 'added' });
      else if (head === 1 && workdir === 0) changes.push({ path: filepath, change: 'deleted' });
      else if (workdir === 2) changes.push({ path: filepath, change: 'modified' });
    }
    return changes;
  }

  async function resolve(ref) {
    try {
      return await git.resolveRef({ fs, dir, ref });
    } catch {
      return null;
    }
  }

  /** Local commits on the branch that are not on the remote-tracking branch (as of the last fetch). */
  async function unpushedCommits(branch) {
    const local = await resolve(`refs/heads/${branch}`);
    const remote = await resolve(`refs/remotes/origin/${branch}`);
    if (!local || !remote || local === remote) return [];
    const commits = await git.log({ fs, dir, ref: local, depth: 30 });
    const out = [];
    for (const c of commits) {
      if (c.oid === remote) break;
      if (await git.isDescendent({ fs, dir, oid: remote, ancestor: c.oid, depth: 200 }).catch(() => false)) break;
      out.push({ oid: c.oid, message: c.commit.message.split('\n')[0] });
    }
    return out;
  }

  async function status() {
    const gh = getGithub() || {};
    const branch = gh.branch || 'main';
    const [changes, unpushed] = await Promise.all([changedFiles(), unpushedCommits(branch)]);
    return {
      busy,
      branch,
      changes,
      unpushedCommits: unpushed,
      count: changes.length + unpushed.length,
      configured: Boolean(gh.repoUrl && gh.token),
    };
  }

  // Site version: a number in the data file, raised by one on every publish, with the time of that
  // publish. The website shows both in the footer and the number in /version.json, so anyone can see
  // which publish is online and since when.
  const DATA_FILE = 'src/data/portfolioData.json';
  const toVersion = (data) => (Number.isInteger(data?.siteVersion) && data.siteVersion > 0 ? data.siteVersion : 0);

  function readWorkingVersion() {
    try {
      return toVersion(JSON.parse(fs.readFileSync(path.join(dir, DATA_FILE), 'utf-8')));
    } catch {
      return 0;
    }
  }

  function writeWorkingVersion(version) {
    const file = path.join(dir, DATA_FILE);
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    data.siteVersion = version;
    data.siteVersionPublishedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
  }

  async function versionAt(oid) {
    if (!oid) return 0;
    try {
      const { blob } = await git.readBlob({ fs, dir, oid, filepath: DATA_FILE });
      return toVersion(JSON.parse(Buffer.from(blob).toString('utf-8')));
    } catch {
      return 0;
    }
  }

  async function fetchRemote(gh) {
    // With singleBranch, isomorphic-git tells the server it "has" only the tip of `ref`.
    // Using our local branch there breaks as soon as it holds a commit GitHub has never seen
    // (e.g. a publish whose push failed): GitHub then resends the whole repository, which
    // takes many minutes. The remote-tracking ref is a commit GitHub knows, so only the new
    // objects come down. `remoteRef` still selects the branch to fetch.
    const tracking = `refs/remotes/origin/${gh.branch}`;
    const hasTracking = await git.resolveRef({ fs, dir, ref: tracking }).then(() => true, () => false);
    await git.fetch({
      fs,
      http,
      dir,
      url: gh.url,
      remote: 'origin',
      ref: hasTracking ? tracking : gh.branch,
      remoteRef: gh.branch,
      singleBranch: true,
      tags: false,
      onAuth: gh.onAuth,
    });
    return resolve(`refs/remotes/origin/${gh.branch}`);
  }

  /** Bring in remote commits. Assumes content paths have no uncommitted changes. */
  async function integrateRemote(gh, remoteOid) {
    const localOid = await resolve(`refs/heads/${gh.branch}`);
    if (!remoteOid || localOid === remoteOid) return { merged: false };
    if (await git.isDescendent({ fs, dir, oid: localOid, ancestor: remoteOid, depth: -1 })) {
      return { merged: false }; // we are ahead: nothing to bring in
    }
    if (!managed) {
      throw new Error(
        `The remote ${gh.branch} branch has commits this checkout does not have. Run "git pull" in the project folder, then publish again.`
      );
    }
    const result = await git.merge({
      fs,
      dir,
      ours: gh.branch,
      theirs: `refs/remotes/origin/${gh.branch}`,
      author: gh.author,
      committer: gh.author,
      message: `Merge website updates from ${gh.branch}`,
      abortOnConflict: true,
      mergeDriver: contentMergeDriver,
    });
    // merge() moves the branch ref; bring the working tree in line with it.
    await git.checkout({ fs, dir, ref: gh.branch });
    return { merged: true, fastForward: Boolean(result.fastForward) };
  }

  /**
   * Commit content changes, combine with any remote updates, push.
   * @returns {{ commit: string, files: number, merged: boolean }}
   */
  function publish({ message } = {}) {
    return exclusive('publishing', async () => {
      const gh = github();
      // Latest remote state first, so the new version number is above anything published elsewhere.
      const remoteOid = await fetchRemote(gh);
      let changes = await changedFiles();
      let version = null;

      if (changes.length) {
        const headOid = await resolve(`refs/heads/${gh.branch}`);
        version =
          Math.max(readWorkingVersion(), await versionAt(headOid), await versionAt(remoteOid)) + 1;
        writeWorkingVersion(version);
        changes = await changedFiles(); // the data file may only now be modified (image-only edits)
        for (const { path: filepath, change } of changes) {
          if (change === 'deleted') await git.remove({ fs, dir, filepath });
          else await git.add({ fs, dir, filepath });
        }
        const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
        await git.commit({
          fs,
          dir,
          message: `${message?.trim() || `Content update – ${date}`} (v${version})`,
          author: gh.author,
          committer: gh.author,
        });
      }

      const { merged } = await integrateRemote(gh, remoteOid);

      const localOid = await resolve(`refs/heads/${gh.branch}`);
      if (localOid === remoteOid) {
        return { commit: localOid, files: 0, merged, nothingToPublish: true };
      }

      const result = await git.push({
        fs,
        http,
        dir,
        url: gh.url,
        remote: 'origin',
        ref: gh.branch,
        onAuth: gh.onAuth,
      });
      if (!result.ok) {
        const reason = Object.values(result.refs || {}).find((r) => !r.ok)?.error || result.error || 'unknown error';
        throw new Error(`GitHub did not accept the update: ${reason}`);
      }
      // Nothing new to commit but earlier commits pushed now: their version is the one going live.
      if (version === null) version = await versionAt(localOid);
      return { commit: localOid, version, files: changes.length, merged };
    });
  }

  /** Throw away all unpublished (uncommitted) content changes. */
  function discard() {
    return exclusive('discarding changes', async () => {
      const changes = await changedFiles();
      const gh = getGithub() || {};
      const branch = gh.branch || 'main';
      for (const { path: filepath } of changes) {
        await git.resetIndex({ fs, dir, filepath }).catch(() => {});
      }
      const added = changes.filter((c) => c.change === 'added');
      for (const { path: filepath } of added) {
        const abs = path.join(dir, filepath);
        fs.rmSync(abs, { force: true });
        // Remove directories left empty (e.g. a new work's folder), staying inside public/.
        let parent = path.dirname(abs);
        const stop = path.join(dir, 'public');
        while (parent.startsWith(stop + path.sep) && fs.existsSync(parent) && fs.readdirSync(parent).length === 0) {
          fs.rmdirSync(parent);
          parent = path.dirname(parent);
        }
      }
      const restore = changes.filter((c) => c.change !== 'added').map((c) => c.path);
      if (restore.length) {
        await git.checkout({ fs, dir, ref: branch, filepaths: restore, force: true, noUpdateHead: true });
      }
      return { discarded: changes.length };
    });
  }

  /**
   * On app start: fast-forward to the latest remote version when it is safe
   * (no local edits, no unpushed commits). Otherwise leave everything for Publish to combine.
   */
  function pullLatest() {
    return exclusive('updating', async () => {
      const gh = github();
      const remoteOid = await fetchRemote(gh);
      const localOid = await resolve(`refs/heads/${gh.branch}`);
      if (!remoteOid || remoteOid === localOid) return { updated: false };
      if (!managed) return { updated: false, behind: true };
      if ((await changedFiles()).length) return { updated: false, reason: 'local changes' };
      if (!(await git.isDescendent({ fs, dir, oid: remoteOid, ancestor: localOid, depth: -1 }))) {
        return { updated: false, reason: 'local commits' };
      }
      await git.merge({ fs, dir, ours: gh.branch, theirs: `refs/remotes/origin/${gh.branch}`, fastForwardOnly: true });
      await git.checkout({ fs, dir, ref: gh.branch });
      return { updated: true };
    });
  }

  /** Does commit `newer` contain `older`? null if `newer` is not in the local history. */
  async function includes(newer, older) {
    if (newer === older) return true;
    try {
      await git.readCommit({ fs, dir, oid: newer });
    } catch {
      return null;
    }
    return git.isDescendent({ fs, dir, oid: newer, ancestor: older, depth: -1 });
  }

  return { status, publish, discard, pullLatest, includes, isBusy: () => busy };
}

/** First-run clone of the website repository into `dir`. */
export async function cloneRepo({ dir, repoUrl, branch = 'main', token, onProgress }) {
  const url = toHttpsUrl(repoUrl);
  const tmp = `${dir}.partial`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    await git.clone({
      fs,
      http,
      dir: tmp,
      url,
      ref: branch,
      singleBranch: true,
      onAuth: () => ({ username: 'x-access-token', password: token }),
      onProgress,
    });
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw friendlyGitError(error);
  }
}

export function isRepo(dir) {
  return fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'src', 'data', 'portfolioData.json'));
}
