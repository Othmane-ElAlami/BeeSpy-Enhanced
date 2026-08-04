/**
 * BeeSpy — content script
 * Runs in MAIN world (see manifest.json)
 *
 * ── What this does ────────────────────────────────────────────────────────
 *  1. Wraps XMLHttpRequest to intercept incoming encounters data and outgoing votes.
 *  2. Renders a floating panel showing the full profile queue.
 *  3. Persists theme, font-size, panel position and size in localStorage.
 *
 * ── Transport layer ───────────────────────────────────────────────────────
 *  All mwebapi.phtml traffic uses XHR, NOT fetch.
 *  Outgoing vote body format (message_type 80):
 *    { "$gpb": "badoo.bma.BadooMessage", "body": [{
 *        "message_type": 80,
 *        "server_encounters_vote": { "person_id", "vote", "vote_source", "game_mode" }
 *    }]}
 *  vote values: 2 = YES · 3 = NO · 7 = SUPERSWIPE
 */

(function () {
  "use strict";

  // Only activate on Bumble. The explicit localhost flag supports the checked-in
  // integration harness without widening the extension's manifest matches.
  const isLocalTestHarness =
    window.__BEESPY_TEST__ === true &&
    /^(?:localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  if (
    !/(?:^|\.)bumble\.com$/.test(window.location.hostname) &&
    !isLocalTestHarness
  )
    return;

  // ── Config ────────────────────────────────────────────────────────────────
  const PANEL_ID = "bi-panel";
  const LIGHTBOX_ID = "bi-lightbox";
  const STORAGE_THEME = "bi-theme";
  const STORAGE_FONT = "bi-fontsize";
  const STORAGE_WIDTH = "bi-width";
  const STORAGE_HEIGHT = "bi-height";
  const STORAGE_POS_LEFT = "bi-pos-left";
  const STORAGE_POS_TOP = "bi-pos-top";
  const STORAGE_FILTERS = "bi-filters";
  const STORAGE_PREFS = "bi-preferences";
  const STORAGE_HISTORY = "bi-history";
  const STORAGE_HISTORY_LEGACY = "bi-session-history";
  const STORAGE_MODE = "bi-panel-mode";
  const STORAGE_PRIVACY = "bi-privacy-mode";
  const STORAGE_TAB = "bi-active-tab";
  const STORAGE_HISTORY_FILTERS = "bi-history-filters";
  const STORAGE_AUTO_SWIPE_SETTINGS = "bi-auto-swipe-settings";

  const MSG_HISTORY_LOAD = "__beespy_history_load__";
  const MSG_HISTORY_LOADED = "__beespy_history_loaded__";
  const MSG_HISTORY_SAVE = "__beespy_history_save__";
  const MSG_HISTORY_SAVED = "__beespy_history_saved__";
  const MSG_HISTORY_ERROR = "__beespy_history_error__";
  const MSG_EXPORT_REQUEST = "__beespy_export_request__";
  const MSG_EXPORT_PROGRESS = "__beespy_export_progress__";
  const MSG_EXPORT_DONE = "__beespy_export_done__";
  const MSG_EXPORT_ERROR = "__beespy_export_error__";
  const MSG_IMPORT_READY = "__beespy_import_ready__";
  const MSG_IMPORT_ERROR = "__beespy_import_error__";
  const MSG_CACHE_RESOLVE = "__beespy_cache_resolve__";
  const MSG_CACHE_RESOLVED = "__beespy_cache_resolved__";
  const MSG_HISTORY_MIGRATED = "__beespy_history_migrated__";
  const MSG_CACHE_STATUS = "__beespy_cache_status__";
  const MSG_CACHE_STATS = "__beespy_photo_cache_stats__";
  const MSG_CACHE_CLEAR = "__beespy_photo_cache_clear__";
  const MSG_VISUAL_TRAIN = "__beespy_visual_train__";
  const MSG_VISUAL_PROGRESS = "__beespy_visual_progress__";
  const MSG_VISUAL_RESULTS = "__beespy_visual_results__";
  const CACHE_REF = "beespy-cache:";
  const CACHE_PLACEHOLDER =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='320' viewBox='0 0 240 320'%3E%3Crect width='240' height='320' fill='%231a1a22'/%3E%3Ccircle cx='120' cy='145' r='28' fill='none' stroke='%2350506a' stroke-width='5'/%3E%3Cpath d='M92 190h56' stroke='%2350506a' stroke-width='5' stroke-linecap='round'/%3E%3C/svg%3E";

  const FONT_MIN = 9;
  const FONT_MAX = 18;
  const FONT_DEFAULT = 12;

  const PANEL_MIN_WIDTH = 220;
  const PANEL_MAX_WIDTH = 560;
  const PANEL_MIN_HEIGHT = 160;
  const PANEL_MODES = ["floating", "docked", "compact"];
  const PANEL_TABS = ["queue", "ai", "rules", "history", "fields"];
  const APP_VERSION = "1.6.0";
  const ACTION_FLASH_MS = 850;
  const AUTO_SWIPE_ACK_TIMEOUT_MS = 12000;
  const AUTO_SWIPE_RETRY_MS = 2400;
  const AUTO_SWIPE_MIN_GAP_MS = 1800;
  const AUTO_SWIPE_LOG_LIMIT = 100;
  const VOTE_REPORTED = "reported";
  const MSG_TRUSTED_CLICK_REQUEST = "__beespy_trusted_click_request__";
  const MSG_TRUSTED_CLICK_RESULT = "__beespy_trusted_click_result__";

  const DEFAULT_FILTERS = {
    voted: false,
    verified: false,
    fit: false,
  };

  const DEFAULT_HISTORY_FILTERS = {
    query: "",
    vote: "all",
    voted: false,
    verified: false,
    fit: false,
    favorite: false,
    date: "all",
    sort: "newest",
  };

  const DEFAULT_PREFS = {
    voted: true,
    verified: false,
    minScore: "60",
    minAge: "",
    maxAge: "",
    maxDistance: "",
    minPhotos: "",
    location: "",
    minHeight: "",
    maxHeight: "",
    lookingFor: "",
    drinking: "",
    smoking: "",
    kids: "",
    exercise: "",
    education: "",
    includeText: "",
    excludeText: "",
    noSmoking: false,
  };

  const DEFAULT_AUTO_SWIPE_SETTINGS = {
    confidence: 80,
    delaySeconds: 3,
    maxActions: 20,
  };

  const PREF_INPUTS = [
    ["minScore", "bi-pref-min-score"],
    ["minAge", "bi-pref-min-age"],
    ["maxAge", "bi-pref-max-age"],
    ["maxDistance", "bi-pref-max-distance"],
    ["minPhotos", "bi-pref-min-photos"],
    ["location", "bi-pref-location"],
    ["minHeight", "bi-pref-min-height"],
    ["maxHeight", "bi-pref-max-height"],
    ["lookingFor", "bi-pref-looking-for"],
    ["drinking", "bi-pref-drinking"],
    ["smoking", "bi-pref-smoking"],
    ["kids", "bi-pref-kids"],
    ["exercise", "bi-pref-exercise"],
    ["education", "bi-pref-education"],
    ["includeText", "bi-pref-include-text"],
    ["excludeText", "bi-pref-exclude-text"],
  ];

  const PREF_CHECKBOXES = [
    ["voted", "bi-pref-voted"],
    ["verified", "bi-pref-verified"],
    ["noSmoking", "bi-pref-no-smoking"],
  ];

  // ── Logging helpers ───────────────────────────────────────────────────────
  const _log = (...a) => console.log("[BeeSpy]", ...a);
  const _warn = (...a) => console.warn("[BeeSpy]", ...a);

  function _loadObject(storage, key, fallback) {
    try {
      const raw = storage.getItem(key);
      if (!raw) return Array.isArray(fallback) ? [] : { ...fallback };
      const parsed = JSON.parse(raw);
      if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : [];
      return parsed && typeof parsed === "object"
        ? { ...fallback, ...parsed }
        : { ...fallback };
    } catch (_) {
      return Array.isArray(fallback) ? [] : { ...fallback };
    }
  }

  function _saveObject(storage, key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function _safeJsonClone(value) {
    if (value === undefined) return undefined;
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_) {
      return null;
    }
  }

  function _personId(value) {
    if (value === null || value === undefined) return "";
    if (!["string", "number", "bigint"].includes(typeof value)) return "";
    return String(value).trim();
  }

  function _voteValue(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : value;
  }

  function _truthyFlag(value) {
    return value === true || value === 1 || value === "1" || value === "true";
  }

  function _isPhotoVerified(user = {}) {
    const status =
      user.verification_status ??
      user.verificationStatus ??
      user.photo_verification_status ??
      user.photoVerificationStatus;
    const numericStatus = Number(status);
    if (Number.isFinite(numericStatus)) return numericStatus > 1;

    const text = [
      status,
      user.verification_status_name,
      user.verificationStatusName,
      user.verification_status_text,
      user.verificationStatusText,
      user.photo_verification_status_name,
      user.photoVerificationStatusName,
    ]
      .map((value) => String(value || "").toLowerCase())
      .join(" ");

    if (
      /\b(unverified|not verified|not_verified|pending|none|failed|rejected)\b/.test(
        text,
      )
    )
      return false;
    if (
      /\b(verified|photo verified|photo_verified|approved|success)\b/.test(text)
    )
      return true;

    const directFlags = [
      user.is_verified,
      user.isVerified,
      user.verified,
      user.photo_verified,
      user.photoVerified,
      user.is_photo_verified,
      user.isPhotoVerified,
    ];
    return directFlags.some(_truthyFlag);
  }

  function _messageBodies(message) {
    if (Array.isArray(message?.body)) return message.body;
    return message?.body ? [message.body] : [];
  }

  function _samePersonId(a, b) {
    return _personId(a) === _personId(b);
  }

  function _uniquePersonIds(items) {
    const seen = new Set();
    return items.filter((item) => {
      const id = _personId(item?.person_id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  function _normalizeHistory(items) {
    return (Array.isArray(items) ? items : []).map((item, idx) => ({
      ...item,
      userId: _personId(item.userId),
      vote: _voteValue(item.vote),
      favorite: item.favorite === true,
      notes: String(item.notes || ""),
      tags: Array.from(
        new Set(
          (Array.isArray(item.tags) ? item.tags : String(item.tags || "").split(","))
            .map((tag) => String(tag || "").trim())
            .filter(Boolean),
        ),
      ),
      id:
        item.id ||
        `${_personId(item.userId) || "unknown"}-${item.at || Date.now()}-${idx}`,
    }));
  }

  function _loadHistory() {
    const saved = _normalizeHistory(
      _loadObject(localStorage, STORAGE_HISTORY, []),
    );
    const legacy = _normalizeHistory(
      _loadObject(sessionStorage, STORAGE_HISTORY_LEGACY, []),
    );
    if (!saved.length && legacy.length) {
      _saveObject(localStorage, STORAGE_HISTORY, legacy);
      return legacy;
    }
    return saved;
  }

  function _mergeHistory(localItems, remoteItems) {
    const byId = new Map();
    [
      ..._normalizeHistory(remoteItems),
      ..._normalizeHistory(localItems),
    ].forEach((item) => {
      byId.set(item.id, item);
    });
    return Array.from(byId.values()).sort(
      (a, b) => Number(b.at || 0) - Number(a.at || 0),
    );
  }

  // ── State ─────────────────────────────────────────────────────────────────
  const store = new Map();
  const order = [];
  let theme = localStorage.getItem(STORAGE_THEME) || "light";
  let fontSize = Math.min(
    FONT_MAX,
    Math.max(
      FONT_MIN,
      Number(localStorage.getItem(STORAGE_FONT)) || FONT_DEFAULT,
    ),
  );
  let searchQuery = "";
  let filters = _loadObject(localStorage, STORAGE_FILTERS, DEFAULT_FILTERS);
  let preferences = _loadObject(localStorage, STORAGE_PREFS, DEFAULT_PREFS);
  let history = _loadHistory();
  let historyFilters = _loadObject(
    localStorage,
    STORAGE_HISTORY_FILTERS,
    DEFAULT_HISTORY_FILTERS,
  );
  let autoSwipeSettings = _sanitizeAutoSwipeSettings(
    _loadObject(
      localStorage,
      STORAGE_AUTO_SWIPE_SETTINGS,
      DEFAULT_AUTO_SWIPE_SETTINGS,
    ),
  );
  let selectedHistoryIds = new Set();
  let exportInProgress = false;
  let pendingImport = null;
  const cachedPhotoData = new Map();
  const requestedCachedPhotos = new Set();
  const visualFeatureCache = new Map();
  const requestedVisualJobs = new Set();
  const visualTrainingState = {
    active: false,
    requestId: "",
    done: 0,
    total: 0,
    failed: 0,
    errors: [],
  };
  let photoCacheStats = { count: 0, bytes: 0 };
  let panelMode = PANEL_MODES.includes(localStorage.getItem(STORAGE_MODE))
    ? localStorage.getItem(STORAGE_MODE)
    : "floating";
  let activeTab = PANEL_TABS.includes(localStorage.getItem(STORAGE_TAB))
    ? localStorage.getItem(STORAGE_TAB)
    : "queue";
  let privacyMode = sessionStorage.getItem(STORAGE_PRIVACY) === "true";
  let quotaRemaining = null; // real server-side likes remaining
  let quotaMax = null; // highest quota seen = daily total
  let shortcutsAttached = false;
  const removalTimers = new Map();
  let aiModelCache = null;
  const autoSwipeState = {
    enabled: false,
    actions: 0,
    timer: null,
    ackTimer: null,
    pending: null,
    lastActionAt: 0,
    confirmUntil: 0,
    status: "Off",
    logs: [],
  };
  const diagnostics = {
    apiSeen: false,
    lastApiAt: null,
    lastStatus: null,
    lastBatchAt: null,
    lastBatchCount: 0,
    lastVoteAt: null,
    lastVoteLabel: "",
    parseErrors: 0,
    lastError: "",
    historySavedAt: null,
    historyStorage: "loading",
  };

  // ── JSON.parse patch — modify responses before the app reads them ─────────
  const _origParse = JSON.parse;
  JSON.parse = function (text, ...args) {
    const r = _origParse.call(this, text, ...args);
    // Capture real quota before spoofing, then spoof so the blocker never fires
    const quota = _messageBodies(r)
      .map((item) => item?.client_encounters?.quota)
      .find((value) => value && typeof value.yes_votes_quota === "number");
    if (quota && typeof quota.yes_votes_quota === "number") {
      quotaRemaining = quota.yes_votes_quota;
      if (quotaMax === null || quotaRemaining > quotaMax)
        quotaMax = quotaRemaining;
      if (quota.yes_votes_quota < 500) quota.yes_votes_quota = 500;
    }
    // Enable backtrack (100) and premium (295) in every feature array across all body elements.
    // Startup response stores features in client_startup.app_feature[] and
    // client_common_settings.application_features[], both using the key `feature` (not `id`).
    const TARGET_FEATURES = new Set([100, 295]);
    if (Array.isArray(r?.body)) {
      r.body.forEach((b) => {
        [
          b?.client_startup?.app_feature,
          b?.client_common_settings?.application_features,
          b?.features,
        ].forEach((arr) => {
          if (!Array.isArray(arr)) return;
          arr.forEach((f) => {
            if (TARGET_FEATURES.has(f?.feature) || TARGET_FEATURES.has(f?.id)) {
              f.enabled = true;
              f.required_action = 0;
            }
          });
        });
      });
    }
    return r;
  };

  // ── XHR intercept ─────────────────────────────────────────────────────────
  const _xhrOpen = XMLHttpRequest.prototype.open;
  const _xhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._bi_mwebapi = typeof url === "string" && url.includes("mwebapi.phtml");
    return _xhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (this._bi_mwebapi) {
      _interceptOutgoing(body);
      this.addEventListener("load", () => {
        diagnostics.apiSeen = true;
        diagnostics.lastApiAt = Date.now();
        diagnostics.lastStatus = this.status;
        if (this.status === 200) {
          try {
            _interceptIncoming(JSON.parse(this.responseText));
          } catch (_) {
            diagnostics.parseErrors++;
            diagnostics.lastError = "Could not read Bumble response";
            renderPanel();
          }
        } else {
          diagnostics.lastError = `Bumble API HTTP ${this.status}`;
          renderPanel();
        }
      });
    }
    return _xhrSend.call(this, body);
  };

  function _interceptOutgoing(body) {
    try {
      if (typeof body !== "string") return;
      const req = JSON.parse(body);
      const votes = _outgoingVotes(req);
      const removals = _outgoingRemovals(req);
      const removalIds = new Set(removals.map((item) => item.person_id));
      const swipeVotes = votes.filter(
        (vote) => !removalIds.has(_personId(vote.person_id)),
      );
      if (!swipeVotes.length && !removals.length) return;
      swipeVotes.forEach(_recordOutgoingVote);
      removals.forEach(_recordProfileRemoval);
      renderPanel();
    } catch (_) {}
  }

  function _outgoingVotes(req) {
    return _messageBodies(req)
      .map((item) => item?.server_encounters_vote)
      .filter((vote) => _personId(vote?.person_id));
  }

  function _outgoingRemovals(req) {
    const removals = [];
    _messageBodies(req).forEach((body) =>
      _collectRemovalActions(body, [], removals),
    );
    return _uniquePersonIds(removals);
  }

  function _collectRemovalActions(value, path, removals) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item) => _collectRemovalActions(item, path, removals));
      return;
    }

    const keys = Object.keys(value);
    const haystack = [...path, ...keys].join("_").toLowerCase();
    if (/(report|complain|complaint|abuse|block|hide|unmatch)/.test(haystack)) {
      _removalPersonIds(value).forEach((personId) => {
        removals.push({ person_id: personId });
      });
    }

    keys.forEach((key) =>
      _collectRemovalActions(value[key], [...path, key], removals),
    );
  }

  function _removalPersonIds(value) {
    const keys = [
      "person_id",
      "user_id",
      "target_user_id",
      "target_person_id",
      "reported_person_id",
      "reported_user_id",
      "blocked_person_id",
      "blocked_user_id",
      "block_user_id",
      "hidden_user_id",
      "hide_user_id",
      "hidden_person_id",
      "hide_person_id",
      "user_ids",
      "person_ids",
      "uid",
    ];
    const ids = [];
    for (const key of keys) {
      const raw = value?.[key];
      const values = Array.isArray(raw) ? raw : [raw];
      values.forEach((candidate) => {
        const id = _personId(candidate);
        if (id) ids.push(id);
      });
    }
    return ids;
  }

  function _recordOutgoingVote(vote) {
    const personId = _personId(vote.person_id);
    const voteValue = _voteValue(vote.vote);
    const pendingAutoSwipe = autoSwipeState.pending;
    let confirmedAutoSwipeLog = null;
    if (
      pendingAutoSwipe &&
      _samePersonId(pendingAutoSwipe.personId, personId)
    ) {
      if (autoSwipeState.timer) clearTimeout(autoSwipeState.timer);
      if (autoSwipeState.ackTimer) clearTimeout(autoSwipeState.ackTimer);
      autoSwipeState.timer = null;
      autoSwipeState.ackTimer = null;
      autoSwipeState.pending = null;
      if (pendingAutoSwipe.phase === "clicked") {
        autoSwipeState.actions++;
        autoSwipeState.status = `${_voteLabel(voteValue)} sent · ${autoSwipeState.actions}/${autoSwipeSettings.maxActions}`;
        confirmedAutoSwipeLog = _appendAutoSwipeLog(
          pendingAutoSwipe,
          voteValue,
        );
      } else {
        autoSwipeState.status = "Manual swipe detected · continuing";
      }
    }
    const normalizedVote = {
      ...vote,
      person_id: personId,
      vote: voteValue,
      aiDecision: confirmedAutoSwipeLog,
      decisionSource: confirmedAutoSwipeLog ? "auto-swipe" : "manual",
    };
    const p = _storedProfile(personId);
    if (p) p.myVote = voteValue;
    _addHistory(p, normalizedVote);
    diagnostics.lastVoteAt = Date.now();
    diagnostics.lastVoteLabel = _voteLabel(voteValue);
    if (voteValue === 2 && quotaRemaining !== null && quotaRemaining > 0)
      quotaRemaining--;
    _flashThenRemoveFromQueue(personId);
  }

  function _recordProfileRemoval(removal) {
    const personId = _personId(removal.person_id);
    const p = _storedProfile(personId);
    if (!p) return;
    p.myVote = VOTE_REPORTED;
    _addHistory(p, { person_id: personId, vote: VOTE_REPORTED });
    diagnostics.lastVoteAt = Date.now();
    diagnostics.lastVoteLabel = _voteLabel(VOTE_REPORTED);
    _flashThenRemoveFromQueue(personId);
  }

  function _flashThenRemoveFromQueue(personId) {
    const id = _personId(personId);
    if (!id) return;
    const existingTimer = removalTimers.get(id);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = window.setTimeout(() => {
      removalTimers.delete(id);
      _removeFromQueue(id);
      renderPanel();
    }, ACTION_FLASH_MS);
    removalTimers.set(id, timer);
  }

  function _removeFromQueue(personId) {
    const id = _personId(personId);
    const timer = removalTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      removalTimers.delete(id);
    }
    const idx = order.findIndex((orderId) => _samePersonId(orderId, id));
    if (idx !== -1) order.splice(idx, 1);
  }

  function _interceptIncoming(res) {
    const results = _messageBodies(res).flatMap((item) => {
      const batch = item?.client_encounters?.results;
      return Array.isArray(batch) ? batch : [];
    });
    if (!results.length) return;
    diagnostics.lastError = "";
    diagnostics.lastBatchAt = Date.now();
    diagnostics.lastBatchCount = results.length;
    // Do NOT clear — only add profiles not already in queue.
    // Clearing would wipe profiles the user hasn't swiped yet.
    // _parseResult deduplicates via order.includes() check.
    results.forEach(_parseResult);
    if (order.length > 0) {
      renderPanel();
      window.setTimeout(_requestVisualTraining, 0);
    }
  }

  function _storedProfile(personId) {
    const id = _personId(personId);
    if (store.has(id)) return store.get(id);
    const existingKey = Array.from(store.keys()).find((key) =>
      _samePersonId(key, id),
    );
    if (existingKey === undefined) return null;
    const profile = store.get(existingKey);
    if (existingKey !== id && profile) {
      store.delete(existingKey);
      profile.userId = id;
      store.set(id, profile);
      order.forEach((value, index) => {
        if (_samePersonId(value, id)) order[index] = id;
      });
    }
    return profile || null;
  }

  // ── Profile parsing ───────────────────────────────────────────────────────
  const KNOWN_FIELDS = new Set([
    "aboutme_text",
    "lifestyle_dating_intentions",
    "lifestyle_height",
    "lifestyle_drinking",
    "lifestyle_smoking",
    "lifestyle_family_plans",
    "lifestyle_exercise",
    "lifestyle_star_sign",
    "lifestyle_politics",
    "lifestyle_education_level",
    "location",
    "lifestyle_gender",
    "gender",
    "education",
    "lifestyle_education",
    "education_level",
    "lifestyle_religion",
    "religion",
    "lifestyle_zodiak",
    "lifestyle_zodiac",
    "work",
    "occupation",
    "lifestyle_occupation",
  ]);

  const PROMPT_FIELD_IDS = new Set([
    "15",
    "36",
    "110",
    "127",
    "429",
    "427",
    "435",
    "489",
    "495",
    "517",
    "527",
    "547",
    "573",
    "591",
    "613",
  ]);

  function _isPromptField(field) {
    const id = String(field?.id || "");
    return PROMPT_FIELD_IDS.has(id) || /^\d+$/.test(id);
  }

  function _parseResult(result) {
    const u = result?.user;
    const userId = _personId(u?.user_id);
    if (!userId) return;

    const prev = _storedProfile(userId);
    const hasUserVoted = _truthyFlag(result.has_user_voted);
    const myVote = _voteValue(prev?.myVote ?? u.my_vote ?? 0);

    const f = {};
    const extras = [];
    const prompts = [];
    (u.profile_fields || []).forEach((pf) => {
      if (!pf?.id) return;
      const value = _stringifyProfileValue(
        pf.display_value ?? pf.value ?? pf.values,
      );
      f[pf.id] = value;
      if (!value) return;
      if (_isPromptField(pf)) {
        prompts.push({
          id: String(pf.id),
          q: pf.name || `Prompt ${pf.id}`,
          a: value,
        });
      } else if (!KNOWN_FIELDS.has(pf.id)) {
        extras.push({ id: pf.id, q: pf.name || pf.id, a: value });
      }
    });

    const photos = _collectPhotos(u.albums);
    const fallbackPhotoCount = (u.albums || []).reduce(
      (s, a) => s + (a.count_of_photos || 0),
      0,
    );
    const field = (...ids) => ids.map((id) => f[id]).find(Boolean) || "";
    const location =
      field("location") ||
      _stringifyProfileValue(u.location || u.location_name || u.city);
    const distanceCandidates = [u.distance_long, u.distance_short, location]
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    const distance =
      distanceCandidates.find((value) => _distanceNumber(value) !== null) ||
      distanceCandidates[0] ||
      "";
    const distanceKm = _distanceNumber(distance);
    const education = [
      field(
        "lifestyle_education_level",
        "lifestyle_education",
        "education_level",
      ),
      field("education"),
    ]
      .filter(Boolean)
      .join(" · ");

    store.set(userId, {
      userId,
      name: u.name || "?",
      age: u.age || "",
      verified: _isPhotoVerified(u),
      hasUserVoted,
      myVote,
      photoCount: photos.length || fallbackPhotoCount,
      photos,
      firstPhoto: photos[0] || null,
      about: field("aboutme_text"),
      interests: _collectInterests(u, u.profile_fields),
      lookingFor: field("lifestyle_dating_intentions"),
      gender: field("lifestyle_gender", "gender"),
      height: field("lifestyle_height"),
      drinking: field("lifestyle_drinking"),
      smoking: field("lifestyle_smoking"),
      kids: field("lifestyle_family_plans"),
      exercise: field("lifestyle_exercise"),
      starSign: field(
        "lifestyle_star_sign",
        "lifestyle_zodiak",
        "lifestyle_zodiac",
      ),
      politics: field("lifestyle_politics"),
      education,
      religion: field("lifestyle_religion"),
      occupation: field("work", "occupation", "lifestyle_occupation"),
      location,
      distance,
      distanceKm,
      prompts,
      extras,
      profileFields: _safeJsonClone(u.profile_fields || []),
      albums: _safeJsonClone(u.albums || []),
      raw: _safeJsonClone(result),
      visualFeatures:
        visualFeatureCache.get(userId) || prev?.visualFeatures || null,
    });

    if (!order.some((id) => _samePersonId(id, userId))) order.push(userId);
  }

  function orderedProfiles() {
    return order.map((id) => _storedProfile(id)).filter(Boolean);
  }

  function _stringifyProfileValue(value) {
    if (value === null || value === undefined || value === "") return "";
    if (Array.isArray(value)) {
      return value.map(_stringifyProfileValue).filter(Boolean).join(", ");
    }
    if (typeof value === "object") {
      return _stringifyProfileValue(
        value.display_value ??
          value.displayValue ??
          value.name ??
          value.title ??
          value.text ??
          value.label ??
          value.value ??
          value.answer,
      );
    }
    return String(value);
  }

  function _collectInterests(user, fields) {
    const values = [];
    const seen = new Set();
    const add = (value) => {
      _stringifyProfileValue(value)
        .split(/\s*,\s*/)
        .forEach((part) => {
          const text = part.trim();
          const key = text.toLowerCase();
          if (text && !seen.has(key)) {
            seen.add(key);
            values.push(text);
          }
        });
    };

    (fields || []).forEach((pf) => {
      const id = String(pf?.id || "").toLowerCase();
      const name = String(pf?.name || "").toLowerCase();
      if (/(interest|hobb|passion|favorite|favourite)/.test(`${id} ${name}`)) {
        add(pf.display_value ?? pf.value ?? pf.values);
      }
    });

    [
      user?.interests,
      user?.interest,
      user?.hobbies,
      user?.hobby,
      user?.passions,
      user?.profile_interests,
      user?.profileInterests,
      user?.badges,
      user?.profile_badges,
      user?.profileBadges,
    ].forEach(add);

    return values.join(", ");
  }

  function _photoUrl(raw, size = "") {
    if (!raw) return "";
    const value = String(raw);
    if (value.startsWith(CACHE_REF)) {
      const key = value.slice(CACHE_REF.length);
      const cached = cachedPhotoData.get(key);
      if (cached) return cached;
      if (!requestedCachedPhotos.has(key)) {
        requestedCachedPhotos.add(key);
        window.postMessage({ type: MSG_CACHE_RESOLVE, key }, "*");
      }
      return CACHE_PLACEHOLDER;
    }
    const url = size ? value.replace("__size__", size) : value;
    return url.startsWith("//") ? "https:" + url : url;
  }

  function _cacheKeyAttr(value) {
    const text = String(value || "");
    return text.startsWith(CACHE_REF)
      ? ` data-bi-cache-key="${esc(text.slice(CACHE_REF.length))}"`
      : "";
  }

  function _collectPhotos(albums) {
    const photos = [];
    const seen = new Set();
    (albums || []).forEach((album) => {
      (album?.photos || []).forEach((photo) => {
        const raw =
          photo?.large_url || photo?.preview_url || photo?.url || photo?.src;
        const url = _photoUrl(raw);
        if (url && !seen.has(url)) {
          seen.add(url);
          photos.push(url);
        }
      });
    });
    return photos;
  }

  function _positiveNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function _distanceNumber(value) {
    const text = String(value || "")
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(",", ".");
    const matches = [...text.matchAll(/(\d+(?:\.\d+)?)/g)]
      .map((match) => Number(match[1]))
      .filter(Number.isFinite);
    return matches.length ? matches[0] : null;
  }

  function _heightNumber(value) {
    const text = String(value || "")
      .toLowerCase()
      .replace(",", ".");
    const cm = text.match(/(\d+(?:\.\d+)?)\s*cm\b/);
    if (cm) return Number(cm[1]);
    const meters = text.match(/(\d+(?:\.\d+)?)\s*m\b/);
    if (meters) return Math.round(Number(meters[1]) * 100);
    const feet = text.match(
      /(\d+)\s*(?:'|ft|feet)\s*(?:(\d+)\s*(?:"|in|inch|inches)?)?/,
    );
    if (feet)
      return Math.round((Number(feet[1]) * 12 + Number(feet[2] || 0)) * 2.54);
    const n = _distanceNumber(text);
    return n !== null && n >= 100 ? n : null;
  }

  function _profileDistanceCandidates(profile = {}) {
    const values = [
      profile.distance,
      profile.location,
      profile.raw?.user?.distance_long,
      profile.raw?.user?.distance_short,
    ];
    if (Array.isArray(profile.profileFields)) {
      const locationField = profile.profileFields.find(
        (field) => field?.id === "location",
      );
      values.push(
        _stringifyProfileValue(
          locationField?.display_value ??
            locationField?.value ??
            locationField?.values,
        ),
      );
    }
    return values.map((value) => String(value || "").trim()).filter(Boolean);
  }

  function _profileDistanceText(profile = {}) {
    const values = _profileDistanceCandidates(profile);
    return (
      values.find((value) => _distanceNumber(value) !== null) || values[0] || ""
    );
  }

  function _profileDistanceKm(profile = {}) {
    if (
      profile.distanceKm !== null &&
      profile.distanceKm !== undefined &&
      profile.distanceKm !== ""
    ) {
      const stored = Number(profile.distanceKm);
      if (Number.isFinite(stored)) return stored;
    }
    return _distanceNumber(_profileDistanceText(profile));
  }

  function _profileLocationText(profile = {}) {
    return String(profile.location || _profileDistanceText(profile)).trim();
  }

  function _contains(haystack, needle) {
    return String(haystack || "")
      .toLowerCase()
      .includes(
        String(needle || "")
          .trim()
          .toLowerCase(),
      );
  }

  function _terms(value) {
    return String(value || "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
  }

  function _matchesAnyTerm(text, terms) {
    const haystack = String(text || "").toLowerCase();
    return terms.some((term) => haystack.includes(term));
  }

  function _matchesPreferenceText(value, preference) {
    const text = String(preference || "").trim();
    if (!text) return true;
    const terms = _terms(text);
    return terms.length
      ? _matchesAnyTerm(value, terms)
      : _contains(value, text);
  }

  function _looksNonSmoker(value) {
    const text = String(value || "").toLowerCase();
    return /\b(never|rarely)\b/.test(text);
  }

  function _preferenceIsActive() {
    return Boolean(
      preferences.voted ||
      preferences.verified ||
      _positiveNumber(preferences.minAge) ||
      _positiveNumber(preferences.maxAge) ||
      _positiveNumber(preferences.maxDistance) ||
      _positiveNumber(preferences.minPhotos) ||
      String(preferences.location || "").trim() ||
      _positiveNumber(preferences.minHeight) ||
      _positiveNumber(preferences.maxHeight) ||
      String(preferences.lookingFor || "").trim() ||
      String(preferences.drinking || "").trim() ||
      String(preferences.smoking || "").trim() ||
      String(preferences.kids || "").trim() ||
      String(preferences.exercise || "").trim() ||
      String(preferences.education || "").trim() ||
      String(preferences.includeText || "").trim() ||
      String(preferences.excludeText || "").trim() ||
      preferences.noSmoking,
    );
  }

  function _profilePreferenceMeta(p) {
    const good = [];
    const warnings = [];
    const misses = [];
    const dealbreakers = [];
    let scored = 0;
    let matched = 0;

    const softRule = (passes, passLabel, failLabel) => {
      scored++;
      if (passes) {
        matched++;
        good.push(passLabel);
      } else {
        misses.push(failLabel);
      }
    };
    const hardRule = (passes, passLabel, failLabel) => {
      scored++;
      if (passes) {
        matched++;
        good.push(passLabel);
      } else {
        dealbreakers.push(failLabel);
      }
    };

    if (preferences.voted) {
      softRule(p.hasUserVoted, "They voted", "No vote yet");
    }
    if (preferences.verified) {
      softRule(p.verified, "Verified", "Unverified");
    }

    const minAge = _positiveNumber(preferences.minAge);
    const maxAge = _positiveNumber(preferences.maxAge);
    const age = Number(p.age);
    if (minAge !== null || maxAge !== null) {
      if (!Number.isFinite(age)) {
        warnings.push("No age");
      } else {
        hardRule(
          !(
            (minAge !== null && age < minAge) ||
            (maxAge !== null && age > maxAge)
          ),
          "Age",
          "Age",
        );
      }
    }

    const maxDistance = _positiveNumber(preferences.maxDistance);
    if (maxDistance !== null) {
      const distance = _profileDistanceKm(p);
      if (distance === null) {
        warnings.push("No distance");
      } else {
        hardRule(
          distance <= maxDistance,
          `${distance}km`,
          `${distance}km > ${maxDistance}km`,
        );
      }
    }

    const minPhotos = _positiveNumber(preferences.minPhotos);
    if (minPhotos !== null) {
      hardRule(
        (p.photoCount || 0) >= minPhotos,
        `${p.photoCount} photos`,
        `<${minPhotos} photos`,
      );
    }

    const location = String(preferences.location || "").trim();
    if (location) {
      softRule(
        _matchesPreferenceText(_profileLocationText(p), location),
        "Location",
        p.location ? "Location" : "No location",
      );
    }

    const minHeight = _positiveNumber(preferences.minHeight);
    const maxHeight = _positiveNumber(preferences.maxHeight);
    if (minHeight !== null || maxHeight !== null) {
      const height = _heightNumber(p.height);
      if (height === null) {
        warnings.push("No height");
      } else {
        hardRule(
          !(
            (minHeight !== null && height < minHeight) ||
            (maxHeight !== null && height > maxHeight)
          ),
          "Height",
          "Height",
        );
      }
    }

    const lookingFor = String(preferences.lookingFor || "").trim();
    if (lookingFor) {
      softRule(
        _matchesPreferenceText(p.lookingFor, lookingFor),
        "Intent",
        p.lookingFor ? "Intent" : "No intent",
      );
    }

    [
      ["drinking", p.drinking, "Drinking"],
      ["smoking", p.smoking, "Smoking"],
      ["kids", p.kids, "Kids"],
      ["exercise", p.exercise, "Exercise"],
      ["education", p.education, "Education"],
    ].forEach(([key, value, label]) => {
      const wanted = String(preferences[key] || "").trim();
      if (!wanted) return;
      softRule(
        _matchesPreferenceText(value, wanted),
        label,
        value ? label : `No ${label.toLowerCase()}`,
      );
    });

    const profileText = _profileSearchText(p);
    const includeTerms = _terms(preferences.includeText);
    if (includeTerms.length) {
      softRule(
        _matchesAnyTerm(profileText, includeTerms),
        "Keywords",
        "Keywords",
      );
    }

    const excludeTerms = _terms(preferences.excludeText);
    if (excludeTerms.length && _matchesAnyTerm(profileText, excludeTerms)) {
      dealbreakers.push("Blocked word");
    }

    if (preferences.noSmoking) {
      if (!p.smoking) {
        warnings.push("No smoking field");
      } else {
        hardRule(_looksNonSmoker(p.smoking), "Non-smoker", "Smoking");
      }
    }

    const active = _preferenceIsActive();
    const score = scored
      ? Math.round((matched / scored) * 100)
      : active
        ? 100
        : 0;
    const minScore = _positiveNumber(preferences.minScore) ?? 60;
    return {
      active,
      good,
      warnings,
      misses,
      dealbreakers,
      score,
      minScore,
      isFit: active && dealbreakers.length === 0 && score >= minScore,
    };
  }

  function _profileSearchText(p) {
    return [
      p.name,
      p.age,
      p.about,
      p.interests,
      p.lookingFor,
      p.height,
      p.drinking,
      p.smoking,
      p.kids,
      p.exercise,
      p.starSign,
      p.politics,
      p.education,
      p.religion,
      p.occupation,
      p.gender,
      p.location,
      p.distance,
      ...(p.prompts || []).flatMap((e) => [e.q, e.a]),
      ...(p.extras || []).flatMap((e) => [e.q, e.a]),
    ]
      .join(" ")
      .toLowerCase();
  }

  function _matchesSearch(p) {
    const terms = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return true;
    const text = _profileSearchText(p);
    return terms.every((term) => text.includes(term));
  }

  function _matchesFilters(p) {
    if (!_matchesSearch(p)) return false;
    if (filters.voted && !p.hasUserVoted) return false;
    if (filters.verified && !p.verified) return false;
    if (filters.fit && !_profilePreferenceMeta(p).isFit) return false;
    return true;
  }

  function _queueIndex(p) {
    const idx = order.findIndex((id) => _samePersonId(id, p.userId));
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  }

  function visibleProfiles(allProfiles = orderedProfiles()) {
    return allProfiles.filter(_matchesFilters);
  }

  function _voteLabel(v) {
    const vote = _voteValue(v);
    if (vote === 2) return "Liked";
    if (vote === 3) return "Passed";
    if (vote === 7) return "Super";
    if (vote === VOTE_REPORTED) return "Reported";
    return "Pending";
  }

  function _formatTime(ts) {
    const delta = Math.max(0, Date.now() - Number(ts || 0));
    const mins = Math.floor(delta / 60000);
    if (mins < 1) return "now";
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
  }

  function _formatAgo(ts) {
    if (!ts) return "";
    const delta = Math.max(0, Date.now() - Number(ts));
    const secs = Math.floor(delta / 1000);
    if (secs < 5) return "just now";
    if (secs < 60) return `${secs}s ago`;
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ago`;
  }

  function _historyProfileSnapshot(profile = {}) {
    const photos = Array.isArray(profile.photos) ? [...profile.photos] : [];
    if (!photos.length && profile.firstPhoto) photos.push(profile.firstPhoto);
    return {
      userId: _personId(profile.userId),
      name: profile.name || "Unknown",
      age: profile.age || "",
      verified: _truthyFlag(profile.verified),
      hasUserVoted: _truthyFlag(profile.hasUserVoted),
      myVote: _voteValue(profile.myVote ?? 0),
      photoCount: profile.photoCount || photos.length || 0,
      photos,
      firstPhoto: profile.firstPhoto || photos[0] || "",
      about: profile.about || "",
      interests: profile.interests || "",
      lookingFor: profile.lookingFor || "",
      gender: profile.gender || "",
      height: profile.height || "",
      drinking: profile.drinking || "",
      smoking: profile.smoking || "",
      kids: profile.kids || "",
      exercise: profile.exercise || "",
      starSign: profile.starSign || "",
      politics: profile.politics || "",
      education: profile.education || "",
      religion: profile.religion || "",
      occupation: profile.occupation || "",
      location: profile.location || "",
      distance: profile.distance || "",
      distanceKm: _profileDistanceKm(profile),
      prompts: (profile.prompts || []).map((e) => ({
        id: e.id || "",
        q: e.q || "",
        a: e.a || "",
      })),
      extras: (profile.extras || []).map((e) => ({
        id: e.id || "",
        q: e.q || "",
        a: e.a || "",
      })),
      profileFields: _safeJsonClone(profile.profileFields || []),
      albums: _safeJsonClone(profile.albums || []),
      raw: _safeJsonClone(profile.raw || null),
      visualFeatures:
        profile.visualFeatures || visualFeatureCache.get(_personId(profile.userId)) || null,
    };
  }

  function _saveHistory() {
    _invalidateAIModel();
    let fallbackSaved = diagnostics.historyStorage === "extension";
    if (diagnostics.historyStorage !== "extension") {
      try {
        localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
        sessionStorage.removeItem(STORAGE_HISTORY_LEGACY);
        fallbackSaved = true;
      } catch (_) {
        // The extension archive uses chrome.storage.local + unlimitedStorage.
        // A full page-local fallback must not turn a successful archive save
        // into a recurring Edge extension error.
        fallbackSaved = false;
      }
    }
    window.postMessage({ type: MSG_HISTORY_SAVE, history }, "*");
    return fallbackSaved;
  }

  function _addHistory(profile, vote) {
    const personId = _personId(vote.person_id);
    const voteValue = _voteValue(vote.vote);
    const snapshot = _historyProfileSnapshot(profile);
    const id = `${personId}-${Date.now()}`;
    const aiDecision = vote.aiDecision
      ? _safeJsonClone(vote.aiDecision)
      : null;
    if (aiDecision) aiDecision.historyId = id;
    const item = {
      id,
      userId: personId,
      name: snapshot.name,
      age: snapshot.age,
      vote: voteValue,
      voteLabel: _voteLabel(voteValue),
      hasUserVoted: snapshot.hasUserVoted,
      verified: snapshot.verified,
      gender: snapshot.gender,
      location: snapshot.location,
      distance: snapshot.distance,
      distanceKm: snapshot.distanceKm,
      occupation: snapshot.occupation,
      religion: snapshot.religion,
      photoCount: snapshot.photoCount,
      firstPhoto: snapshot.firstPhoto,
      photos: snapshot.photos,
      profile: snapshot,
      aiDecision,
      decisionSource:
        vote.decisionSource === "auto-swipe" || aiDecision
          ? "auto-swipe"
          : "manual",
      trainingLabel: null,
      at: Date.now(),
    };
    if (vote.aiDecision) vote.aiDecision.historyId = id;
    history.unshift(item);
    _saveHistory();
    window.setTimeout(_requestVisualTraining, ACTION_FLASH_MS + 50);
    return item;
  }

  // ── Local AI preference model and guarded auto-swipe ──────────────────────
  function _sanitizeAutoSwipeSettings(value = {}) {
    return {
      confidence: Math.round(
        Math.max(
          55,
          Math.min(
            95,
            Number(value.confidence) ||
              DEFAULT_AUTO_SWIPE_SETTINGS.confidence,
          ),
        ),
      ),
      delaySeconds: Math.max(
        2,
        Math.min(
          10,
          Number(value.delaySeconds) ||
            DEFAULT_AUTO_SWIPE_SETTINGS.delaySeconds,
        ),
      ),
      maxActions: Math.round(
        Math.max(
          1,
          Math.min(
            50,
            Number(value.maxActions) ||
              DEFAULT_AUTO_SWIPE_SETTINGS.maxActions,
          ),
        ),
      ),
    };
  }

  function _invalidateAIModel() {
    aiModelCache = null;
  }

  function _validVisualFeatures(value) {
    return Boolean(
      value &&
        window.BeeSpyAI?.visualVector?.({ visualFeatures: value }),
    );
  }

  function _profileWithVisual(profile = {}) {
    const userId = _personId(profile.userId);
    const visualFeatures = _validVisualFeatures(profile.visualFeatures)
      ? profile.visualFeatures
      : visualFeatureCache.get(userId);
    return visualFeatures ? { ...profile, visualFeatures } : profile;
  }

  function _visualPhotos(profile = {}) {
    return Array.from(
      new Set(
        [
          ...(Array.isArray(profile.photos) ? profile.photos : []),
          profile.firstPhoto,
        ]
          .map((value) => String(value || "").trim())
          .filter(Boolean),
      ),
    ).slice(0, 2);
  }

  function _visualTrainingJobs() {
    const jobs = [];
    orderedProfiles()
      .slice(0, 12)
      .forEach((profile) => {
        const userId = _personId(profile.userId);
        const jobKey = `queue:${userId}`;
        const photos = _visualPhotos(profile);
        if (
          !userId ||
          !photos.length ||
          _validVisualFeatures(profile.visualFeatures) ||
          _validVisualFeatures(visualFeatureCache.get(userId)) ||
          requestedVisualJobs.has(jobKey)
        )
          return;
        jobs.push({ jobKey, userId, photos });
      });

    history.slice(0, 500).forEach((item) => {
      if (![2, 3, 7].includes(Number(item.vote))) return;
      const profile = item.profile && typeof item.profile === "object" ? item.profile : item;
      const historyId = String(item.id || "");
      const jobKey = `history:${historyId}`;
      const photos = _visualPhotos(profile);
      if (
        !historyId ||
        !photos.length ||
        _validVisualFeatures(profile.visualFeatures) ||
        requestedVisualJobs.has(jobKey)
      )
        return;
      jobs.push({
        jobKey,
        historyId,
        userId: _personId(item.userId || profile.userId),
        photos,
      });
    });
    return jobs.slice(0, 500);
  }

  function _requestVisualTraining() {
    if (visualTrainingState.active) return false;
    const jobs = _visualTrainingJobs();
    if (!jobs.length) return false;
    jobs.forEach((job) => requestedVisualJobs.add(job.jobKey));
    const requestId = `visual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    visualTrainingState.active = true;
    visualTrainingState.requestId = requestId;
    visualTrainingState.done = 0;
    visualTrainingState.total = jobs.length;
    visualTrainingState.failed = 0;
    visualTrainingState.errors = [];
    window.postMessage({
      type: MSG_VISUAL_TRAIN,
      requestId,
      jobs,
    }, "*");
    return true;
  }

  function _mergeVisualResults(results, persist = true, retrain = true) {
    let historyChanged = false;
    (Array.isArray(results) ? results : []).forEach((result) => {
      const descriptor = result?.visualFeatures;
      if (!_validVisualFeatures(descriptor)) return;
      const userId = _personId(result.userId);
      if (userId) {
        visualFeatureCache.set(userId, descriptor);
        const queued = _storedProfile(userId);
        if (queued) queued.visualFeatures = descriptor;
      }
      if (result.historyId) {
        const item = history.find((entry) => entry.id === result.historyId);
        if (item) {
          const profile = item.profile && typeof item.profile === "object" ? item.profile : item;
          profile.visualFeatures = descriptor;
          item.visualFeatures = descriptor;
          historyChanged = true;
        }
      }
    });
    if (historyChanged && persist) _saveHistory();
    else if (historyChanged && diagnostics.historyStorage !== "extension")
      _saveObject(localStorage, STORAGE_HISTORY, history);
    if (retrain && !(historyChanged && persist)) _invalidateAIModel();
    return historyChanged;
  }

  function _getAIModel() {
    if (aiModelCache) return aiModelCache;
    if (!window.BeeSpyAI?.train) {
      return {
        ready: false,
        counts: { total: 0, like: 0, pass: 0 },
        minimums: { total: 20, perClass: 5 },
        visual: {
          ready: false,
          usable: false,
          minimumAccuracy: 0.65,
          counts: { total: 0, like: 0, pass: 0 },
          balancedAccuracy: null,
          validationStdDev: null,
          validationMin: null,
          validationMax: null,
          validationRepeats: 5,
          quality: 0,
          sourceDimensions: 240,
          dimensions: 20,
          l2: 0.035,
          decisionThreshold: 0.5,
        },
        predict: () => ({
          ready: false,
          decision: "review",
          probability: 0.5,
          confidence: 0.5,
          reasons: [],
          visualProbability: null,
        }),
      };
    }
    aiModelCache = window.BeeSpyAI.train(history);
    return aiModelCache;
  }

  function _aiPrediction(profile) {
    const model = _getAIModel();
    const prediction = model.predict(
      _profileWithVisual(profile || {}),
      autoSwipeSettings.confidence / 100,
    );
    return {
      ...prediction,
      visualLowSignal: model.ready && model.visual?.ready && !model.visual?.usable,
      predictionMode: model.visual?.usable ? "face-assisted" : "profile-only",
    };
  }

  function _aiDecisionLabel(prediction) {
    const percent = Math.round(Number(prediction?.confidence || 0.5) * 100);
    if (prediction?.visualPending) return "Review · analyzing faces";
    const modeSuffix = prediction?.predictionMode === "profile-only"
      ? " · profile-only"
      : "";
    if (prediction?.decision === "like") return `Like · ${percent}%${modeSuffix}`;
    if (prediction?.decision === "pass") return `Pass · ${percent}%${modeSuffix}`;
    const leaning =
      Number(prediction?.probability || 0.5) >= 0.5 ? "like" : "pass";
    return `Review · ${percent}% ${leaning}${modeSuffix}`;
  }

  function _aiBadgeLabel(prediction) {
    const percent = Math.round(Number(prediction?.confidence || 0.5) * 100);
    if (prediction?.visualPending) return "AI Review";
    if (prediction?.decision === "like") return `AI Like · ${percent}%`;
    if (prediction?.decision === "pass") return `AI Pass · ${percent}%`;
    return `AI Review · ${percent}%`;
  }

  function _aiFeatureLabel(feature) {
    const [prefix, ...parts] = String(feature || "").split(":");
    const value = parts.join(":").replace(/\s+/g, " ").trim();
    const labels = {
      age: "age",
      distance: "distance",
      photos: "photos",
      verified: "verification",
      voted: "prior vote",
      lookingFor: "intent",
      drinking: "drinking",
      smoking: "smoking",
      kids: "kids",
      exercise: "exercise",
      education: "education",
      occupation: "occupation",
      location: "location",
      text: "profile text",
      visual: "face",
    };
    return value ? `${labels[prefix] || prefix}: ${value}` : labels[prefix] || "";
  }

  function _aiReasonText(reason, decision) {
    const [prefix, ...parts] = String(reason?.feature || "").split(":");
    const value = parts.join(":").replace(/\s+/g, " ").trim();
    const learnedSide = decision === "pass" ? "profiles you passed" : "profiles you liked";
    if (prefix === "visual")
      return `Face pattern resembles ${learnedSide}${value ? ` (${value})` : ""}`;
    if (prefix === "text")
      return `Profile wording${value ? ` “${value}”` : ""} appeared more often in ${learnedSide}`;
    const subjects = {
      age: "Age range",
      distance: "Distance range",
      photos: "Photo count",
      verified: "Verification",
      voted: "Prior-vote status",
      lookingFor: "Relationship intent",
      drinking: "Drinking preference",
      smoking: "Smoking preference",
      kids: "Children preference",
      exercise: "Exercise preference",
      education: "Education",
      occupation: "Occupation",
      location: "Location",
    };
    const subject = subjects[prefix] || _aiFeatureLabel(reason?.feature) || "Profile signal";
    return `${subject}${value ? ` (${value})` : ""} matched ${learnedSide}`;
  }

  function _aiReasonTexts(prediction, decision = prediction?.decision) {
    return (Array.isArray(prediction?.reasons) ? prediction.reasons : [])
      .map((reason) => _aiReasonText(reason, decision))
      .filter(Boolean)
      .slice(0, 3);
  }

  function _appendAutoSwipeLog(pending, voteValue) {
    const actualDecision = _voteValue(voteValue) === 3 ? "pass" : "like";
    const prediction = pending?.prediction || {};
    const reasons = _aiReasonTexts(prediction, pending?.decision);
    if (!reasons.length) {
      reasons.push(
        `The combined learned score crossed the ${pending?.decision === "pass" ? "Pass" : "Like"} confidence threshold`,
      );
    }
    const entry = {
      id: `${Date.now()}-${String(pending?.personId || "unknown")}`,
      at: Date.now(),
      personId: _personId(pending?.personId),
      name: String(pending?.profileName || "Profile"),
      age: Number.isFinite(Number(pending?.profileAge))
        ? Number(pending.profileAge)
        : null,
      decision: actualDecision,
      expectedDecision: pending?.decision === "pass" ? "pass" : "like",
      confidence: Math.max(0.5, Math.min(1, Number(prediction.confidence) || 0.5)),
      threshold: Math.max(55, Math.min(95, Number(pending?.threshold) || 80)),
      reasons,
    };
    autoSwipeState.logs.unshift(entry);
    autoSwipeState.logs.length = Math.min(
      autoSwipeState.logs.length,
      AUTO_SWIPE_LOG_LIMIT,
    );
    return entry;
  }

  function _autoSwipeLogsFromHistory(items) {
    return (Array.isArray(items) ? items : [])
      .map((item) => ({
        entry: item?.aiDecision,
        historyId: String(item?.id || ""),
      }))
      .filter(({ entry }) => entry && typeof entry === "object")
      .map(({ entry, historyId }) => ({
        id: String(entry.id || `${entry.at || 0}-${entry.personId || "unknown"}`),
        historyId: String(entry.historyId || historyId),
        at: Number(entry.at || 0),
        personId: _personId(entry.personId),
        name: String(entry.name || "Profile"),
        age: Number.isFinite(Number(entry.age)) ? Number(entry.age) : null,
        decision: entry.decision === "pass" ? "pass" : "like",
        expectedDecision:
          entry.expectedDecision === "pass" ? "pass" : "like",
        confidence: Math.max(
          0.5,
          Math.min(1, Number(entry.confidence) || 0.5),
        ),
        threshold: Math.max(
          55,
          Math.min(95, Number(entry.threshold) || 80),
        ),
        reasons: (Array.isArray(entry.reasons) ? entry.reasons : [])
          .map((reason) => String(reason || "").trim())
          .filter(Boolean)
          .slice(0, 3),
        feedback:
          entry.feedback === "like" || entry.feedback === "pass"
            ? entry.feedback
            : null,
      }))
      .sort((a, b) => b.at - a.at)
      .slice(0, AUTO_SWIPE_LOG_LIMIT);
  }

  function _correctAutoSwipe(historyId, trainingLabel, panel) {
    const normalizedLabel = trainingLabel === "like" ? "like" : "pass";
    const item = history.find((entry) => entry?.id === historyId);
    if (!item || !item.aiDecision) return false;
    item.trainingLabel = normalizedLabel;
    item.decisionSource = "corrected";
    item.aiDecision.feedback = normalizedLabel;
    const logEntry = autoSwipeState.logs.find(
      (entry) => entry.historyId === historyId,
    );
    if (logEntry) logEntry.feedback = normalizedLabel;
    _saveHistory();
    autoSwipeState.status = `Correction saved · training this profile as ${normalizedLabel === "like" ? "Like" : "Pass"}`;
    _renderAutoSwipePanel(panel);
    return true;
  }

  function _aiCardInsight(profile, isCurrent) {
    const model = _getAIModel();
    if (!isCurrent || !model.ready) return "";
    const prediction = _aiPrediction(profile);
    const displayDecision = prediction.decision;
    const decisionClass =
      displayDecision === "like"
        ? "bi-ai-badge--like"
        : displayDecision === "pass"
          ? "bi-ai-badge--pass"
          : "bi-ai-badge--review";
    const reasons = prediction.reasons
      .map((reason) => _aiFeatureLabel(reason.feature))
      .filter(Boolean)
      .join(" · ");
    const title = reasons
      ? `Local AI: ${_aiDecisionLabel(prediction)} · ${reasons}`
      : `Local AI: ${_aiDecisionLabel(prediction)}`;
    const confidence = Math.round(Number(prediction.confidence || 0.5) * 100);
    const accuracy = Math.round(Number(model.visual?.balancedAccuracy || 0) * 100);
    const minimumAccuracy = Math.round(Number(model.visual?.minimumAccuracy || 0.65) * 100);
    const topReason = _aiFeatureLabel(prediction.reasons?.[0]?.feature);
    const summary = prediction.visualLowSignal
      ? prediction.decision === "like" || prediction.decision === "pass"
        ? `${confidence}% profile-only · ${accuracy}% face signal ignored`
        : `${confidence}% profile-only · uncertain`
      : prediction.visualPending
          ? "Analyzing the current face"
          : prediction.decision === "like" || prediction.decision === "pass"
            ? `${confidence}% confidence${topReason ? ` · ${topReason}` : ""}`
            : `${confidence}% confidence · below your threshold`;
    return `<div class="bi-ai-card-insight ${decisionClass}" title="${esc(title)}" aria-label="${esc(title)}">
      <strong>${esc(_aiBadgeLabel(prediction))}</strong>
      <span>${esc(summary)}</span>
    </div>`;
  }

  function _clearAutoSwipeTimers() {
    if (autoSwipeState.timer) clearTimeout(autoSwipeState.timer);
    if (autoSwipeState.ackTimer) clearTimeout(autoSwipeState.ackTimer);
    autoSwipeState.timer = null;
    autoSwipeState.ackTimer = null;
  }

  function _stopAutoSwipe(message = "Off", render = true) {
    _clearAutoSwipeTimers();
    autoSwipeState.enabled = false;
    autoSwipeState.confirmUntil = 0;
    autoSwipeState.pending = null;
    autoSwipeState.status = message;
    if (render) {
      const panel = document.getElementById(PANEL_ID);
      if (panel) {
        _renderAutoSwipePanel(panel);
        _updateFooter(
          panel,
          visibleProfiles().length,
          orderedProfiles().length,
        );
      }
    }
  }

  function _findBumbleActions(decision) {
    const selectors =
      decision === "like"
        ? [
            'button[data-qa-role="encounters-action-like"]',
            '[data-qa-role="encounters-action-like"] button',
            '[data-qa-role="encounters-action-like"]',
            'button[aria-label="Like" i]',
            'button[aria-label*="Swipe right" i]',
          ]
        : [
            'button[data-qa-role="encounters-action-dislike"]',
            '[data-qa-role="encounters-action-dislike"] button',
            '[data-qa-role="encounters-action-dislike"]',
            'button[data-qa-role="encounters-action-no"]',
            '[data-qa-role="encounters-action-no"] button',
            'button[aria-label="Pass" i]',
            'button[aria-label="Dislike" i]',
            'button[aria-label*="Swipe left" i]',
          ];

    const actions = [];
    const seen = new Set();
    selectors.forEach((selector) => {
      Array.from(document.querySelectorAll(selector)).forEach((element) => {
        if (
          seen.has(element) ||
          element.closest(`#${PANEL_ID}`) ||
          element.disabled ||
          element.getAttribute("aria-disabled") === "true" ||
          element.getClientRects().length === 0 ||
          getComputedStyle(element).pointerEvents === "none"
        )
          return;
        seen.add(element);
        actions.push(element);
      });
    });
    return actions.sort((left, right) => {
      const leftButton = left.matches("button, [role='button']") ? 1 : 0;
      const rightButton = right.matches("button, [role='button']") ? 1 : 0;
      return rightButton - leftButton;
    });
  }

  function _dispatchPointerActivation(action) {
    const rect = action.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX: window.screenX + clientX,
      screenY: window.screenY + clientY,
      button: 0,
    };
    action.focus({ preventScroll: true });
    const pointer = (type, buttons) => {
      const EventType = window.PointerEvent || window.MouseEvent;
      action.dispatchEvent(
        new EventType(type, {
          ...common,
          buttons,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
        }),
      );
    };
    const mouse = (type, buttons) =>
      action.dispatchEvent(new MouseEvent(type, { ...common, buttons }));
    pointer("pointerover", 0);
    mouse("mouseover", 0);
    pointer("pointermove", 0);
    mouse("mousemove", 0);
    pointer("pointerdown", 1);
    mouse("mousedown", 1);
    pointer("pointerup", 0);
    mouse("mouseup", 0);
    mouse("click", 0);
  }

  function _requestTrustedActivation(action) {
    const rect = action.getBoundingClientRect();
    const requestId = `trusted-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    autoSwipeState.pending.trustedRequestId = requestId;
    window.postMessage(
      {
        type: MSG_TRUSTED_CLICK_REQUEST,
        requestId,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      },
      "*",
    );
  }

  function _autoSwipeActivationSteps(decision) {
    return _findBumbleActions(decision).flatMap((action) => [
      { action, mode: "trusted" },
      { action, mode: "pointer" },
      { action, mode: "native" },
    ]);
  }

  function _performAutoSwipe(personId, decision) {
    autoSwipeState.timer = null;
    if (!autoSwipeState.enabled) return;
    if (document.visibilityState !== "visible") {
      _stopAutoSwipe("Stopped: Bumble tab was hidden");
      return;
    }

    const current = orderedProfiles()[0];
    if (!current || !_samePersonId(current.userId, personId)) {
      autoSwipeState.pending = null;
      autoSwipeState.status = "Queue changed · recalculating";
      _scheduleAutoSwipe();
      return;
    }

    const steps = _autoSwipeActivationSteps(decision);
    if (!steps.length) {
      _stopAutoSwipe(
        `Stopped: Bumble ${decision === "like" ? "Like" : "Pass"} control was not found`,
      );
      return;
    }

    const attempt = Math.max(0, Number(autoSwipeState.pending?.attempt || 0));
    const startedAt = Number(autoSwipeState.pending?.startedAt || Date.now());
    if (attempt >= steps.length || Date.now() - startedAt >= AUTO_SWIPE_ACK_TIMEOUT_MS) {
      _stopAutoSwipe("Stopped: Bumble ignored every safe control activation");
      return;
    }
    const step = steps[attempt];
    autoSwipeState.pending.phase = "clicked";
    autoSwipeState.pending.attempt = attempt + 1;
    autoSwipeState.pending.startedAt = startedAt;
    autoSwipeState.lastActionAt = Date.now();
    autoSwipeState.status = `Sending ${decision} · attempt ${attempt + 1}/${steps.length}`;
    _renderAutoSwipePanel(document.getElementById(PANEL_ID));
    autoSwipeState.ackTimer = window.setTimeout(() => {
      autoSwipeState.ackTimer = null;
      _performAutoSwipe(personId, decision);
    }, AUTO_SWIPE_RETRY_MS);

    try {
      if (step.mode === "trusted") _requestTrustedActivation(step.action);
      else if (step.mode === "pointer") _dispatchPointerActivation(step.action);
      else HTMLElement.prototype.click.call(step.action);
    } catch (error) {
      if (autoSwipeState.ackTimer) clearTimeout(autoSwipeState.ackTimer);
      autoSwipeState.ackTimer = null;
      _performAutoSwipe(personId, decision);
    }
  }

  function _visualSupportsAutoSwipe(prediction, decision) {
    if (
      prediction?.visualProbability === null ||
      prediction?.visualProbability === undefined
    )
      return false;
    const visualProbability = Number(prediction.visualProbability);
    if (!Number.isFinite(visualProbability)) return false;
    const threshold = autoSwipeSettings.confidence / 100;
    return decision === "pass"
      ? visualProbability <= 1 - threshold
      : visualProbability >= threshold;
  }

  window.addEventListener("message", event => {
    if (event.source !== window || event.data?.type !== MSG_TRUSTED_CLICK_RESULT)
      return;
    const pending = autoSwipeState.pending;
    if (!pending || event.data.requestId !== pending.trustedRequestId) return;
    if (event.data.ok) {
      autoSwipeState.status = `Trusted ${pending.decision} sent · waiting for Bumble`;
      _renderAutoSwipePanel(document.getElementById(PANEL_ID));
      return;
    }
    autoSwipeState.status = `Trusted input unavailable · ${event.data.message || "retrying"}`;
    _renderAutoSwipePanel(document.getElementById(PANEL_ID));
  });

  function _scheduleAutoSwipe() {
    if (
      !autoSwipeState.enabled ||
      autoSwipeState.timer ||
      autoSwipeState.ackTimer ||
      autoSwipeState.pending
    )
      return;
    if (document.visibilityState !== "visible") {
      _stopAutoSwipe("Stopped: Bumble tab was hidden");
      return;
    }
    if (autoSwipeState.actions >= autoSwipeSettings.maxActions) {
      _stopAutoSwipe(
        `Session limit reached · ${autoSwipeState.actions} swipes`,
      );
      return;
    }

    const model = _getAIModel();
    if (!model.ready) {
      _stopAutoSwipe("Paused: more Like and Pass history is needed");
      return;
    }

    const hasPendingPictureLearning = _visualTrainingJobs().some((job) =>
      Boolean(job.historyId),
    );
    if (!model.visual?.usable) {
      // An unreliable face classifier contributes nothing to the prediction.
      // Keep improving it in the background while the already-trained profile
      // model handles only high-confidence decisions.
      if (!visualTrainingState.active && hasPendingPictureLearning)
        _requestVisualTraining();
    }

    const profile = orderedProfiles()[0];
    if (!profile) {
      autoSwipeState.status = "Running · waiting for Bumble queue";
      _renderAutoSwipePanel(document.getElementById(PANEL_ID));
      return;
    }
    if (_isActionVote(profile.myVote)) return;

    if (model.visual?.usable && !_validVisualFeatures(_profileWithVisual(profile).visualFeatures)) {
      const requested = _requestVisualTraining();
      if (requested || visualTrainingState.active) {
        autoSwipeState.status = "Detecting faces in the current profile";
        _renderAutoSwipePanel(document.getElementById(PANEL_ID));
      } else {
        _stopAutoSwipe("Paused: no clear current-profile face could be analyzed");
      }
      return;
    }

    const prediction = _aiPrediction(profile);
    if (prediction.decision === "review") {
      _stopAutoSwipe(
        `Paused: ${profile.name || "current profile"} needs review (${_aiDecisionLabel(prediction)})`,
      );
      return;
    }
    if (
      model.visual?.usable &&
      !_visualSupportsAutoSwipe(prediction, prediction.decision)
    ) {
      const visualPercent = Math.round(
        Number(prediction.visualProbability ?? 0.5) * 100,
      );
      _stopAutoSwipe(
        `Paused: the face model supports ${prediction.decision === "pass" ? "Pass" : "Like"} at ${visualPercent}%, below the ${autoSwipeSettings.confidence}% threshold`,
      );
      return;
    }
    if (prediction.decision === "like" && quotaRemaining === 0) {
      _stopAutoSwipe("Paused: no Bumble likes remain");
      return;
    }

    const elapsed = Date.now() - autoSwipeState.lastActionAt;
    const delay = Math.max(
      autoSwipeSettings.delaySeconds * 1000,
      AUTO_SWIPE_MIN_GAP_MS - elapsed,
    );
    autoSwipeState.pending = {
      personId: profile.userId,
      profileName: profile.name || "Profile",
      profileAge: profile.age,
      decision: prediction.decision,
      prediction,
      threshold: autoSwipeSettings.confidence,
      phase: "scheduled",
      attempt: 0,
      startedAt: 0,
    };
    autoSwipeState.status = `${_aiDecisionLabel(prediction)} in ${Math.ceil(delay / 1000)}s`;
    autoSwipeState.timer = window.setTimeout(
      () => _performAutoSwipe(profile.userId, prediction.decision),
      delay,
    );
    _renderAutoSwipePanel(document.getElementById(PANEL_ID));
  }

  function _startAutoSwipe(panel = getOrCreatePanel()) {
    const model = _getAIModel();
    if (!model.ready || !orderedProfiles()[0]) {
      _renderAutoSwipePanel(panel);
      return;
    }
    if (Date.now() > autoSwipeState.confirmUntil) {
      autoSwipeState.confirmUntil = Date.now() + 10000;
      autoSwipeState.status = `Click Confirm within 10 seconds · up to ${autoSwipeSettings.maxActions} swipes`;
      _renderAutoSwipePanel(panel);
      return;
    }

    _requestVisualTraining();
    _clearAutoSwipeTimers();
    autoSwipeState.confirmUntil = 0;
    autoSwipeState.enabled = true;
    autoSwipeState.actions = 0;
    autoSwipeState.pending = null;
    autoSwipeState.lastActionAt = 0;
    autoSwipeState.status = "Starting…";
    _renderAutoSwipePanel(panel);
    _scheduleAutoSwipe();
  }

  function _readAutoSwipeSettings(panel) {
    autoSwipeSettings = _sanitizeAutoSwipeSettings({
      confidence: panel.querySelector("#bi-ai-confidence")?.value,
      delaySeconds: panel.querySelector("#bi-ai-delay")?.value,
      maxActions: panel.querySelector("#bi-ai-max-actions")?.value,
    });
    _saveObject(
      localStorage,
      STORAGE_AUTO_SWIPE_SETTINGS,
      autoSwipeSettings,
    );
    if (autoSwipeState.enabled)
      _stopAutoSwipe("Paused: settings changed", false);
    _renderAutoSwipePanel(panel);
  }

  function _renderAutoSwipeLog(panel) {
    const list = panel?.querySelector("#bi-ai-log-list");
    const count = panel?.querySelector("#bi-ai-log-count");
    const clearButton = panel?.querySelector("#bi-ai-log-clear");
    if (!list || !count) return;
    count.textContent = String(autoSwipeState.logs.length);
    if (clearButton) clearButton.disabled = autoSwipeState.logs.length === 0;
    if (!autoSwipeState.logs.length) {
      list.innerHTML = '<div class="bi-ai-log-empty">Confirmed auto-swipes will appear here with the reason for each direction.</div>';
      return;
    }
    list.innerHTML = autoSwipeState.logs
      .map((entry) => {
        const isLike = entry.decision === "like";
        const direction = isLike ? "Right · Like" : "Left · Pass";
        const profile = entry.age
          ? `${entry.name}, ${entry.age}`
          : entry.name;
        const confidence = Math.round(Number(entry.confidence || 0.5) * 100);
        const mismatch = entry.decision !== entry.expectedDecision;
        const correctionLabel = isLike ? "pass" : "like";
        const reasons = entry.reasons
          .map((reason) => `<li>${esc(reason)}</li>`)
          .join("");
        return `<article class="bi-ai-log-entry ${isLike ? "bi-ai-log-entry--like" : "bi-ai-log-entry--pass"}${mismatch ? " bi-ai-log-entry--mismatch" : ""}">
          <div class="bi-ai-log-row">
            <strong>${isLike ? "→" : "←"} ${direction}</strong>
            <time datetime="${esc(new Date(entry.at).toISOString())}" title="${esc(new Date(entry.at).toLocaleString())}">${esc(_formatTime(entry.at))}</time>
          </div>
          <div class="bi-ai-log-profile">${esc(profile)} · ${confidence}% confidence · ${esc(entry.threshold)}% threshold</div>
          ${mismatch ? `<div class="bi-ai-log-warning">Bumble confirmed the opposite direction from the AI request.</div>` : ""}
          <ul>${reasons}</ul>
          <div class="bi-ai-log-feedback">
            ${entry.feedback
              ? `<span>Teaching AI as ${entry.feedback === "like" ? "Like" : "Pass"}</span>`
              : entry.historyId
                ? `<button type="button" data-bi-ai-correction="${esc(entry.historyId)}" data-bi-training-label="${correctionLabel}">Teach AI: should ${correctionLabel === "like" ? "Like" : "Pass"}</button>`
                : ""}
          </div>
        </article>`;
      })
      .join("");
  }

  function _renderAutoSwipePanel(panel) {
    if (!panel) return;
    const model = _getAIModel();
    const current = orderedProfiles()[0];
    const summaryState = panel.querySelector("#bi-ai-summary-state");
    const modelStatus = panel.querySelector("#bi-ai-model-status");
    const predictionStatus = panel.querySelector("#bi-ai-prediction");
    const runButton = panel.querySelector("#bi-ai-run");
    const tools = panel.querySelector("#bi-ai-tools");
    const historyMetric = panel.querySelector("#bi-ai-history-metric");
    const pictureMetric = panel.querySelector("#bi-ai-picture-metric");
    const accuracyMetric = panel.querySelector("#bi-ai-accuracy-metric");
    const accuracyNote = panel.querySelector("#bi-ai-accuracy-note");
    const aiTab = panel.querySelector("#bi-tab-ai");
    if (!summaryState || !modelStatus || !predictionStatus || !runButton) return;

    const facePipelineFailed =
      !visualTrainingState.active &&
      visualTrainingState.failed > 0 &&
      !model.visual?.counts?.total &&
      visualTrainingState.errors.length > 0;
    summaryState.textContent = autoSwipeState.enabled
      ? `${autoSwipeState.actions}/${autoSwipeSettings.maxActions}`
      : !model.ready
        ? `${model.counts.total}/${model.minimums.total}`
        : visualTrainingState.active
          ? "Learning"
          : model.visual?.usable
            ? "Ready"
            : facePipelineFailed
              ? "Profile-only"
              : model.visual?.ready
              ? "Profile-only"
              : "Profile-only";
    tools?.classList.toggle("bi-ai-tools--running", autoSwipeState.enabled);
    aiTab?.classList.toggle("bi-tab--running", autoSwipeState.enabled);
    historyMetric && (historyMetric.textContent = String(model.counts.total));
    pictureMetric &&
      (pictureMetric.textContent = String(model.visual?.counts?.total || 0));
    const visualAccuracy = Number(model.visual?.balancedAccuracy);
    const visualValidationMin = Number(model.visual?.validationMin);
    const visualValidationMax = Number(model.visual?.validationMax);
    const visualValidationRepeats = Math.max(
      1,
      Number(model.visual?.validationRepeats) || 1,
    );
    const hasVisualAccuracy =
      model.visual?.ready && Number.isFinite(visualAccuracy);
    const hasVisualRange =
      hasVisualAccuracy &&
      Number.isFinite(visualValidationMin) &&
      Number.isFinite(visualValidationMax);
    const minimumVisualAccuracyPercent = Math.round(
      Number(model.visual?.minimumAccuracy || 0.65) * 100,
    );
    if (accuracyMetric) {
      accuracyMetric.textContent = hasVisualAccuracy
        ? `${Math.round(visualAccuracy * 100)}%`
        : "—";
      accuracyMetric.classList.toggle(
        "bi-ai-metric--weak",
        hasVisualAccuracy && !model.visual?.usable,
      );
      accuracyMetric.title = hasVisualRange
        ? `${Math.round(visualAccuracy * 100)}% mean; ${Math.round(visualValidationMin * 100)}–${Math.round(visualValidationMax * 100)}% across ${visualValidationRepeats} fixed validation runs`
        : "";
    }
    if (accuracyNote) {
      if (facePipelineFailed) {
        accuracyNote.textContent = `Face analysis failed: ${visualTrainingState.errors[0]}`;
      } else if (visualTrainingState.active) {
        accuracyNote.textContent = `Rebuilding face model v3: ${visualTrainingState.done}/${visualTrainingState.total} profiles analyzed locally. Validation resumes when the rebuild finishes.`;
      } else if (hasVisualAccuracy) {
        const percent = Math.round(visualAccuracy * 100);
        const qualityGate = model.visual?.usable
          ? "It clears the safety gate and can support auto-swipe decisions."
          : `It is below the ${minimumVisualAccuracyPercent}% face gate, so BeeSpy ignores face scores and can auto-swipe from high-confidence profile signals instead.`;
        const rangeNote = hasVisualRange
          ? ` The ${visualValidationRepeats} fixed runs ranged from ${Math.round(visualValidationMin * 100)}% to ${Math.round(visualValidationMax * 100)}%.`
          : "";
        const chanceNote = percent <= 56
          ? " This is near chance: the learned face patterns are not consistently separating your Likes from Passes, so more swipes alone may not raise it."
          : "";
        accuracyNote.textContent = `${percent}% mean balanced accuracy across ${visualValidationRepeats} fixed 3-fold held-out runs.${rangeNote} ${qualityGate}${chanceNote}`;
      } else {
        accuracyNote.textContent = `Face validation needs ${model.minimums.total}+ profiles with a clear detected face, including ${model.minimums.perClass}+ likes and passes.`;
      }
    }
    const visualStatus = facePipelineFailed
      ? ` · face analysis failed ${visualTrainingState.failed}/${visualTrainingState.total} · ${visualTrainingState.errors[0]}`
      : model.visual?.ready
      ? ` · faces ${model.visual.counts.total} · ${Math.round((model.visual.balancedAccuracy || 0) * 100)}% validation${model.visual.usable ? "" : " · low signal"}`
      : visualTrainingState.active
        ? ` · detecting faces ${visualTrainingState.done}/${visualTrainingState.total}`
        : model.visual?.counts?.total
          ? ` · faces ${model.visual.counts.total}/${model.minimums.total}`
          : " · faces not learned yet";
    modelStatus.textContent = model.ready
      ? `${model.visual?.usable ? "Ready · face-assisted" : "Ready · profile-only"} · ${model.counts.like} likes and ${model.counts.pass} passes${visualStatus}`
      : `Needs ${model.minimums.total}+ unique swipes, including ${model.minimums.perClass}+ likes and passes · now ${model.counts.like}/${model.counts.pass}`;

    if (autoSwipeState.enabled || autoSwipeState.status !== "Off") {
      predictionStatus.textContent = autoSwipeState.status;
    } else if (model.ready && current) {
      const prediction = _aiPrediction(current);
      const reasons = prediction.reasons
        .map((reason) => _aiFeatureLabel(reason.feature))
        .filter(Boolean)
        .slice(0, 2);
      predictionStatus.textContent = `Current: ${_aiDecisionLabel(prediction)}${reasons.length ? ` · ${reasons.join(" · ")}` : ""}`;
    } else {
      predictionStatus.textContent = current
        ? "Keep swiping manually to train the local model"
        : "Waiting for a Bumble profile";
    }

    runButton.textContent = autoSwipeState.enabled
      ? "Stop auto-swipe"
      : Date.now() <= autoSwipeState.confirmUntil
        ? "Confirm auto-swipe"
        : "Start auto-swipe";
    runButton.classList.toggle("bi-ai-stop", autoSwipeState.enabled);
    const currentHasPictures = Boolean(
      current && _validVisualFeatures(_profileWithVisual(current).visualFeatures),
    );
    runButton.disabled =
      !autoSwipeState.enabled &&
      (!model.ready ||
        !current ||
        (model.visual?.usable && !currentHasPictures));
    runButton.title = !model.ready
      ? "More manual Like and Pass history is needed"
      : !model.visual?.usable
        ? `Face validation is below ${minimumVisualAccuracyPercent}%; auto-swipe will ignore face scores and use high-confidence profile signals`
        : !currentHasPictures
          ? "Waiting for a clear current-profile face to be analyzed"
          : "";

    [
      ["#bi-ai-confidence", autoSwipeSettings.confidence],
      ["#bi-ai-delay", autoSwipeSettings.delaySeconds],
      ["#bi-ai-max-actions", autoSwipeSettings.maxActions],
    ].forEach(([selector, value]) => {
      const input = panel.querySelector(selector);
      if (input && document.activeElement !== input)
        input.value = String(value);
    });
    _renderAutoSwipeLog(panel);
  }

  // ── HTML helpers ──────────────────────────────────────────────────────────
  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _cssEscape(s) {
    if (window.CSS?.escape) return CSS.escape(String(s));
    return String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  function row(icon, label, value) {
    if (value === null || value === undefined || value === "") return "";
    return `<div class="bi-row">
      <span class="bi-row-icon">${icon}</span>
      <span class="bi-row-label">${label}</span>
      <span class="bi-row-value">${esc(value)}</span>
    </div>`;
  }

  function _proseItem(icon, label, value, kind = "") {
    if (value === null || value === undefined || value === "") return "";
    return `<button class="bi-prose-item ${kind ? `bi-prose-item--${esc(kind)}` : ""}" type="button" aria-expanded="false">
      <span class="bi-prose-head">
        <span class="bi-prose-icon">${icon}</span>
        <span class="bi-prose-label">${esc(label)}</span>
      </span>
      <span class="bi-prose-value">${esc(value)}</span>
    </button>`;
  }

  function _buildProseBlocks(p) {
    const prompts = (p.prompts || [])
      .map((e) => _proseItem("💬", e.q, e.a, "prompt"))
      .join("");
    const extras = (p.extras || [])
      .map((e) => _proseItem("💬", e.q, e.a, "extra"))
      .join("");
    const about = _proseItem(
      "☯",
      `About ${p.name || ""}`.trim(),
      p.about,
      "about",
    );
    const html = [about, prompts, extras].filter(Boolean).join("");
    return html ? `<div class="bi-prose-list">${html}</div>` : "";
  }

  function myVoteBadge(v) {
    const vote = _voteValue(v);
    if (vote === 2) return ["bi-badge--yes", "👍 Liked"];
    if (vote === 3) return ["bi-badge--no", "👎 Passed"];
    if (vote === 7) return ["bi-badge--super", "⚡ Super"];
    if (vote === VOTE_REPORTED) return ["bi-badge--report", "🚩 Reported"];
    return ["bi-badge--none", "⏳ Pending"];
  }

  function _isActionVote(v) {
    const vote = _voteValue(v);
    return vote === 2 || vote === 3 || vote === 7 || vote === VOTE_REPORTED;
  }

  function _ruleTags(meta) {
    if (!meta.active) return "";
    const scoreTitle = meta.isFit
      ? `Fit score ${meta.score}% meets the minimum ${meta.minScore}%`
      : `Fit score ${meta.score}% is below the minimum ${meta.minScore}% or has a dealbreaker`;
    const score = `<span class="bi-rule-tag ${meta.isFit ? "bi-rule-tag--good" : "bi-rule-tag--warn"}" title="${esc(scoreTitle)}">Fit ${meta.score}%</span>`;
    const redundantGood = new Set(["Age", "Verified", "They voted"]);
    const good = meta.good
      .filter((tag) => !redundantGood.has(tag))
      .slice(0, 3)
      .map(
        (t) => `<span class="bi-rule-tag bi-rule-tag--good">${esc(t)}</span>`,
      );
    const breakers = meta.dealbreakers
      .slice(0, 2)
      .map(
        (t) => `<span class="bi-rule-tag bi-rule-tag--bad">${esc(t)}</span>`,
      );
    const warnings = meta.warnings
      .slice(0, 2)
      .map(
        (t) => `<span class="bi-rule-tag bi-rule-tag--warn">${esc(t)}</span>`,
      );
    const tags = [score, ...breakers, ...good, ...warnings].join("");
    return tags ? `<div class="bi-rule-tags">${tags}</div>` : "";
  }

  // ── Card builders ─────────────────────────────────────────────────────────
  function _buildCardHeader(p, displayIndex, meta, isCurrent) {
    const imgUrl = p.firstPhoto ? _photoUrl(p.firstPhoto, "120x120") : null;
    const [mvCls, mvTxt] = myVoteBadge(p.myVote);
    const hasVotedCls = p.hasUserVoted
      ? "bi-badge--voted"
      : "bi-badge--not-voted";
    const hasVotedTxt = p.hasUserVoted ? "✓ They voted" : "○ No vote yet";

    return `<div class="bi-card-header" role="button" tabindex="0" aria-expanded="false">
      <div class="bi-avatar-wrap">
        ${
          imgUrl
            ? `<img class="bi-avatar" src="${imgUrl}" alt="${esc(p.name)}" loading="lazy">`
            : `<div class="bi-avatar bi-avatar--placeholder">${displayIndex + 1}</div>`
        }
        ${isCurrent ? '<span class="bi-dot"></span>' : ""}
      </div>
      <div class="bi-card-info">
        <div class="bi-card-name">
          ${esc(p.name)}<span class="bi-age">, ${p.age}</span>
          ${p.verified ? '<span class="bi-verified">✓</span>' : ""}
        </div>
        <div class="bi-badges">
          <span class="bi-badge ${mvCls}">${mvTxt}</span>
          <span class="bi-badge ${hasVotedCls}">${hasVotedTxt}</span>
        </div>
        ${_aiCardInsight(p, isCurrent)}
        ${_ruleTags(meta)}
      </div>
      <svg class="bi-chevron" viewBox="0 0 10 6" fill="none">
        <path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5"
              stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>`;
  }

  function _buildPhotoGallery(p) {
    if (!Array.isArray(p.photos) || !p.photos.length) return "";
    const photos = p.photos.slice(0, 8);
    const mainHref = _photoUrl(photos[0], "1600x2000");
    const mainSrc = _photoUrl(photos[0], "720x960");
    return `<div class="bi-gallery">
      <a class="bi-gallery-main" href="${esc(mainHref)}" data-bi-lightbox title="Enlarge picture">
        <img src="${esc(mainSrc)}" alt="${esc(p.name)} photo 1" loading="lazy">
      </a>
      ${
        photos.length > 1
          ? `<div class="bi-gallery-strip">
        ${photos
          .map(
            (
              url,
              idx,
            ) => `<button class="bi-gallery-thumb ${idx === 0 ? "bi-gallery-thumb--active" : ""}" type="button"
          data-large="${esc(_photoUrl(url, "1600x2000"))}"
          data-preview="${esc(_photoUrl(url, "720x960"))}"
          aria-label="Preview photo ${idx + 1}">
          <img src="${esc(_photoUrl(url, "160x160"))}" alt="${esc(p.name)} photo ${idx + 1}" loading="lazy">
        </button>`,
          )
          .join("")}
      </div>`
          : ""
      }
    </div>`;
  }

  function _buildCardBody(p) {
    return `<div class="bi-card-body" hidden>
      ${_buildPhotoGallery(p)}
      <div class="bi-rows">
        ${row("📸", "Photos", p.photoCount)}
        ${row("📍", "Location", _profileLocationText(p))}
        ${row("✨", "Interests", p.interests)}
        ${row("🎯", "Looking for", p.lookingFor)}
        ${row("⚧", "Gender", p.gender)}
        ${row("📏", "Height", p.height)}
        ${row("💼", "Occupation", p.occupation)}
        ${row("🍷", "Drinking", p.drinking)}
        ${row("🚬", "Smoking", p.smoking)}
        ${row("👶", "Kids", p.kids)}
        ${row("🏃", "Exercise", p.exercise)}
        ${row("⭐", "Star sign", p.starSign)}
        ${row("🗳️", "Politics", p.politics)}
        ${row("🙏", "Religion", p.religion)}
        ${row("🎓", "Education", p.education)}
      </div>
      ${_buildProseBlocks(p)}
    </div>`;
  }

  function buildCard(p, i) {
    const meta = _profilePreferenceMeta(p);
    const queueIndex = _queueIndex(p);
    const isCurrent = queueIndex === 0;
    const displayIndex =
      queueIndex === Number.MAX_SAFE_INTEGER ? i : queueIndex;
    const classes = [
      "bi-card",
      isCurrent ? "bi-card--active" : "",
      _isActionVote(p.myVote) ? "bi-card--action-flash" : "",
      meta.isFit ? "bi-card--fit" : "",
      meta.dealbreakers.length ? "bi-card--bad" : "",
      meta.warnings.length ? "bi-card--warn" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<div class="${classes}" data-uid="${esc(p.userId)}">
      ${_buildCardHeader(p, displayIndex, meta, isCurrent)}
      ${_buildCardBody(p)}
    </div>`;
  }

  function buildPanelHTML(profiles, totalProfiles = profiles.length) {
    if (!profiles.length) {
      const emptyText = totalProfiles
        ? "No profiles match"
        : "Navigate to the swipe page";
      return `<div class="bi-empty">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"
                stroke="currentColor" stroke-width="1.5"/>
          <path d="M8 12h8M12 8v8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        <span>${emptyText}</span>
      </div>`;
    }
    return profiles.map(buildCard).join("");
  }

  // ── Card open / close helpers ─────────────────────────────────────────────
  function _openCard(card) {
    card.classList.add("bi-card--open");
    card.querySelector(".bi-card-body").hidden = false;
    card.querySelector(".bi-card-header").setAttribute("aria-expanded", "true");
  }

  function _closeCard(card) {
    card.classList.remove("bi-card--open");
    card.querySelector(".bi-card-body").hidden = true;
    card
      .querySelector(".bi-card-header")
      .setAttribute("aria-expanded", "false");
  }

  // ── Panel template ────────────────────────────────────────────────────────
  function _panelTemplate() {
    return `
      <header class="bi-header">
        <span class="bi-logo">
          <svg id="bi-logo-icon" class="bi-logo-svg" viewBox="0 0 18 18" fill="none"
               xmlns="http://www.w3.org/2000/svg">
            <circle cx="9" cy="9" r="8" stroke="currentColor" stroke-width="1.4"/>
            <path d="M6 9.5l2 2 4-4" stroke="currentColor" stroke-width="1.4"
                  stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          BeeSpy
          <span class="bi-version" id="bi-local-version">v${APP_VERSION}</span>
        </span>
        <div class="bi-header-actions">
          <a class="bi-update-badge" id="bi-update-badge" hidden
             href="https://github.com/Othmane-ElAlami/BeeSpy-Enhanced" target="_blank"
             rel="noopener" title="Update available" aria-label="Update available">↑ Update</a>
          <button class="bi-btn-icon bi-btn-font" id="bi-font-dec"
                  title="Decrease font size" aria-label="Decrease font size">A−</button>
          <button class="bi-btn-icon bi-btn-font" id="bi-font-inc"
                  title="Increase font size" aria-label="Increase font size">A+</button>
          <button class="bi-btn-icon" id="bi-theme-toggle"
                  title="Toggle dark mode" aria-label="Toggle theme">
            <svg class="bi-icon-sun" viewBox="0 0 20 20" fill="none">
              <circle cx="10" cy="10" r="4" stroke="currentColor" stroke-width="1.5"/>
              <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.22 4.22l1.42 1.42M14.36 14.36l1.42 1.42M4.22 15.78l1.42-1.42M14.36 5.64l1.42-1.42"
                    stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
            <svg class="bi-icon-moon" viewBox="0 0 20 20" fill="none">
              <path d="M17.39 11.73A7 7 0 0 1 8.27 2.61 7.002 7.002 0 1 0 17.39 11.73z"
                    stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
          </button>
          <button class="bi-btn-icon" id="bi-privacy-toggle"
                  title="Privacy mode" aria-label="Privacy mode">
            <svg viewBox="0 0 20 20" fill="none">
              <path d="M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z"
                    stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
              <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM4 16 16 4"
                    stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
          </button>
          <button class="bi-btn-icon" id="bi-mode-toggle"
                  title="Panel mode" aria-label="Panel mode">
            <svg viewBox="0 0 20 20" fill="none">
              <path d="M4 4h12v12H4zM12 4v12" stroke="currentColor" stroke-width="1.5"
                    stroke-linejoin="round"/>
            </svg>
          </button>
          <button class="bi-btn-icon" id="bi-collapse"
                  title="Collapse" aria-label="Collapse panel">
            <svg viewBox="0 0 20 20" fill="none">
              <path d="M5 10h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
          </button>
        </div>
      </header>
      <div class="bi-quota-bar" id="bi-quota-bar" hidden></div>
      <nav class="bi-tabs" role="tablist" aria-label="BeeSpy views">
        <button class="bi-tab" id="bi-tab-queue" type="button" role="tab" data-bi-tab="queue">Queue</button>
        <button class="bi-tab" id="bi-tab-ai" type="button" role="tab" data-bi-tab="ai">AI</button>
        <button class="bi-tab" id="bi-tab-rules" type="button" role="tab" data-bi-tab="rules">Rules</button>
        <button class="bi-tab" id="bi-tab-history" type="button" role="tab" data-bi-tab="history">History</button>
        <button class="bi-tab" id="bi-tab-fields" type="button" role="tab" data-bi-tab="fields">Fields</button>
      </nav>
      <section class="bi-tools" id="bi-tools">
        <div class="bi-search-row">
          <input class="bi-input" id="bi-search" type="search" placeholder="Search" autocomplete="off">
        </div>
        <div class="bi-chip-row">
          <button class="bi-chip" id="bi-filter-voted" type="button" aria-pressed="false">Voted</button>
          <button class="bi-chip" id="bi-filter-verified" type="button" aria-pressed="false">Verified</button>
          <button class="bi-chip" id="bi-filter-fit" type="button" aria-pressed="false">Fit</button>
        </div>
      </section>
      <section class="bi-ai-panel" id="bi-ai-panel" hidden>
        <div class="bi-ai-tools" id="bi-ai-tools">
          <header class="bi-ai-heading">
            <div class="bi-ai-title">
              <span class="bi-ai-spark" aria-hidden="true">✦</span>
              <div>
                <strong>Local preference AI</strong>
                <span>History + face-only learning</span>
              </div>
            </div>
            <span class="bi-ai-summary-state" id="bi-ai-summary-state">0/20</span>
          </header>
          <div class="bi-ai-body">
            <div class="bi-ai-model-status" id="bi-ai-model-status">Scanning local history…</div>
            <div class="bi-ai-metrics" role="list" aria-label="AI training measurements">
              <div role="listitem">
                <strong id="bi-ai-history-metric">0</strong>
                <span>Labeled swipes</span>
              </div>
              <div role="listitem">
                <strong id="bi-ai-picture-metric">0</strong>
                <span>Face profiles</span>
              </div>
              <div role="listitem">
                <strong id="bi-ai-accuracy-metric">—</strong>
                <span>Face validation</span>
              </div>
            </div>
            <div class="bi-ai-prediction" id="bi-ai-prediction" role="status" aria-live="polite"></div>
            <div class="bi-ai-settings">
              <label>
                <span>Confidence %</span>
                <input id="bi-ai-confidence" type="number" min="55" max="95" step="1" inputmode="numeric">
              </label>
              <label>
                <span>Delay seconds</span>
                <input id="bi-ai-delay" type="number" min="2" max="10" step="1" inputmode="numeric">
              </label>
              <label>
                <span>Session limit</span>
                <input id="bi-ai-max-actions" type="number" min="1" max="50" step="1" inputmode="numeric">
              </label>
            </div>
            <div class="bi-ai-actions">
              <button class="bi-export-btn" id="bi-ai-run" type="button">Start auto-swipe</button>
              <span>Weak face signals are ignored · uncertainty pauses</span>
            </div>
            <details class="bi-ai-log-tools" id="bi-ai-log-tools">
              <summary>
                <span>Confirmed swipe log</span>
                <span class="bi-ai-log-count" id="bi-ai-log-count">0</span>
              </summary>
              <div class="bi-ai-log-body">
                <div class="bi-ai-log-head">
                  <span>Right/left is recorded only after Bumble confirms the vote.</span>
                  <button class="bi-ai-log-clear" id="bi-ai-log-clear" type="button" disabled>Clear</button>
                </div>
                <div class="bi-ai-log-list" id="bi-ai-log-list" role="log" aria-live="polite" aria-label="Confirmed AI swipe decisions"></div>
              </div>
            </details>
            <details class="bi-ai-explainer">
              <summary>How does it train so quickly, and how accurate is it?</summary>
              <div>
                <p><strong>Face-only and local.</strong> A bundled MediaPipe BlazeFace detector selects the largest clear face. BeeSpy analyzes only that crop; it skips photos with no reliable face and never falls back to the full picture. It detects a face but does not recognize identity or infer age, gender, religion, or clothing.</p>
                <p><strong>Fast by design.</strong> Face model v3 briefly decodes each crop at 64×64 and reduces it to 240 non-reversible measurements of illumination-normalized facial structure, edge layout, local texture, and broad color. Training-fold-fitted PCA compresses those measurements to 20 components before a small local preference classifier fits them from at most 2,000 manually labeled or explicitly corrected swipes.</p>
                <p><strong>Pickiness is supported.</strong> Likes and Passes receive equal total weight while fitting, and validation uses balanced accuracy, so an uneven history such as 69 Likes and 233 Passes is expected. Five fixed, class-aware 3-fold runs prevent one new swipe from reshuffling the entire test set. The model still needs at least ${window.BeeSpyAI?.MIN_CLASS_EXAMPLES || 5} clear-face examples from each side.</p>
                <p><strong>Accuracy is measured, not guessed.</strong> <span id="bi-ai-accuracy-note">Face validation becomes available once both Like and Pass history are represented. A weak face result is ignored instead of blocking profile-only auto-swipe.</span></p>
                <p>The confidence beside the current profile means certainty between your learned Like and Pass patterns. It is not the chance of getting a match, and BeeSpy does not claim a single overall match-rate accuracy.</p>
              </div>
            </details>
          </div>
        </div>
      </section>
      <section class="bi-preferences-panel" id="bi-preferences-panel" hidden>
        <label class="bi-check" title="Soft preference: raises Fit when they already voted on you">
          <input type="checkbox" id="bi-pref-voted"><span>Prefer voted</span>
        </label>
        <label class="bi-check" title="Soft preference: raises Fit when the profile is verified">
          <input type="checkbox" id="bi-pref-verified"><span>Prefer verified</span>
        </label>
        <label class="bi-check" title="Dealbreaker: marks smoking profiles as not fit">
          <input type="checkbox" id="bi-pref-no-smoking"><span>No smoking</span>
        </label>
        <label class="bi-field" title="Minimum score required for the Fit filter">
          <span>Min fit %</span>
          <input type="number" min="0" max="100" step="5" id="bi-pref-min-score" inputmode="numeric">
        </label>
        <label class="bi-field">
          <span>Min age</span>
          <input type="number" min="18" step="1" id="bi-pref-min-age" inputmode="numeric">
        </label>
        <label class="bi-field">
          <span>Max age</span>
          <input type="number" min="18" step="1" id="bi-pref-max-age" inputmode="numeric">
        </label>
        <label class="bi-field">
          <span>Max distance</span>
          <input type="number" min="1" step="1" id="bi-pref-max-distance" inputmode="numeric">
        </label>
        <label class="bi-field">
          <span>Min photos</span>
          <input type="number" min="1" step="1" id="bi-pref-min-photos" inputmode="numeric">
        </label>
        <label class="bi-field bi-field--full">
          <span>Location contains</span>
          <input type="text" id="bi-pref-location" placeholder="Casablanca, Rabat">
        </label>
        <label class="bi-field">
          <span>Min height cm</span>
          <input type="number" min="100" step="1" id="bi-pref-min-height" inputmode="numeric">
        </label>
        <label class="bi-field">
          <span>Max height cm</span>
          <input type="number" min="100" step="1" id="bi-pref-max-height" inputmode="numeric">
        </label>
        <label class="bi-field bi-field--full">
          <span>Looking for</span>
          <input type="text" id="bi-pref-looking-for" placeholder="Relationship">
        </label>
        <label class="bi-field">
          <span>Drinking</span>
          <input type="text" id="bi-pref-drinking" placeholder="Socially">
        </label>
        <label class="bi-field">
          <span>Smoking</span>
          <input type="text" id="bi-pref-smoking" placeholder="Never">
        </label>
        <label class="bi-field">
          <span>Kids</span>
          <input type="text" id="bi-pref-kids" placeholder="Want">
        </label>
        <label class="bi-field">
          <span>Exercise</span>
          <input type="text" id="bi-pref-exercise" placeholder="Active">
        </label>
        <label class="bi-field bi-field--wide">
          <span>Education</span>
          <input type="text" id="bi-pref-education" placeholder="Graduate, School">
        </label>
        <label class="bi-field bi-field--full">
          <span>Positive words</span>
          <input type="text" id="bi-pref-include-text" placeholder="Music, Hiking">
        </label>
        <label class="bi-field bi-field--full">
          <span>Negative words</span>
          <input type="text" id="bi-pref-exclude-text" placeholder="Smoking, Crypto">
        </label>
      </section>
      <section class="bi-history-panel" id="bi-history-panel" hidden>
        <div class="bi-history-head">
          <span id="bi-history-summary">Recent swipes</span>
          <button class="bi-link-btn" id="bi-clear-history" type="button">Clear</button>
        </div>
        <div class="bi-history-controls">
          <input class="bi-input" id="bi-history-search" type="search"
                 placeholder="Search history" autocomplete="off">
          <details class="bi-history-tools" id="bi-history-filter-tools">
            <summary>Filters &amp; sorting</summary>
            <div class="bi-history-tools-body">
              <div class="bi-history-control-row">
            <select class="bi-input bi-history-select" id="bi-history-vote" aria-label="Filter by vote">
              <option value="all">All votes</option>
              <option value="liked">Liked</option>
              <option value="passed">Passed</option>
              <option value="super">Super</option>
              <option value="reported">Reported</option>
            </select>
            <select class="bi-input bi-history-select" id="bi-history-sort" aria-label="Sort history">
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="name">Name</option>
              <option value="fit">Best fit</option>
            </select>
            <select class="bi-input bi-history-select" id="bi-history-date" aria-label="Filter by date">
              <option value="all">All dates</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </select>
              </div>
              <div class="bi-chip-row bi-history-chip-row">
            <button class="bi-chip" id="bi-history-filter-voted" type="button" aria-pressed="false">They voted</button>
            <button class="bi-chip" id="bi-history-filter-verified" type="button" aria-pressed="false">Verified</button>
            <button class="bi-chip" id="bi-history-filter-fit" type="button" aria-pressed="false">Fit</button>
            <button class="bi-chip" id="bi-history-filter-favorite" type="button" aria-pressed="false">★ Favorites</button>
              </div>
            </div>
          </details>
          <details class="bi-history-tools" id="bi-history-backup-tools">
            <summary>Backup, restore &amp; photo cache</summary>
            <div class="bi-history-tools-body">
              <div class="bi-history-export-row">
            <label class="bi-history-select-all">
              <input type="checkbox" id="bi-history-select-all">
              <span>Select shown</span>
            </label>
            <select class="bi-input bi-history-export-format" id="bi-history-export-format" aria-label="Export format">
              <option value="zip">Complete ZIP + photos</option>
              <option value="photos">Photos ZIP</option>
              <option value="json">JSON metadata</option>
              <option value="csv">CSV metadata</option>
            </select>
            <button class="bi-export-btn" id="bi-history-export" type="button">Export</button>
              </div>
              <div class="bi-history-import-row">
            <label class="bi-import-btn">
              Import JSON / ZIP
              <input id="bi-history-import-file" type="file" accept=".json,.zip,application/json,application/zip" hidden>
            </label>
            <label class="bi-import-btn">
              Import extracted folder
              <input id="bi-history-import-folder" type="file" webkitdirectory directory multiple hidden>
            </label>
              </div>
              <div class="bi-import-note">Use ZIP or extracted folder to restore actual pictures; JSON alone restores metadata.</div>
              <div class="bi-cache-row">
            <span id="bi-cache-status">Photo cache: checking…</span>
            <button class="bi-link-btn" id="bi-cache-clear" type="button">Clear cache</button>
              </div>
              <div class="bi-import-preview" id="bi-import-preview" hidden>
            <strong id="bi-import-title">Import ready</strong>
            <span id="bi-import-details"></span>
            <div>
              <button class="bi-export-btn" id="bi-import-merge" type="button">Merge</button>
              <button class="bi-link-btn" id="bi-import-replace" type="button">Replace all</button>
              <button class="bi-link-btn" id="bi-import-cancel" type="button">Cancel</button>
            </div>
              </div>
              <div class="bi-export-status" id="bi-export-status" role="status" aria-live="polite"></div>
            </div>
          </details>
        </div>
        <div class="bi-history-list" id="bi-history-list"></div>
      </section>
      <section class="bi-fields-panel" id="bi-fields-panel" hidden>
        <div class="bi-history-head">
          <span>Discovered fields</span>
          <span class="bi-mini-note">Unknown profile data</span>
        </div>
        <div class="bi-fields-list" id="bi-fields-list"></div>
      </section>
      <div class="bi-body" id="bi-body"></div>
      <footer class="bi-footer" id="bi-footer">
        <span class="bi-footer-copy">
          <span class="bi-status" id="bi-status">Waiting for Bumble</span>
          <span class="bi-footer-meta" id="bi-footer-meta"></span>
        </span>
        <span class="bi-footer-count" id="bi-footer-count"></span>
      </footer>
      <div class="bi-resize-grip" aria-hidden="true"></div>`;
  }

  // ── Font size ─────────────────────────────────────────────────────────────
  function _applyFontSize(panel) {
    panel.style.setProperty("--bi-font-size", fontSize + "px");
  }

  function _setChip(panel, id, active) {
    const chip = panel.querySelector(id);
    if (!chip) return;
    chip.classList.toggle("bi-chip--active", active);
    chip.setAttribute("aria-pressed", String(active));
  }

  function _syncControlState(panel) {
    const search = panel.querySelector("#bi-search");
    if (search && search.value !== searchQuery) search.value = searchQuery;

    _setChip(panel, "#bi-filter-voted", filters.voted === true);
    _setChip(panel, "#bi-filter-verified", filters.verified === true);
    _setChip(panel, "#bi-filter-fit", filters.fit === true);

    panel.dataset.tab = activeTab;
    panel.querySelectorAll(".bi-tab").forEach((tab) => {
      const isActive = tab.dataset.biTab === activeTab;
      tab.classList.toggle("bi-tab--active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
    });

    const tabVisibility = {
      "#bi-tools": activeTab === "queue",
      "#bi-body": activeTab === "queue",
      "#bi-ai-panel": activeTab === "ai",
      "#bi-preferences-panel": activeTab === "rules",
      "#bi-history-panel": activeTab === "history",
      "#bi-fields-panel": activeTab === "fields",
    };
    Object.entries(tabVisibility).forEach(([selector, visible]) => {
      const el = panel.querySelector(selector);
      if (el) el.hidden = !visible;
    });

    PREF_CHECKBOXES.forEach(([key, id]) => {
      const el = panel.querySelector(`#${id}`);
      if (el) el.checked = preferences[key] === true;
    });
    PREF_INPUTS.forEach(([key, id]) => {
      const el = panel.querySelector(`#${id}`);
      const value = String(preferences[key] || "");
      if (el && el.value !== value) el.value = value;
    });
    _renderAutoSwipePanel(panel);
  }

  function _readPreferences(panel) {
    preferences = { ...DEFAULT_PREFS };
    PREF_CHECKBOXES.forEach(([key, id]) => {
      preferences[key] = panel.querySelector(`#${id}`)?.checked === true;
    });
    PREF_INPUTS.forEach(([key, id]) => {
      preferences[key] = (panel.querySelector(`#${id}`)?.value || "").trim();
    });
    _saveObject(localStorage, STORAGE_PREFS, preferences);
  }

  function _historyItemHTML(item) {
    const [badgeCls] = myVoteBadge(item.vote);
    const profile = item.profile || item;
    const title = `${esc(profile.name || item.name || "Unknown")}${profile.age || item.age ? `, ${esc(profile.age || item.age)}` : ""}`;
    const photos = Array.isArray(profile.photos)
      ? profile.photos
      : item.photos || [];
    const firstPhoto = profile.firstPhoto || item.firstPhoto || photos[0] || "";
    const meta = [
      profile.hasUserVoted || item.hasUserVoted ? "They voted" : "",
      profile.verified || item.verified ? "Verified" : "",
      _profileLocationText(profile) || item.location || item.distance,
      profile.photoCount || item.photoCount
        ? `${profile.photoCount || item.photoCount} photos`
        : "",
      _formatTime(item.at),
    ]
      .filter(Boolean)
      .map(esc)
      .join(" &middot; ");
    const rows = [
      [
        "Location",
        _profileLocationText(profile) || item.location || item.distance,
      ],
      ["Looking for", profile.lookingFor],
      ["Interests", profile.interests],
      ["Gender", profile.gender],
      ["Occupation", profile.occupation],
      ["Height", profile.height],
      ["Drinking", profile.drinking],
      ["Smoking", profile.smoking],
      ["Kids", profile.kids],
      ["Exercise", profile.exercise],
      ["Star sign", profile.starSign],
      ["Politics", profile.politics],
      ["Religion", profile.religion],
      ["Education", profile.education],
    ].filter(([, value]) => value);
    const promptRows = (profile.prompts || []).slice(0, 6).filter((e) => e.a);
    const extraRows = (profile.extras || []).slice(0, 4).filter((e) => e.a);
    const fitMeta = _profilePreferenceMeta(profile);
    const checked = selectedHistoryIds.has(item.id) ? " checked" : "";
    const favorite = item.favorite === true;
    const tags = Array.isArray(item.tags) ? item.tags.join(", ") : "";

    return `<article class="bi-history-item" data-history-id="${esc(item.id)}">
      <label class="bi-history-picker" title="Select for export">
        <input class="bi-history-checkbox" type="checkbox" data-history-id="${esc(item.id)}"${checked}>
      </label>
      ${
        firstPhoto
          ? `<a class="bi-history-photo" href="${esc(_photoUrl(firstPhoto, "1600x2000"))}" data-bi-lightbox title="Enlarge picture">
        <img src="${esc(_photoUrl(firstPhoto, "160x160"))}"${_cacheKeyAttr(firstPhoto)} alt="${title}" loading="lazy">
      </a>`
          : '<div class="bi-history-photo bi-history-photo--empty"></div>'
      }
      <div class="bi-history-copy">
        <div class="bi-history-top">
          <span class="bi-badge ${badgeCls}">${_voteLabel(item.vote)}</span>
          <span class="bi-history-actions">
            <button class="bi-favorite-btn${favorite ? " bi-favorite-btn--active" : ""}" type="button" data-history-id="${esc(item.id)}" aria-pressed="${favorite}" title="${favorite ? "Remove from favorites" : "Add to favorites"}">★</button>
            <button class="bi-link-btn bi-history-delete" type="button" data-history-id="${esc(item.id)}">Delete</button>
          </span>
        </div>
        <div class="bi-history-name">${title}</div>
        <div class="bi-history-meta">${meta}${fitMeta.active ? ` &middot; Fit ${fitMeta.score}%` : ""}</div>
        ${item.tags?.length ? `<div class="bi-history-tag-preview">${item.tags.slice(0, 4).map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>` : ""}
        <details class="bi-history-record-details">
          <summary>Profile details${photos.length ? ` · ${photos.length} photos` : ""}</summary>
          <div class="bi-history-record-body">
          ${
          rows.length
            ? `<div class="bi-history-detail">
          ${rows
            .slice(0, 10)
            .map(
              ([label, value]) =>
                `<span><strong>${esc(label)}</strong> ${esc(value)}</span>`,
            )
            .join("")}
        </div>`
            : ""
        }
        ${profile.about ? `<div class="bi-history-about">${esc(profile.about)}</div>` : ""}
        ${
          promptRows.length
            ? `<div class="bi-history-extra">
          ${promptRows.map((e) => `<span><strong>${esc(e.q || e.id)}</strong> ${esc(e.a)}</span>`).join("")}
        </div>`
            : ""
        }
        ${
          extraRows.length
            ? `<div class="bi-history-extra">
          ${extraRows.map((e) => `<span><strong>${esc(e.q || e.id)}</strong> ${esc(e.a)}</span>`).join("")}
        </div>`
            : ""
        }
        ${
          photos.length > 1
            ? `<div class="bi-history-photos">
          ${photos
            .slice(0, 6)
            .map(
              (
                url,
                idx,
              ) => `<a href="${esc(_photoUrl(url, "1600x2000"))}" data-bi-lightbox title="Enlarge saved photo ${idx + 1}">
            <img src="${esc(_photoUrl(url, "96x96"))}"${_cacheKeyAttr(url)} alt="${title} photo ${idx + 1}" loading="lazy">
          </a>`,
            )
            .join("")}
        </div>`
            : ""
        }
          </div>
        </details>
        <details class="bi-history-personal">
          <summary>${item.notes || item.tags?.length ? "Notes & tags · saved" : "Add notes & tags"}</summary>
          <div class="bi-history-personal-fields">
            <label><span>Tags</span><input class="bi-history-tags" type="text" data-history-id="${esc(item.id)}" value="${esc(tags)}" placeholder="Interesting, review later"></label>
            <label><span>Private notes</span><textarea class="bi-history-notes" data-history-id="${esc(item.id)}" rows="2" placeholder="Add a note…">${esc(item.notes || "")}</textarea></label>
          </div>
        </details>
      </div>
    </article>`;
  }

  function _historyProfile(item = {}) {
    return item.profile && typeof item.profile === "object"
      ? item.profile
      : item;
  }

  function _historySearchText(item = {}) {
    return [
      _profileSearchText(_historyProfile(item)),
      item.voteLabel,
      _voteLabel(item.vote),
      item.favorite ? "favorite starred" : "",
      ...(Array.isArray(item.tags) ? item.tags : []),
      item.notes,
      new Date(Number(item.at || 0)).toLocaleString(),
    ]
      .join(" ")
      .toLowerCase();
  }

  function _visibleHistory() {
    const terms = String(historyFilters.query || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const expectedVote = {
      liked: 2,
      passed: 3,
      super: 7,
      reported: VOTE_REPORTED,
    }[historyFilters.vote];
    const dateCutoff = {
      today: new Date().setHours(0, 0, 0, 0),
      "7d": Date.now() - 7 * 86400000,
      "30d": Date.now() - 30 * 86400000,
      "90d": Date.now() - 90 * 86400000,
    }[historyFilters.date];

    const items = history.filter((item) => {
      const profile = _historyProfile(item);
      if (terms.length) {
        const text = _historySearchText(item);
        if (!terms.every((term) => text.includes(term))) return false;
      }
      if (
        historyFilters.vote !== "all" &&
        _voteValue(item.vote) !== expectedVote
      )
        return false;
      if (historyFilters.voted && !profile.hasUserVoted && !item.hasUserVoted)
        return false;
      if (historyFilters.verified && !profile.verified && !item.verified)
        return false;
      if (historyFilters.fit && !_profilePreferenceMeta(profile).isFit)
        return false;
      if (historyFilters.favorite && item.favorite !== true) return false;
      if (dateCutoff && Number(item.at || 0) < dateCutoff) return false;
      return true;
    });

    return items.sort((a, b) => {
      if (historyFilters.sort === "oldest")
        return Number(a.at || 0) - Number(b.at || 0);
      if (historyFilters.sort === "name")
        return String(_historyProfile(a).name || a.name || "").localeCompare(
          String(_historyProfile(b).name || b.name || ""),
        );
      if (historyFilters.sort === "fit")
        return (
          _profilePreferenceMeta(_historyProfile(b)).score -
          _profilePreferenceMeta(_historyProfile(a)).score
        );
      return Number(b.at || 0) - Number(a.at || 0);
    });
  }

  function _saveHistoryFilters() {
    _saveObject(localStorage, STORAGE_HISTORY_FILTERS, historyFilters);
  }

  function _exportItems() {
    const visible = _visibleHistory();
    if (!selectedHistoryIds.size) return visible;
    return history.filter((item) => selectedHistoryIds.has(item.id));
  }

  function _startHistoryExport(panel) {
    if (exportInProgress) return;
    const items = _exportItems();
    const status = panel.querySelector("#bi-export-status");
    if (!items.length) {
      if (status) status.textContent = "Nothing to export";
      return;
    }

    const format = panel.querySelector("#bi-history-export-format")?.value || "zip";
    const exportItems = items.map((item) => {
      const profile = _historyProfile(item);
      const photos = Array.from(
        new Set(
          [
          ...(Array.isArray(profile.photos) ? profile.photos : []),
          ...(Array.isArray(item.photos) ? item.photos : []),
          profile.firstPhoto,
          item.firstPhoto,
          ]
            .map((url) => _photoUrl(url, "1600x2000"))
            .filter(Boolean),
        ),
      );
      const clonedItem = _safeJsonClone(item) || {};
      return {
        ...clonedItem,
        photos,
        firstPhoto: photos[0] || "",
        photoCount: photos.length,
        fitScore: _profilePreferenceMeta(profile).score,
        profile: {
          ..._safeJsonClone(profile),
          photos,
          firstPhoto: photos[0] || "",
          photoCount: photos.length,
        },
      };
    });

    exportInProgress = true;
    const button = panel.querySelector("#bi-history-export");
    if (button) button.disabled = true;
    if (status)
      status.textContent =
        format === "zip" || format === "photos"
          ? `Preparing ${items.length} profiles and their pictures…`
          : `Preparing ${items.length} profiles…`;
    window.postMessage(
      { type: MSG_EXPORT_REQUEST, format, history: exportItems },
      "*",
    );
  }

  function _importedLocalPhotos(item = {}) {
    const profile = _historyProfile(item);
    return (profile.photos || item.photos || []).filter((url) =>
      String(url || "").startsWith("data:image/"),
    );
  }

  function _mergeImportedHistory(importedItems) {
    const byId = new Map(_normalizeHistory(history).map((item) => [item.id, item]));
    _normalizeHistory(importedItems).forEach((imported) => {
      const existing = byId.get(imported.id);
      if (!existing) {
        byId.set(imported.id, imported);
        return;
      }
      const importedProfile = _historyProfile(imported);
      const existingProfile = _historyProfile(existing);
      const localPhotos = _importedLocalPhotos(imported);
      const merged = {
        ...imported,
        ...existing,
        favorite: existing.favorite === true || imported.favorite === true,
        notes: String(existing.notes || imported.notes || ""),
        tags: Array.from(
          new Set([...(existing.tags || []), ...(imported.tags || [])]),
        ),
        profile: { ...importedProfile, ...existingProfile },
      };
      if (localPhotos.length) {
        merged.photos = [...localPhotos];
        merged.firstPhoto = localPhotos[0];
        merged.photoCount = localPhotos.length;
        merged.profile = {
          ...merged.profile,
          photos: [...localPhotos],
          firstPhoto: localPhotos[0],
          photoCount: localPhotos.length,
        };
      }
      byId.set(imported.id, merged);
    });
    return Array.from(byId.values()).sort(
      (a, b) => Number(b.at || 0) - Number(a.at || 0),
    );
  }

  function _applyPendingImport(mode, panel) {
    if (!pendingImport) return;
    const imported = pendingImport;
    if (history.length) {
      window.postMessage(
        {
          type: MSG_EXPORT_REQUEST,
          format: "zip",
          history: _safeJsonClone(history),
          silent: true,
        },
        "*",
      );
    }
    history =
      mode === "replace"
        ? _normalizeHistory(imported.history).sort(
            (a, b) => Number(b.at || 0) - Number(a.at || 0),
          )
        : _mergeImportedHistory(imported.history);
    pendingImport = null;
    selectedHistoryIds.clear();
    _saveHistory();
    panel
      .querySelectorAll("#bi-history-import-file, #bi-history-import-folder")
      .forEach((input) => (input.value = ""));
    const status = panel.querySelector("#bi-export-status");
    if (status)
      status.textContent = `${mode === "replace" ? "Restored" : "Merged"} ${imported.recordCount} profiles${history.length ? ` · ${history.length} total` : ""}`;
    _renderHistoryPanel(panel);
    _syncBodyHeight(panel);
  }

  function _updateCacheStatus(panel) {
    const cacheStatus = panel.querySelector("#bi-cache-status");
    if (cacheStatus) {
      const size = photoCacheStats.bytes >= 1048576
        ? `${(photoCacheStats.bytes / 1048576).toFixed(1)} MB`
        : `${Math.round(photoCacheStats.bytes / 1024)} KB`;
      cacheStatus.textContent = `Photo cache: ${photoCacheStats.count} pictures · ${size}`;
    }
  }

  function _renderHistoryPanel(panel) {
    const list = panel.querySelector("#bi-history-list");
    if (!list) return;

    const visible = _visibleHistory();
    _updateCacheStatus(panel);
    const summary = panel.querySelector("#bi-history-summary");
    if (summary)
      summary.textContent = `${visible.length} of ${history.length} swipes`;

    const search = panel.querySelector("#bi-history-search");
    if (search && search.value !== historyFilters.query)
      search.value = historyFilters.query;
    const vote = panel.querySelector("#bi-history-vote");
    if (vote && vote.value !== historyFilters.vote)
      vote.value = historyFilters.vote;
    const sort = panel.querySelector("#bi-history-sort");
    if (sort && sort.value !== historyFilters.sort)
      sort.value = historyFilters.sort;
    const date = panel.querySelector("#bi-history-date");
    if (date && date.value !== historyFilters.date)
      date.value = historyFilters.date;
    _setChip(panel, "#bi-history-filter-voted", historyFilters.voted === true);
    _setChip(
      panel,
      "#bi-history-filter-verified",
      historyFilters.verified === true,
    );
    _setChip(panel, "#bi-history-filter-fit", historyFilters.fit === true);
    _setChip(
      panel,
      "#bi-history-filter-favorite",
      historyFilters.favorite === true,
    );
    const filterTools = panel.querySelector("#bi-history-filter-tools");
    if (filterTools) {
      const activeFilterCount = [
        historyFilters.vote !== "all",
        historyFilters.date !== "all",
        historyFilters.voted,
        historyFilters.verified,
        historyFilters.fit,
        historyFilters.favorite,
      ].filter(Boolean).length;
      const summary = filterTools.querySelector("summary");
      if (summary)
        summary.textContent = activeFilterCount
          ? `Filters & sorting · ${activeFilterCount} active`
          : "Filters & sorting";
      filterTools.classList.toggle(
        "bi-history-tools--active",
        activeFilterCount > 0,
      );
    }

    const importPreview = panel.querySelector("#bi-import-preview");
    if (importPreview) importPreview.hidden = !pendingImport;
    if (pendingImport) {
      const backupTools = panel.querySelector("#bi-history-backup-tools");
      if (backupTools) backupTools.open = true;
      const title = panel.querySelector("#bi-import-title");
      const details = panel.querySelector("#bi-import-details");
      if (title) title.textContent = `${pendingImport.recordCount} profiles ready`;
      if (details)
        details.textContent = pendingImport.pictureCount
          ? `${pendingImport.pictureCount} local pictures · ${pendingImport.source}`
          : pendingImport.importType === "json"
            ? `Metadata only · choose the complete ZIP or extracted folder to restore pictures`
            : `0 local pictures · ${pendingImport.source}`;
    }

    const allVisibleSelected =
      visible.length > 0 &&
      visible.every((item) => selectedHistoryIds.has(item.id));
    const selectAll = panel.querySelector("#bi-history-select-all");
    if (selectAll) {
      selectAll.checked = allVisibleSelected;
      selectAll.indeterminate =
        !allVisibleSelected && visible.some((item) => selectedHistoryIds.has(item.id));
    }

    const exportButton = panel.querySelector("#bi-history-export");
    if (exportButton) {
      const count = selectedHistoryIds.size || visible.length;
      exportButton.textContent = selectedHistoryIds.size
        ? `Export ${count} selected`
        : `Export ${count}`;
      exportButton.disabled = exportInProgress || count === 0;
    }

    if (activeTab !== "history") {
      list.innerHTML = "";
      return;
    }

    if (!history.length) {
      list.innerHTML = '<div class="bi-history-empty">No swipes yet</div>';
    } else if (!visible.length) {
      list.innerHTML = '<div class="bi-history-empty">No history matches</div>';
    } else {
      list.innerHTML = visible.map(_historyItemHTML).join("");
    }
  }

  function _discoveredFields(profiles = orderedProfiles()) {
    const map = new Map();
    profiles.forEach((profile) => {
      (profile.extras || []).forEach((field) => {
        if (_isPromptField(field)) return;
        const key = field.id || field.q;
        if (!key) return;
        const item = map.get(key) || {
          id: field.id || key,
          label: field.q || key,
          count: 0,
          samples: [],
        };
        item.count++;
        if (
          field.a &&
          !item.samples.includes(field.a) &&
          item.samples.length < 3
        ) {
          item.samples.push(field.a);
        }
        map.set(key, item);
      });
    });
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    );
  }

  function _renderFieldsPanel(panel, profiles = orderedProfiles()) {
    const fields = _discoveredFields(profiles);
    const list = panel.querySelector("#bi-fields-list");
    if (!list) return;
    if (!fields.length) {
      list.innerHTML =
        '<div class="bi-history-empty">No unknown fields in queue</div>';
      return;
    }

    list.innerHTML = fields
      .map(
        (field) => `<div class="bi-field-item">
      <div class="bi-field-item-head">
        <span>${esc(field.label)}</span>
        <strong>${field.count}</strong>
      </div>
      <div class="bi-field-id">${esc(field.id)}</div>
      <div class="bi-field-samples">${field.samples.map(esc).join(" · ")}</div>
    </div>`,
      )
      .join("");
  }

  function _updateFooter(panel, shown, total) {
    const count = panel.querySelector("#bi-footer-count");
    if (count) count.textContent = total ? `Shown ${shown}/${total}` : "";

    const meta = panel.querySelector("#bi-footer-meta");
    if (!meta) return;
    const bits = [
      diagnostics.historyStorage === "fallback" ? "Archive fallback" : "",
      panelMode !== "floating" ? panelMode : "",
      privacyMode ? "privacy" : "",
      autoSwipeState.enabled
        ? `AI ${autoSwipeState.actions}/${autoSwipeSettings.maxActions}`
        : "",
    ].filter(Boolean);
    meta.textContent = bits.join(" · ");
  }

  function _diagnosticText(totalProfiles) {
    if (diagnostics.lastError) return diagnostics.lastError;
    if (
      diagnostics.lastVoteAt &&
      (!diagnostics.lastBatchAt ||
        diagnostics.lastVoteAt > diagnostics.lastBatchAt)
    ) {
      return `${diagnostics.lastVoteLabel} ${_formatAgo(diagnostics.lastVoteAt)}`;
    }
    if (diagnostics.lastBatchAt) {
      return `Captured ${diagnostics.lastBatchCount} profiles ${_formatAgo(diagnostics.lastBatchAt)}`;
    }
    if (diagnostics.apiSeen) {
      return totalProfiles
        ? "Bumble API connected"
        : "Connected, waiting for encounters";
    }
    return "Waiting for Bumble queue";
  }

  function _updateDiagnostics(panel, totalProfiles) {
    const status = panel.querySelector("#bi-status");
    if (!status) return;
    const text = _diagnosticText(totalProfiles);
    status.textContent = text;
    status.title =
      [
        diagnostics.lastStatus ? `HTTP ${diagnostics.lastStatus}` : "",
        diagnostics.lastApiAt ? `API ${_formatAgo(diagnostics.lastApiAt)}` : "",
        diagnostics.parseErrors
          ? `${diagnostics.parseErrors} parse errors`
          : "",
      ]
        .filter(Boolean)
        .join(" · ") || text;
    status.classList.toggle("bi-status--error", Boolean(diagnostics.lastError));
  }

  function _applyPrivacyMode(panel) {
    panel.classList.toggle("bi-privacy", privacyMode);
    const btn = panel.querySelector("#bi-privacy-toggle");
    if (!btn) return;
    const label = privacyMode ? "Privacy mode on" : "Privacy mode off";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.classList.toggle("bi-btn-mode-active", privacyMode);
  }

  function _togglePrivacyMode(panel = getOrCreatePanel()) {
    privacyMode = !privacyMode;
    sessionStorage.setItem(STORAGE_PRIVACY, String(privacyMode));
    _applyPrivacyMode(panel);
  }

  function _setCollapsed(panel, collapsed) {
    panel.classList.toggle("bi--collapsed", collapsed);
    const button = panel.querySelector("#bi-collapse");
    if (!button) return;
    button.setAttribute(
      "aria-label",
      collapsed ? "Expand panel" : "Collapse panel",
    );
    button.title = collapsed ? "Expand" : "Collapse";
    button
      .querySelector("svg path")
      ?.setAttribute("d", collapsed ? "M5 10h10M10 5v10" : "M5 10h10");
  }

  function _toggleCollapsed(panel = getOrCreatePanel()) {
    const collapse = !panel.classList.contains("bi--collapsed");
    if (collapse && autoSwipeState.enabled)
      _stopAutoSwipe("Stopped: panel was collapsed", false);
    _setCollapsed(panel, collapse);
    _renderAutoSwipePanel(panel);
  }

  function _setActiveTab(panel = getOrCreatePanel(), tab = "queue") {
    if (!PANEL_TABS.includes(tab)) return;
    if (tab !== "ai" && autoSwipeState.enabled)
      _stopAutoSwipe("Stopped: left the AI tab", false);
    activeTab = tab;
    localStorage.setItem(STORAGE_TAB, activeTab);
    if (activeTab === "ai" || autoSwipeState.enabled)
      _requestVisualTraining();
    _syncControlState(panel);
    if (activeTab === "history") {
      _renderHistoryPanel(panel);
      window.postMessage({ type: MSG_CACHE_STATS }, "*");
    }
    if (activeTab === "fields") _renderFieldsPanel(panel);
    _syncBodyHeight(panel);
  }

  function _toggleRulesPanel(panel = getOrCreatePanel()) {
    _setActiveTab(panel, activeTab === "rules" ? "queue" : "rules");
  }

  function _toggleHistoryPanel(panel = getOrCreatePanel()) {
    _setActiveTab(panel, activeTab === "history" ? "queue" : "history");
  }

  function _toggleFieldsPanel(panel = getOrCreatePanel()) {
    _setActiveTab(panel, activeTab === "fields" ? "queue" : "fields");
  }

  function _closeDrawers(panel = getOrCreatePanel()) {
    if (activeTab === "queue") return false;
    _setActiveTab(panel, "queue");
    return true;
  }

  function _updateQuotaBar(panel) {
    const quotaBar = panel.querySelector("#bi-quota-bar");
    if (!quotaBar) return;

    if (quotaRemaining === null || quotaMax === null) {
      quotaBar.hidden = true;
      return;
    }

    const remaining = Math.max(0, quotaRemaining);
    const max = Math.max(1, quotaMax);
    const percent = Math.max(0, Math.min(100, (remaining / max) * 100));
    const low = remaining <= Math.max(3, Math.ceil(max * 0.15));
    quotaBar.classList.toggle("bi-quota-bar--low", low);
    quotaBar.innerHTML = `<div class="bi-quota-copy">
      <span>Likes left</span>
      <strong>${remaining} / ${max}</strong>
    </div>
    <div class="bi-quota-track" aria-hidden="true">
      <span style="width:${percent.toFixed(1)}%"></span>
    </div>
    <div class="bi-quota-hint">${low ? "Low" : "Available"}</div>`;
    quotaBar.hidden = false;
  }

  function _applyPanelMode(panel) {
    PANEL_MODES.forEach((mode) => panel.classList.remove(`bi-mode-${mode}`));
    panel.classList.add(`bi-mode-${panelMode}`);
    panel.dataset.mode = panelMode;

    const btn = panel.querySelector("#bi-mode-toggle");
    if (btn) {
      const label = `Panel mode: ${panelMode}`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
      btn.classList.toggle("bi-btn-mode-active", panelMode !== "floating");
    }

    _syncBodyHeight(panel);
  }

  function _cyclePanelMode(panel) {
    const idx = PANEL_MODES.indexOf(panelMode);
    panelMode = PANEL_MODES[(idx + 1) % PANEL_MODES.length];
    if (panelMode === "compact" && autoSwipeState.enabled)
      _stopAutoSwipe("Stopped: compact mode hides AI controls", false);
    localStorage.setItem(STORAGE_MODE, panelMode);
    _applyPanelMode(panel);
    _renderAutoSwipePanel(panel);
  }

  function _closeLightbox() {
    document.getElementById(LIGHTBOX_ID)?.remove();
  }

  function _openLightbox(url, alt = "Profile picture") {
    if (!url) return;
    _closeLightbox();
    const lightbox = document.createElement("div");
    lightbox.id = LIGHTBOX_ID;
    lightbox.className = "bi-lightbox";
    lightbox.setAttribute("role", "dialog");
    lightbox.setAttribute("aria-modal", "true");
    lightbox.setAttribute("aria-label", "Enlarged profile picture");
    lightbox.innerHTML = `<button class="bi-lightbox-close" type="button" aria-label="Close enlarged picture">×</button><img alt="${esc(alt)}">`;
    lightbox.querySelector("img").src = url;
    lightbox.addEventListener("click", (event) => {
      if (
        event.target === lightbox ||
        event.target.closest(".bi-lightbox-close")
      )
        _closeLightbox();
    });
    document.body.appendChild(lightbox);
    lightbox.querySelector(".bi-lightbox-close")?.focus();
  }

  // ── Panel DOM ─────────────────────────────────────────────────────────────
  function getOrCreatePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement("div");
      panel.id = PANEL_ID;
      panel.setAttribute("data-theme", theme);
      panel.innerHTML = _panelTemplate();
      document.body.appendChild(panel);
      _applyFontSize(panel);
      _restoreSize(panel);
      _restorePosition(panel);
      _applyPanelMode(panel);
      _applyPrivacyMode(panel);
      _syncBodyHeight(panel);
      _attachPanelEvents(panel);
      _makeDraggable(panel, panel.querySelector(".bi-header"));
      _makeResizable(panel, panel.querySelector(".bi-resize-grip"));
      _syncControlState(panel);
      _renderHistoryPanel(panel);
      _renderFieldsPanel(panel);
      window.postMessage({ type: MSG_CACHE_STATS }, "*");
    }
    return panel;
  }

  // ── Panel events ──────────────────────────────────────────────────────────
  function _attachPanelEvents(panel) {
    panel.addEventListener("click", (event) => {
      const photoLink = event.target.closest("[data-bi-lightbox]");
      if (!photoLink) return;
      event.preventDefault();
      event.stopPropagation();
      const image = photoLink.querySelector("img");
      _openLightbox(photoLink.href, image?.alt || "Profile picture");
    });

    panel.querySelector("#bi-collapse").addEventListener("click", (e) => {
      e.stopPropagation();
      _toggleCollapsed(panel);
    });

    const adjustFont = (delta) => {
      fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, fontSize + delta));
      _applyFontSize(panel);
      localStorage.setItem(STORAGE_FONT, fontSize);
    };
    panel.querySelector("#bi-font-dec").addEventListener("click", (e) => {
      e.stopPropagation();
      adjustFont(-1);
    });
    panel.querySelector("#bi-font-inc").addEventListener("click", (e) => {
      e.stopPropagation();
      adjustFont(+1);
    });

    panel.querySelector("#bi-theme-toggle").addEventListener("click", (e) => {
      e.stopPropagation();
      theme = theme === "light" ? "dark" : "light";
      panel.setAttribute("data-theme", theme);
      localStorage.setItem(STORAGE_THEME, theme);
    });

    panel.querySelector("#bi-privacy-toggle").addEventListener("click", (e) => {
      e.stopPropagation();
      _togglePrivacyMode(panel);
    });

    panel.querySelector("#bi-mode-toggle").addEventListener("click", (e) => {
      e.stopPropagation();
      _cyclePanelMode(panel);
    });

    panel.querySelectorAll(".bi-tab").forEach((tab) => {
      tab.addEventListener("click", () =>
        _setActiveTab(panel, tab.dataset.biTab),
      );
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const idx = PANEL_TABS.indexOf(activeTab);
        const delta = e.key === "ArrowRight" ? 1 : -1;
        const next =
          PANEL_TABS[(idx + delta + PANEL_TABS.length) % PANEL_TABS.length];
        _setActiveTab(panel, next);
        panel.querySelector(`[data-bi-tab="${next}"]`)?.focus();
      });
    });

    panel.querySelector("#bi-search").addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderPanel();
    });

    const toggleFilter = (key) => {
      filters = { ...filters, [key]: !filters[key] };
      _saveObject(localStorage, STORAGE_FILTERS, filters);
      renderPanel();
    };
    panel
      .querySelector("#bi-filter-voted")
      .addEventListener("click", () => toggleFilter("voted"));
    panel
      .querySelector("#bi-filter-verified")
      .addEventListener("click", () => toggleFilter("verified"));
    panel
      .querySelector("#bi-filter-fit")
      .addEventListener("click", () => toggleFilter("fit"));

    panel.querySelector("#bi-ai-run").addEventListener("click", () => {
      if (autoSwipeState.enabled) _stopAutoSwipe("Stopped by user");
      else _startAutoSwipe(panel);
    });
    panel.querySelector("#bi-ai-log-list").addEventListener("click", (event) => {
      const correction = event.target.closest("[data-bi-ai-correction]");
      if (!correction) return;
      _correctAutoSwipe(
        correction.dataset.biAiCorrection,
        correction.dataset.biTrainingLabel,
        panel,
      );
    });
    panel.querySelector("#bi-ai-log-clear").addEventListener("click", () => {
      autoSwipeState.logs = [];
      history.forEach((item) => {
        if (!item || typeof item !== "object" || !item.aiDecision) return;
        if (!item.decisionSource)
          item.decisionSource = item.trainingLabel ? "corrected" : "auto-swipe";
        delete item.aiDecision;
      });
      _saveHistory();
      _renderAutoSwipeLog(panel);
    });
    panel
      .querySelectorAll(
        "#bi-ai-confidence, #bi-ai-delay, #bi-ai-max-actions",
      )
      .forEach((input) =>
        input.addEventListener("change", () =>
          _readAutoSwipeSettings(panel),
        ),
      );

    panel.querySelector("#bi-clear-history").addEventListener("click", () => {
      if (autoSwipeState.enabled)
        _stopAutoSwipe("Stopped: history was cleared", false);
      history = [];
      selectedHistoryIds.clear();
      _saveHistory();
      _renderHistoryPanel(panel);
      _syncControlState(panel);
      _syncBodyHeight(panel);
    });

    panel.querySelector("#bi-history-list").addEventListener("click", (e) => {
      const favoriteButton = e.target.closest(".bi-favorite-btn");
      if (favoriteButton) {
        e.preventDefault();
        e.stopPropagation();
        const item = history.find((entry) => entry.id === favoriteButton.dataset.historyId);
        if (item) {
          item.favorite = item.favorite !== true;
          _saveHistory();
          _renderHistoryPanel(panel);
        }
        return;
      }
      const deleteButton = e.target.closest(".bi-history-delete");
      if (!deleteButton) return;
      e.preventDefault();
      e.stopPropagation();
      const id = deleteButton.dataset.historyId;
      history = history.filter((item) => item.id !== id);
      selectedHistoryIds.delete(id);
      _saveHistory();
      _renderHistoryPanel(panel);
      _updateFooter(panel, visibleProfiles().length, orderedProfiles().length);
      _syncControlState(panel);
      _syncBodyHeight(panel);
    });

    panel.querySelector("#bi-history-list").addEventListener("change", (e) => {
      const checkbox = e.target.closest(".bi-history-checkbox");
      if (checkbox) {
        const id = checkbox.dataset.historyId;
        if (checkbox.checked) selectedHistoryIds.add(id);
        else selectedHistoryIds.delete(id);
        _renderHistoryPanel(panel);
        return;
      }
      const tagsInput = e.target.closest(".bi-history-tags");
      const notesInput = e.target.closest(".bi-history-notes");
      const personalInput = tagsInput || notesInput;
      if (!personalInput) return;
      const item = history.find((entry) => entry.id === personalInput.dataset.historyId);
      if (!item) return;
      if (tagsInput) {
        item.tags = Array.from(
          new Set(
            tagsInput.value
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        );
      } else {
        item.notes = notesInput.value.trim();
      }
      _saveHistory();
    });

    panel.querySelector("#bi-history-search").addEventListener("input", (e) => {
      historyFilters = { ...historyFilters, query: e.target.value };
      _saveHistoryFilters();
      _renderHistoryPanel(panel);
    });

    panel.querySelector("#bi-history-vote").addEventListener("change", (e) => {
      historyFilters = { ...historyFilters, vote: e.target.value };
      _saveHistoryFilters();
      _renderHistoryPanel(panel);
    });

    panel.querySelector("#bi-history-sort").addEventListener("change", (e) => {
      historyFilters = { ...historyFilters, sort: e.target.value };
      _saveHistoryFilters();
      _renderHistoryPanel(panel);
    });

    panel.querySelector("#bi-history-date").addEventListener("change", (e) => {
      historyFilters = { ...historyFilters, date: e.target.value };
      _saveHistoryFilters();
      _renderHistoryPanel(panel);
    });

    const toggleHistoryFilter = (key) => {
      historyFilters = { ...historyFilters, [key]: !historyFilters[key] };
      _saveHistoryFilters();
      _renderHistoryPanel(panel);
    };
    panel
      .querySelector("#bi-history-filter-voted")
      .addEventListener("click", () => toggleHistoryFilter("voted"));
    panel
      .querySelector("#bi-history-filter-verified")
      .addEventListener("click", () => toggleHistoryFilter("verified"));
    panel
      .querySelector("#bi-history-filter-fit")
      .addEventListener("click", () => toggleHistoryFilter("fit"));
    panel
      .querySelector("#bi-history-filter-favorite")
      .addEventListener("click", () => toggleHistoryFilter("favorite"));

    panel.querySelector("#bi-history-select-all").addEventListener("change", (e) => {
      _visibleHistory().forEach((item) => {
        if (e.target.checked) selectedHistoryIds.add(item.id);
        else selectedHistoryIds.delete(item.id);
      });
      _renderHistoryPanel(panel);
    });

    panel
      .querySelector("#bi-history-export")
      .addEventListener("click", () => _startHistoryExport(panel));

    panel
      .querySelector("#bi-import-merge")
      .addEventListener("click", () => _applyPendingImport("merge", panel));
    panel
      .querySelector("#bi-import-replace")
      .addEventListener("click", () => _applyPendingImport("replace", panel));
    panel.querySelector("#bi-import-cancel").addEventListener("click", () => {
      pendingImport = null;
      panel
        .querySelectorAll("#bi-history-import-file, #bi-history-import-folder")
        .forEach((input) => (input.value = ""));
      _renderHistoryPanel(panel);
    });
    panel.querySelector("#bi-cache-clear").addEventListener("click", () => {
      if (
        !window.confirm(
          "Clear BeeSpy's binary photo cache? Imported pictures that exist only in the cache will no longer be available unless you import their ZIP or folder again.",
        )
      )
        return;
      cachedPhotoData.clear();
      requestedCachedPhotos.clear();
      photoCacheStats = { count: 0, bytes: 0 };
      window.postMessage({ type: MSG_CACHE_CLEAR }, "*");
      _renderHistoryPanel(panel);
    });

    panel.querySelectorAll("#bi-preferences-panel input").forEach((input) => {
      input.addEventListener("input", () => {
        _readPreferences(panel);
        renderPanel();
      });
      input.addEventListener("change", () => {
        _readPreferences(panel);
        renderPanel();
      });
    });

    _attachCardEvents(panel);
  }

  function _attachCardEvents(panel) {
    panel.querySelector("#bi-body").addEventListener("click", (e) => {
      const thumb = e.target.closest(".bi-gallery-thumb");
      if (thumb) {
        e.preventDefault();
        e.stopPropagation();
        const gallery = thumb.closest(".bi-gallery");
        const main = gallery?.querySelector(".bi-gallery-main");
        const img = main?.querySelector("img");
        if (main && img) {
          main.href = thumb.dataset.large || main.href;
          img.src = thumb.dataset.preview || img.src;
          gallery
            .querySelectorAll(".bi-gallery-thumb--active")
            .forEach((t) => t.classList.remove("bi-gallery-thumb--active"));
          thumb.classList.add("bi-gallery-thumb--active");
        }
        return;
      }

      const proseItem = e.target.closest(".bi-prose-item");
      if (proseItem) {
        e.preventDefault();
        e.stopPropagation();
        const expanded = proseItem.classList.toggle("bi-prose-item--expanded");
        proseItem.setAttribute("aria-expanded", String(expanded));
        return;
      }

      const header = e.target.closest(".bi-card-header");
      if (!header) return;
      const card = header.closest(".bi-card");
      const isOpen = card.classList.contains("bi-card--open");
      panel.querySelectorAll(".bi-card--open").forEach((other) => {
        if (other !== card) _closeCard(other);
      });
      isOpen ? _closeCard(card) : _openCard(card);
    });

    panel.querySelector("#bi-body").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const header = e.target.closest(".bi-card-header");
        if (header) {
          e.preventDefault();
          header.click();
        }
      }
    });
  }

  // ── Render ────────────────────────────────────────────────────────────────
  function renderPanel() {
    const panel = getOrCreatePanel();
    const body = panel.querySelector("#bi-body");
    const allProfiles = orderedProfiles();
    const profiles = visibleProfiles(allProfiles);
    const openUid = body.querySelector(".bi-card--open")?.dataset.uid ?? null;

    body.innerHTML = buildPanelHTML(profiles, allProfiles.length);

    const toOpen = openUid
      ? body.querySelector(`.bi-card[data-uid="${_cssEscape(openUid)}"]`)
      : null;
    if (toOpen) _openCard(toOpen);

    if (activeTab === "ai" || autoSwipeState.enabled)
      _requestVisualTraining();
    _syncControlState(panel);
    _renderHistoryPanel(panel);
    _renderFieldsPanel(panel, allProfiles);
    _updateFooter(panel, profiles.length, allProfiles.length);
    _updateDiagnostics(panel, allProfiles.length);

    _updateQuotaBar(panel);
    _syncBodyHeight(panel);
    _scheduleAutoSwipe();
  }

  // ── Position persistence ──────────────────────────────────────────────────
  function _savePosition(el) {
    if (el.style.left) localStorage.setItem(STORAGE_POS_LEFT, el.style.left);
    if (el.style.top) localStorage.setItem(STORAGE_POS_TOP, el.style.top);
  }

  function _restorePosition(el) {
    const left = localStorage.getItem(STORAGE_POS_LEFT);
    const top = localStorage.getItem(STORAGE_POS_TOP);
    if (left && top) {
      el.style.left = left;
      el.style.top = top;
      el.style.right = "auto";
    }
  }

  // ── Size persistence ──────────────────────────────────────────────────────
  function _saveSize(el) {
    localStorage.setItem(STORAGE_WIDTH, el.style.width);
    localStorage.setItem(STORAGE_HEIGHT, el.style.height);
  }

  function _restoreSize(el) {
    const w = localStorage.getItem(STORAGE_WIDTH);
    const h = localStorage.getItem(STORAGE_HEIGHT);
    if (w) el.style.width = w;
    if (h) el.style.height = h;
  }

  // ── Body height sync ──────────────────────────────────────────────────────
  function _syncBodyHeight(el) {
    const body = el.querySelector("#bi-body");
    if (!body) return;
    const fixedHeight = Array.from(el.children).reduce((sum, child) => {
      if (child === body) return sum;
      const style = getComputedStyle(child);
      if (style.display === "none" || style.position === "absolute") return sum;
      return sum + child.offsetHeight;
    }, 0);
    const available = el.clientHeight - fixedHeight;
    body.style.maxHeight = Math.max(60, available) + "px";
  }

  // ── Resize ────────────────────────────────────────────────────────────────
  function _makeResizable(el, grip) {
    grip.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX,
        startY = e.clientY;
      const startW = el.offsetWidth,
        startH = el.offsetHeight;

      const onMove = (ev) => {
        el.style.width =
          Math.min(
            PANEL_MAX_WIDTH,
            Math.max(PANEL_MIN_WIDTH, startW + ev.clientX - startX),
          ) + "px";
        el.style.height =
          Math.min(
            window.innerHeight - 20,
            Math.max(PANEL_MIN_HEIGHT, startH + ev.clientY - startY),
          ) + "px";
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        _saveSize(el);
        _syncBodyHeight(el);
      };

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp, { once: true });
    });
  }

  // ── Drag ──────────────────────────────────────────────────────────────────
  function _makeDraggable(el, handle) {
    let ox = 0,
      oy = 0;
    handle.style.cursor = "grab";
    handle.addEventListener("mousedown", (e) => {
      if (panelMode === "docked") return;
      if (e.target.closest(".bi-btn-icon, .bi-update-badge")) return;
      e.preventDefault();
      handle.style.cursor = "grabbing";
      const r = el.getBoundingClientRect();
      ox = e.clientX - r.left;
      oy = e.clientY - r.top;
      const onMove = (ev) => {
        el.style.left = Math.max(0, ev.clientX - ox) + "px";
        el.style.top = Math.max(0, ev.clientY - oy) + "px";
        el.style.right = "auto";
      };
      const onUp = () => {
        handle.style.cursor = "grab";
        document.removeEventListener("mousemove", onMove);
        _savePosition(el);
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp, { once: true });
    });
  }

  function _isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest('input, textarea, select, [contenteditable="true"]'),
    );
  }

  function _attachKeyboardShortcuts() {
    if (shortcutsAttached) return;
    shortcutsAttached = true;

    document.addEventListener("keydown", (e) => {
      const panel = document.getElementById(PANEL_ID);

      if (e.key === "Escape" && document.getElementById(LIGHTBOX_ID)) {
        e.preventDefault();
        _closeLightbox();
        return;
      }

      if (
        e.key === "Escape" &&
        panel &&
        panel.contains(document.activeElement)
      ) {
        if (_closeDrawers(panel)) {
          e.preventDefault();
          return;
        }
      }

      if (_isTypingTarget(e.target)) return;
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;

      const key = e.key.toLowerCase();
      if (!["b", "p", "m", "h", "r", "u", "/"].includes(key)) return;

      e.preventDefault();
      const activePanel = getOrCreatePanel();

      if (key === "b") {
        _toggleCollapsed(activePanel);
      } else if (key === "p") {
        _togglePrivacyMode(activePanel);
      } else if (key === "m") {
        _cyclePanelMode(activePanel);
      } else if (key === "h") {
        _toggleHistoryPanel(activePanel);
      } else if (key === "r") {
        _toggleRulesPanel(activePanel);
      } else if (key === "u") {
        _toggleFieldsPanel(activePanel);
      } else if (key === "/") {
        _setCollapsed(activePanel, false);
        activePanel.querySelector("#bi-search")?.focus();
      }
    });
  }

  // ── MutationObserver ──────────────────────────────────────────────────────
  const _observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (
          node.matches('[data-qa-role="encounters-user"]') ||
          node.querySelector('[data-qa-role="encounters-user"]')
        ) {
          requestAnimationFrame(renderPanel);
          return;
        }
      }
    }
  });

  // ── Persistent history bridge ──────────────────────────────────────────────
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;

    if (e.data.type === MSG_HISTORY_LOADED) {
      history = _mergeHistory(history, e.data.history);
      autoSwipeState.logs = _autoSwipeLogsFromHistory(history);
      diagnostics.historyStorage = "extension";
      _saveHistory();
      renderPanel();
      window.setTimeout(() => {
        _requestVisualTraining();
        const panel = document.getElementById(PANEL_ID);
        if (panel) _renderAutoSwipePanel(panel);
      }, 500);
    } else if (e.data.type === MSG_HISTORY_SAVED) {
      diagnostics.historyStorage = "extension";
      diagnostics.historySavedAt = Date.now();
      diagnostics.lastError =
        diagnostics.lastError === "History storage is full"
          ? ""
          : diagnostics.lastError;
      renderPanel();
    } else if (e.data.type === MSG_HISTORY_ERROR) {
      diagnostics.historyStorage = "fallback";
      diagnostics.lastError = e.data.message || "History storage failed";
      renderPanel();
    } else if (e.data.type === MSG_EXPORT_PROGRESS) {
      const status = document.getElementById("bi-export-status");
      if (status) status.textContent = e.data.message || "Preparing export…";
    } else if (e.data.type === MSG_EXPORT_DONE) {
      exportInProgress = false;
      const panel = document.getElementById(PANEL_ID);
      const status = document.getElementById("bi-export-status");
      if (status)
        status.textContent = e.data.message || "Export downloaded";
      if (panel) _renderHistoryPanel(panel);
    } else if (e.data.type === MSG_EXPORT_ERROR) {
      exportInProgress = false;
      const panel = document.getElementById(PANEL_ID);
      const status = document.getElementById("bi-export-status");
      if (status)
        status.textContent = e.data.message || "Export failed";
      if (panel) _renderHistoryPanel(panel);
    } else if (e.data.type === MSG_IMPORT_READY) {
      pendingImport = {
        source: String(e.data.source || "BeeSpy backup"),
        recordCount: Number(e.data.recordCount || 0),
        pictureCount: Number(e.data.pictureCount || 0),
        importType: String(e.data.importType || "json"),
        history: _normalizeHistory(e.data.history),
      };
      const panel = document.getElementById(PANEL_ID);
      const status = document.getElementById("bi-export-status");
      if (status) status.textContent = "Review the import preview below";
      if (panel) {
        _renderHistoryPanel(panel);
        _syncBodyHeight(panel);
      }
    } else if (e.data.type === MSG_IMPORT_ERROR) {
      pendingImport = null;
      const panel = document.getElementById(PANEL_ID);
      const status = document.getElementById("bi-export-status");
      if (status) status.textContent = e.data.message || "Import failed";
      if (panel) _renderHistoryPanel(panel);
    } else if (e.data.type === MSG_HISTORY_MIGRATED) {
      history = _normalizeHistory(e.data.history);
      _invalidateAIModel();
      _saveObject(localStorage, STORAGE_HISTORY, history);
      const panel = document.getElementById(PANEL_ID);
      if (panel) _renderHistoryPanel(panel);
    } else if (e.data.type === MSG_CACHE_RESOLVED) {
      const key = String(e.data.key || "");
      const dataUrl = String(e.data.dataUrl || "");
      if (key && dataUrl) {
        cachedPhotoData.set(key, dataUrl);
        document
          .querySelectorAll(
            `[data-bi-cache-key="${_cssEscape(key)}"]`,
          )
          .forEach((image) => {
            image.src = dataUrl;
            const link = image.closest("a[data-bi-lightbox]");
            if (link) link.href = dataUrl;
          });
      }
    } else if (e.data.type === MSG_CACHE_STATUS) {
      photoCacheStats = {
        count: Number(e.data.count || 0),
        bytes: Number(e.data.bytes || 0),
      };
      const panel = document.getElementById(PANEL_ID);
      if (panel) _updateCacheStatus(panel);
    } else if (e.data.type === MSG_VISUAL_PROGRESS) {
      if (e.data.requestId !== visualTrainingState.requestId) return;
      visualTrainingState.active = true;
      visualTrainingState.done = Number(e.data.done || 0);
      visualTrainingState.total = Number(e.data.total || visualTrainingState.total || 0);
      visualTrainingState.failed = Number(e.data.failed || 0);
      visualTrainingState.errors = (Array.isArray(e.data.errors) ? e.data.errors : [])
        .map((value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 240))
        .filter(Boolean)
        .slice(0, 5);
      const panel = document.getElementById(PANEL_ID);
      if (panel) _renderAutoSwipePanel(panel);
    } else if (e.data.type === MSG_VISUAL_RESULTS) {
      if (e.data.requestId !== visualTrainingState.requestId) return;
      const finalVisualBatch = e.data.partial !== true;
      _mergeVisualResults(
        e.data.results,
        false,
        finalVisualBatch || autoSwipeState.enabled,
      );
      visualTrainingState.total = Number(e.data.total || visualTrainingState.total || 0);
      visualTrainingState.failed = Number(e.data.failed || 0);
      visualTrainingState.errors = (Array.isArray(e.data.errors) ? e.data.errors : [])
        .map((value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 240))
        .filter(Boolean)
        .slice(0, 5);
      visualTrainingState.active = e.data.partial === true;
      if (!visualTrainingState.active) {
        visualTrainingState.done = visualTrainingState.total;
        _saveHistory();
        window.setTimeout(_requestVisualTraining, 0);
      }
      const panel = document.getElementById(PANEL_ID);
      if (panel) {
        if (finalVisualBatch || autoSwipeState.enabled) renderPanel();
        else _renderAutoSwipePanel(panel);
      }
      if (autoSwipeState.enabled) _scheduleAutoSwipe();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" && autoSwipeState.enabled)
      _stopAutoSwipe("Stopped: Bumble tab was hidden");
  });

  // ── Version / icon update ─────────────────────────────────────────────────
  // version-check.js runs in ISOLATED world (has chrome.runtime + bypasses CSP)
  // and posts { type, local, remote, iconUrl } once the fetch resolves.
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.type !== "__beespy_version__") return;
    const { local, remote, iconUrl } = e.data;
    _log("version received: local =", local, "remote =", remote);

    const versionLabel = document.getElementById("bi-local-version");
    if (versionLabel && local) versionLabel.textContent = `v${local}`;

    if (iconUrl) {
      const placeholder = document.getElementById("bi-logo-icon");
      if (placeholder) {
        const img = Object.assign(document.createElement("img"), {
          className: "bi-ext-icon",
          src: iconUrl,
          width: 18,
          height: 18,
          alt: "",
        });
        placeholder.replaceWith(img);
      }
    }

    if (remote && _isNewerVersion(remote, local)) {
      _log("update available:", local, "→", remote);
      const badge = document.getElementById("bi-update-badge");
      if (badge) {
        badge.hidden = false;
        badge.title = `Update available: v${local} → v${remote}`;
        badge.textContent = `↑ v${remote}`;
      } else {
        _warn("#bi-update-badge not found in DOM");
      }
    } else if (remote) {
      _log("up to date");
    }
  });

  function _isNewerVersion(remote, local) {
    const parse = (v) => v.split(".").map(Number);
    const [rMaj, rMin, rPat] = parse(remote);
    const [lMaj, lMin, lPat] = parse(local);
    if (rMaj !== lMaj) return rMaj > lMaj;
    if (rMin !== lMin) return rMin > lMin;
    return rPat > lPat;
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  function _start() {
    if (document.body) {
      _observer.observe(document.body, { childList: true, subtree: true });
      _attachKeyboardShortcuts();
      window.__beeSpy = {
        store,
        order,
        orderedProfiles,
        visibleProfiles,
        discoveredFields: _discoveredFields,
        distanceDebug(profile = orderedProfiles()[0]) {
          return {
            candidates: _profileDistanceCandidates(profile),
            text: _profileDistanceText(profile),
            km: _profileDistanceKm(profile),
          };
        },
        get filters() {
          return filters;
        },
        get preferences() {
          return preferences;
        },
        get history() {
          return history;
        },
        get diagnostics() {
          return diagnostics;
        },
        get privacyMode() {
          return privacyMode;
        },
        get panelMode() {
          return panelMode;
        },
        get activeTab() {
          return activeTab;
        },
        ai: {
          get model() {
            const model = _getAIModel();
            return {
              ready: model.ready,
              counts: model.counts,
              minimums: model.minimums,
              reliability: model.reliability,
              vocabularySize: model.vocabularySize,
              visual: model.visual,
            };
          },
          predict(profile = orderedProfiles()[0]) {
            return _aiPrediction(profile || {});
          },
          start() {
            _startAutoSwipe();
          },
          stop() {
            _stopAutoSwipe("Stopped from console");
          },
          get state() {
            return {
              enabled: autoSwipeState.enabled,
              actions: autoSwipeState.actions,
              status: autoSwipeState.status,
              logs: autoSwipeState.logs.map((entry) => ({ ...entry })),
              pending: autoSwipeState.pending
                ? { ...autoSwipeState.pending, prediction: undefined }
                : null,
            };
          },
        },
      };
      renderPanel();
      window.postMessage({ type: MSG_HISTORY_LOAD }, "*");
      _log("Ready ✓");
    } else {
      document.addEventListener("DOMContentLoaded", _start, { once: true });
    }
  }

  _start();
})();
