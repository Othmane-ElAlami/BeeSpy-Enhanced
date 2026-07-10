/**
 * BeeSpy — persistent history storage bridge (ISOLATED world)
 *
 * content.js runs in MAIN world to patch Bumble's XHR. This isolated bridge
 * owns chrome.storage.local so saved swipe history persists with the extension.
 */
(function () {
  const KEY = 'bi-history';
  const LOAD = '__beespy_history_load__';
  const LOADED = '__beespy_history_loaded__';
  const SAVE = '__beespy_history_save__';
  const SAVED = '__beespy_history_saved__';
  const ERROR = '__beespy_history_error__';

  function post(type, payload = {}) {
    window.postMessage({ type, ...payload }, '*');
  }

  window.addEventListener('message', event => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === LOAD) {
      chrome.storage.local.get({ [KEY]: [] }, data => {
        const err = chrome.runtime.lastError;
        if (err) {
          post(ERROR, { message: err.message || 'History load failed' });
          return;
        }
        post(LOADED, { history: Array.isArray(data[KEY]) ? data[KEY] : [] });
      });
    } else if (msg.type === SAVE) {
      const history = Array.isArray(msg.history) ? msg.history : [];
      chrome.storage.local.set({ [KEY]: history }, () => {
        const err = chrome.runtime.lastError;
        if (err) {
          post(ERROR, { message: err.message || 'History save failed' });
          return;
        }
        post(SAVED, { count: history.length });
      });
    }
  });
})();
