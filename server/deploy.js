// Follows a publish until the public website runs it.
// Every site build writes /version.json with its site version and commit (scripts/write-version.mjs).
// Each publish raises the site version by one, so after a push we poll until the website reports
// that version or a higher one. Builds without a version fall back to comparing commits.

const POLL_MS = 5_000;
const toVersion = (v) => (Number.isInteger(v) && v > 0 ? v : null);
const SLOW_AFTER_MS = 8 * 60_000; // tell the user it's taking longer than usual
const GIVE_UP_AFTER_MS = 30 * 60_000;

/**
 * @param {object} opts
 * @param {() => string} opts.getSiteUrl                      public website address
 * @param {(newer: string, older: string) => Promise<boolean|null>} opts.includes  does commit `newer` contain
 *        `older`? null when `newer` is not known locally.
 * @param {(state: object) => void} opts.onChange
 */
export function createDeployTracker({ getSiteUrl, includes, onChange }) {
  let state = { status: 'idle' };
  let timer = null;
  let run = 0; // invalidates polls of an older publish

  const set = (patch) => {
    state = { ...state, ...patch };
    onChange?.(state);
  };

  /** Fetch the live site's build version. */
  async function readLiveVersion(siteUrl = getSiteUrl()) {
    const base = (siteUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('Set the website address in Settings.');
    const response = await fetch(`${base}/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return null; // site built before version tracking existed
    if (!response.ok) throw new Error(`The website answered ${response.status}.`);
    const data = await response.json();
    return data && (typeof data.commit === 'string' || toVersion(data.version)) ? data : null;
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  async function poll(id) {
    if (id !== run) return;
    const elapsed = Date.now() - state.startedAt;
    try {
      const live = await readLiveVersion(state.url);
      if (id !== run) return;
      const liveVersion = toVersion(live?.version);
      let isLive = false;
      if (state.version && liveVersion) {
        isLive = liveVersion >= state.version;
      } else if (live?.commit) {
        if (live.commit === state.commit) {
          isLive = true;
        } else if (live.commit !== state.previousCommit) {
          const relation = await includes(live.commit, state.commit).catch(() => null);
          // true: a later commit that contains ours. null: a commit unknown here, i.e. pushed from
          // elsewhere after our push (it then contains ours), if it was built after we published.
          isLive = relation === true || (relation === null && Date.parse(live.builtAt) > state.startedAt);
        }
      }
      set({ liveCommit: live?.commit || null, liveVersion, checkedAt: Date.now(), error: null });
      if (isLive) {
        stop();
        set({ status: 'live', liveAt: Date.now() });
        return;
      }
    } catch (error) {
      if (id !== run) return;
      set({ checkedAt: Date.now(), error: error.message });
    }
    if (elapsed > GIVE_UP_AFTER_MS) {
      stop();
      set({ status: 'timeout' });
      return;
    }
    if (elapsed > SLOW_AFTER_MS && state.status === 'building') set({ status: 'slow' });
    timer = setTimeout(() => poll(id), POLL_MS);
  }

  /** Start following a just-pushed commit. */
  async function track(commit, version = null) {
    stop();
    const id = ++run;
    const url = (getSiteUrl() || '').trim().replace(/\/+$/, '');
    if (!url) {
      set({ status: 'untracked', commit, version, startedAt: Date.now(), url: '', liveAt: null, error: null });
      return state;
    }
    set({ status: 'building', commit, version, previousCommit: null, url, startedAt: Date.now(), liveAt: null, liveCommit: null, liveVersion: null, error: null });
    // Remember what was live before, so an unknown newer build is not mistaken for ours.
    try {
      const before = await readLiveVersion(url);
      const previousCommit = before?.commit || null;
      if (id === run) set({ previousCommit, liveCommit: previousCommit, liveVersion: toVersion(before?.version) });
    } catch {
      // checked again while polling
    }
    if (id === run) timer = setTimeout(() => poll(id), POLL_MS);
    return state;
  }

  return {
    track,
    readLiveVersion,
    getState: () => state,
    dismiss: () => {
      stop();
      run++;
      set({ status: 'idle' });
    },
  };
}
