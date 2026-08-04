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
  const EXPORT = '__beespy_export_request__';
  const EXPORT_PROGRESS = '__beespy_export_progress__';
  const EXPORT_DONE = '__beespy_export_done__';
  const EXPORT_ERROR = '__beespy_export_error__';
  const FETCH_PHOTO = '__beespy_fetch_photo__';
  const IMPORT_READY = '__beespy_import_ready__';
  const IMPORT_ERROR = '__beespy_import_error__';
  const CACHE_GET = '__beespy_photo_cache_get__';
  const CACHE_PUT = '__beespy_photo_cache_put__';
  const CACHE_WARM = '__beespy_photo_cache_warm__';
  const CACHE_STATS = '__beespy_photo_cache_stats__';
  const CACHE_CLEAR = '__beespy_photo_cache_clear__';
  const CACHE_RESOLVE = '__beespy_cache_resolve__';
  const CACHE_RESOLVED = '__beespy_cache_resolved__';
  const HISTORY_MIGRATED = '__beespy_history_migrated__';
  const CACHE_STATUS = '__beespy_cache_status__';
  const VISUAL_TRAIN = '__beespy_visual_train__';
  const VISUAL_PROGRESS = '__beespy_visual_progress__';
  const VISUAL_RESULTS = '__beespy_visual_results__';
  const TRUSTED_CLICK_REQUEST = '__beespy_trusted_click_request__';
  const TRUSTED_CLICK_RESULT = '__beespy_trusted_click_result__';
  const CACHE_REF = 'beespy-cache:';

  const encoder = new TextEncoder();
  const warmedPhotoKeys = new Set();
  let visualTrainingQueue = Promise.resolve();

  function post(type, payload = {}) {
    window.postMessage({ type, ...payload }, '*');
  }

  function safePart(value, fallback = 'unknown') {
    const text = String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*#%\x00-\x1F]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '');
    return (text || fallback).slice(0, 80);
  }

  function profileFor(item = {}) {
    return item.profile && typeof item.profile === 'object' ? item.profile : item;
  }

  function rawPhotosFor(item = {}) {
    const profile = profileFor(item);
    return [
      ...(Array.isArray(profile.photos) ? profile.photos : []),
      ...(Array.isArray(item.photos) ? item.photos : []),
      profile.firstPhoto,
      item.firstPhoto,
    ].filter(Boolean);
  }

  function exportPhotoUrl(value) {
    const url = String(value || '').trim();
    if (!url) return '';
    const absolute = url.startsWith('//') ? `https:${url}` : url;
    return absolute.replace(/__size__/g, '1600x2000');
  }

  function photoIdentity(value) {
    const url = exportPhotoUrl(value);
    if (!url) return '';
    try {
      const parsed = new URL(url);
      const euri = parsed.searchParams.get('euri');
      if (euri) return `euri:${euri}`;
      ['size', 'width', 'height', 'w'].forEach(key =>
        parsed.searchParams.delete(key));
      parsed.pathname = parsed.pathname.replace(/\d{2,4}x\d{2,4}/g, '{size}');
      return parsed.toString();
    } catch (_) {
      return url
        .replace(/([?&](?:size|width|height|w)=)[^&]*/gi, '$1{size}')
        .replace(/\d{2,4}x\d{2,4}/g, '{size}');
    }
  }

  function photoResolutionScore(value) {
    const matches = [...String(value || '').matchAll(/(\d{2,4})x(\d{2,4})/g)];
    return matches.reduce(
      (best, match) => Math.max(best, Number(match[1]) * Number(match[2])),
      0,
    );
  }

  function photoInfoFor(item = {}) {
    const raw = rawPhotosFor(item);
    const byIdentity = new Map();
    raw.forEach(value => {
      const url = exportPhotoUrl(value);
      const identity = photoIdentity(url);
      if (!url || !identity) return;
      const current = byIdentity.get(identity);
      if (!current || photoResolutionScore(url) > photoResolutionScore(current))
        byIdentity.set(identity, url);
    });
    return {
      urls: Array.from(byIdentity.values()),
      sourceCount: raw.length,
      duplicateReferences: Math.max(0, raw.length - byIdentity.size),
    };
  }

  function photosFor(item = {}) {
    return photoInfoFor(item).urls;
  }

  function normalizeExportHistory(history) {
    return history.map(item => {
      const copy = JSON.parse(JSON.stringify(item || {}));
      const profile = profileFor(copy);
      const info = photoInfoFor(copy);
      copy.photos = [...info.urls];
      copy.firstPhoto = info.urls[0] || '';
      copy.photoCount = info.urls.length;
      copy.profile = {
        ...profile,
        photos: [...info.urls],
        firstPhoto: info.urls[0] || '',
        photoCount: info.urls.length,
      };
      copy.photoExport = {
        sourceUrlCount: info.sourceCount,
        uniquePhotoCount: info.urls.length,
        duplicatePhotoReferencesRemoved: info.duplicateReferences,
        savedFiles: [],
        failedCount: 0,
        duplicateFilesSkipped: 0,
      };
      return copy;
    });
  }

  function isoDate(value) {
    const date = new Date(Number(value || 0));
    return Number.isFinite(date.getTime()) ? date.toISOString() : '';
  }

  function csvCell(value) {
    const text = Array.isArray(value)
      ? value.join(', ')
      : value === null || value === undefined
        ? ''
        : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function historyCsv(history) {
    const columns = [
      ['id', item => item.id],
      ['profile_id', item => item.userId || profileFor(item).userId],
      ['name', item => profileFor(item).name || item.name],
      ['age', item => profileFor(item).age || item.age],
      ['vote', item => item.voteLabel || item.vote],
      ['vote_code', item => item.vote],
      ['swiped_at', item => isoDate(item.at)],
      ['fit_score', item => item.fitScore],
      ['favorite', item => item.favorite === true],
      ['tags', item => item.tags || []],
      ['notes', item => item.notes],
      ['they_voted', item => Boolean(profileFor(item).hasUserVoted || item.hasUserVoted)],
      ['verified', item => Boolean(profileFor(item).verified || item.verified)],
      ['location', item => profileFor(item).location || item.location],
      ['distance', item => profileFor(item).distance || item.distance],
      ['looking_for', item => profileFor(item).lookingFor],
      ['occupation', item => profileFor(item).occupation || item.occupation],
      ['education', item => profileFor(item).education],
      ['interests', item => profileFor(item).interests],
      ['about', item => profileFor(item).about],
      ['photo_count', item => photosFor(item).length],
      ['saved_photo_count', item => item.photoExport?.savedFiles?.length || 0],
      ['duplicate_photo_files_skipped', item =>
        item.photoExport?.duplicateFilesSkipped || 0],
      ['photo_files', item => item.photoExport?.savedFiles || []],
      ['prompt_answers', item =>
        (profileFor(item).prompts || [])
          .filter(prompt => prompt?.a)
          .map(prompt => `${prompt.q || prompt.id}: ${prompt.a}`)],
    ];
    return [
      columns.map(([name]) => csvCell(name)).join(','),
      ...history.map(item =>
        columns.map(([, getter]) => csvCell(getter(item))).join(',')),
    ].join('\r\n');
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    (document.body || document.documentElement).appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function fromBase64(value) {
    const binary = atob(String(value || ''));
    const data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
    return data;
  }

  function toBase64Bytes(data) {
    const chunks = [];
    const size = 0x8000;
    for (let i = 0; i < data.length; i += size)
      chunks.push(String.fromCharCode(...data.subarray(i, i + size)));
    return btoa(chunks.join(''));
  }

  function workerRequest(message) {
    return new Promise((resolve, reject) => {
      if (!chrome?.runtime?.sendMessage) {
        reject(new Error('Extension background worker is unavailable'));
        return;
      }
      chrome.runtime.sendMessage(message, response => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message || 'Background message failed'));
          return;
        }
        if (!response?.ok) {
          reject(new Error(response?.message || 'Background request failed'));
          return;
        }
        resolve(response);
      });
    });
  }

  function backgroundPhoto(url) {
    const value = String(url || '');
    const isCachedReference = value.startsWith(CACHE_REF);
    const message = isCachedReference
      ? { type: CACHE_GET, key: value.slice(CACHE_REF.length) }
      : { type: FETCH_PHOTO, key: photoIdentity(value), url: value };
    return workerRequest(message).then(response => {
      const data = fromBase64(response.dataBase64);
      if (response.byteLength && data.length !== response.byteLength)
        throw new Error('Background photo response was incomplete');
      return {
        data,
        contentType: response.contentType || '',
        transport: response.cached ? 'binary-cache' : 'background-fetch',
        cached: response.cached === true,
      };
    });
  }

  async function directPhoto(url) {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = String(
      response.headers.get('content-type') || '',
    ).toLowerCase();
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length) throw new Error('Empty image');
    return { data, contentType, transport: 'direct-fallback' };
  }

  async function loadPhoto(url, diagnostics) {
    if (String(url || '').startsWith('data:image/')) {
      diagnostics.localDataAttempts++;
      try {
        const result = await directPhoto(url);
        result.transport = 'restored-local-data';
        diagnostics.localDataSucceeded++;
        return result;
      } catch (err) {
        diagnostics.localDataFailed++;
        throw err;
      }
    }
    let backgroundError = '';
    diagnostics.backgroundAttempts++;
    try {
      const result = await backgroundPhoto(url);
      diagnostics.backgroundSucceeded++;
      if (result.cached) diagnostics.cacheHits++;
      else diagnostics.backgroundNetworkFetched++;
      return result;
    } catch (err) {
      diagnostics.backgroundFailed++;
      backgroundError = String(err?.message || err || 'Unknown error');
      let host = '';
      try { host = new URL(url).host; } catch (_) {}
      console.warn('[BeeSpy export] background photo fetch failed', {
        host,
        reason: backgroundError,
      });
    }

    if (String(url || '').startsWith(CACHE_REF))
      throw new Error(`Cached picture unavailable: ${backgroundError}`);

    diagnostics.directFallbackAttempts++;
    try {
      const result = await directPhoto(url);
      diagnostics.directFallbackSucceeded++;
      return result;
    } catch (err) {
      diagnostics.directFallbackFailed++;
      const fallbackError = String(err?.message || err || 'Unknown error');
      throw new Error(
        `Background: ${backgroundError}; direct fallback: ${fallbackError}`,
      );
    }
  }

  function blankPhotoDiagnostics() {
    return {
      backgroundAttempts: 0,
      backgroundSucceeded: 0,
      backgroundFailed: 0,
      cacheHits: 0,
      backgroundNetworkFetched: 0,
      directFallbackAttempts: 0,
      directFallbackSucceeded: 0,
      directFallbackFailed: 0,
      localDataAttempts: 0,
      localDataSucceeded: 0,
      localDataFailed: 0,
    };
  }

  function allowedVisualPhoto(value) {
    const text = String(value || '').trim();
    if (!text || text.length > 28 * 1024 * 1024) return false;
    if (text.startsWith(CACHE_REF) || text.startsWith('data:image/')) return true;
    try {
      const url = new URL(text.startsWith('//') ? `https:${text}` : text);
      const host = url.hostname.toLowerCase();
      return (
        url.protocol === 'https:' &&
        (host === 'bumbcdn.com' ||
          host.endsWith('.bumbcdn.com') ||
          host === 'bumble.com' ||
          host.endsWith('.bumble.com'))
      );
    } catch (_) {
      return false;
    }
  }

  async function decodedPictureDescriptor(loaded) {
    if (!globalThis.BeeSpyVisual?.descriptorFromRgba)
      throw new Error('Visual descriptor module is unavailable');
    if (!globalThis.BeeSpyFaceDetector?.detect)
      throw new Error('Local face detector is unavailable');
    const blob = new Blob([loaded.data], {
      type: loaded.contentType || 'image/jpeg',
    });
    let source;
    let objectUrl = '';
    try {
      if (typeof createImageBitmap === 'function') {
        source = await createImageBitmap(blob);
      } else {
        objectUrl = URL.createObjectURL(blob);
        source = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('Picture could not be decoded'));
          image.src = objectUrl;
        });
      }
      const sourceWidth = Number(source.width || source.naturalWidth || 0);
      const sourceHeight = Number(source.height || source.naturalHeight || 0);
      if (!sourceWidth || !sourceHeight) throw new Error('Picture has no dimensions');
      const face = await globalThis.BeeSpyFaceDetector.detect(source);
      if (!face) throw new Error('No clear face detected');
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext('2d', {
        alpha: false,
        willReadFrequently: true,
      });
      if (!context) throw new Error('Picture canvas is unavailable');
      context.drawImage(
        source,
        face.sourceX,
        face.sourceY,
        face.sourceWidth,
        face.sourceHeight,
        0,
        0,
        64,
        64,
      );
      const pixels = context.getImageData(0, 0, 64, 64);
      return {
        vector: globalThis.BeeSpyVisual.descriptorFromRgba(
          pixels.data,
          pixels.width,
          pixels.height,
        ),
        confidence: Number(face.confidence) || 0,
      };
    } finally {
      if (typeof source?.close === 'function') source.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  async function visualDescriptorForJob(job) {
    const photos = (Array.isArray(job?.photos) ? job.photos : [])
      .filter(allowedVisualPhoto)
      .slice(0, 2);
    if (!photos.length) throw new Error('No permitted pictures');
    const descriptors = [];
    const errors = [];
    for (const photo of photos) {
      try {
        const loaded = await loadPhoto(photo, blankPhotoDiagnostics());
        descriptors.push(await decodedPictureDescriptor(loaded));
      } catch (error) {
        errors.push(String(error?.message || error || 'Picture analysis failed'));
      }
    }
    const vector = globalThis.BeeSpyVisual?.averageDescriptors(
      descriptors.map((descriptor) => descriptor.vector),
    );
    if (!vector) throw new Error(errors[0] || 'Pictures could not be analyzed');
    return {
      jobKey: String(job.jobKey || '').slice(0, 240),
      historyId: String(job.historyId || '').slice(0, 240),
      userId: String(job.userId || '').slice(0, 240),
      visualFeatures: {
        version: globalThis.BeeSpyVisual.VERSION,
        vector,
        photoCount: descriptors.length,
        faceOnly: true,
        detectorVersion: globalThis.BeeSpyFaceDetector.VERSION,
        averageFaceConfidence:
          descriptors.reduce((sum, descriptor) => sum + descriptor.confidence, 0) /
          descriptors.length,
      },
    };
  }

  async function trainVisualJobs(message) {
    const requestId = String(message?.requestId || '').slice(0, 120);
    const jobs = (Array.isArray(message?.jobs) ? message.jobs : []).slice(0, 500);
    const batch = [];
    let failed = 0;
    const errors = [];
    for (let index = 0; index < jobs.length; index++) {
      try {
        batch.push(await visualDescriptorForJob(jobs[index]));
      } catch (error) {
        failed++;
        const message = String(error?.message || error || 'Face analysis failed')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 240);
        if (message && !errors.includes(message) && errors.length < 5)
          errors.push(message);
      }
      if (index === jobs.length - 1 || index % 5 === 4) {
        post(VISUAL_PROGRESS, {
          requestId,
          done: index + 1,
          total: jobs.length,
          failed,
          errors,
        });
      }
      if (batch.length >= 25) {
        post(VISUAL_RESULTS, {
          requestId,
          results: batch.splice(0),
          total: jobs.length,
          failed,
          errors,
          partial: true,
        });
      }
    }
    post(VISUAL_RESULTS, {
      requestId,
      results: batch,
      total: jobs.length,
      failed,
      errors,
      partial: false,
    });
  }

  function dataUrlParts(value) {
    const match = String(value || '').match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is);
    if (!match) return null;
    return { contentType: match[1].toLowerCase(), data: fromBase64(match[2]) };
  }

  function localCacheKey(data) {
    return `local:${data.length}:${crc32(data).toString(16).padStart(8, '0')}`;
  }

  async function migrateBase64History(inputHistory) {
    const history = JSON.parse(JSON.stringify(Array.isArray(inputHistory) ? inputHistory : []));
    const migratedDataUrls = new Map();
    let changed = false;
    for (const item of history) {
      const profile = profileFor(item);
      const sourcePhotos = rawPhotosFor(item);
      const migratedPhotos = [];
      for (const value of sourcePhotos) {
        const parsed = dataUrlParts(value);
        if (!parsed) {
          migratedPhotos.push(value);
          continue;
        }
        if (migratedDataUrls.has(value)) {
          migratedPhotos.push(migratedDataUrls.get(value));
          changed = true;
          continue;
        }
        const key = localCacheKey(parsed.data);
        try {
          await workerRequest({
            type: CACHE_PUT,
            key,
            contentType: parsed.contentType,
            dataBase64: toBase64Bytes(parsed.data),
          });
          const reference = `${CACHE_REF}${key}`;
          migratedDataUrls.set(value, reference);
          migratedPhotos.push(reference);
          changed = true;
        } catch (err) {
          console.warn('[BeeSpy cache] base64 migration failed', err);
          migratedPhotos.push(value);
        }
      }
      const photos = Array.from(new Set(migratedPhotos.filter(Boolean)));
      item.photos = [...photos];
      item.firstPhoto = photos[0] || '';
      item.photoCount = photos.length;
      item.profile = {
        ...profile,
        photos: [...photos],
        firstPhoto: photos[0] || '',
        photoCount: photos.length,
      };
    }
    return { history, changed };
  }

  async function warmHistoryPhotos(history) {
    const jobs = [];
    for (const item of Array.isArray(history) ? history : []) {
      for (const url of photosFor(item)) {
        if (
          !url ||
          String(url).startsWith(CACHE_REF) ||
          String(url).startsWith('data:image/')
        )
          continue;
        const key = photoIdentity(url);
        if (!key || warmedPhotoKeys.has(key)) continue;
        warmedPhotoKeys.add(key);
        jobs.push({ key, url });
      }
    }
    for (let i = 0; i < jobs.length; i += 20) {
      try {
        await workerRequest({ type: CACHE_WARM, jobs: jobs.slice(i, i + 20) });
      } catch (err) {
        console.warn('[BeeSpy cache] background warm failed', err);
      }
    }
    await refreshCacheStats();
  }

  async function refreshCacheStats() {
    try {
      const stats = await workerRequest({ type: CACHE_STATS });
      post(CACHE_STATUS, { count: stats.count || 0, bytes: stats.bytes || 0 });
    } catch (_) {}
  }

  function bytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return encoder.encode(String(value));
  }

  function concat(parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    parts.forEach(part => {
      result.set(part, offset);
      offset += part.length;
    });
    return result;
  }

  function header(size) {
    const buffer = new ArrayBuffer(size);
    return { bytes: new Uint8Array(buffer), view: new DataView(buffer) };
  }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++)
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    return {
      time:
        (date.getHours() << 11) |
        (date.getMinutes() << 5) |
        Math.floor(date.getSeconds() / 2),
      date:
        ((year - 1980) << 9) |
        ((date.getMonth() + 1) << 5) |
        date.getDate(),
    };
  }

  function makeZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const stamp = dosDateTime();

    files.forEach(file => {
      const name = encoder.encode(file.name.replace(/\\/g, '/'));
      const data = bytes(file.data);
      const crc = crc32(data);
      const local = header(30);
      local.view.setUint32(0, 0x04034b50, true);
      local.view.setUint16(4, 20, true);
      local.view.setUint16(6, 0x0800, true);
      local.view.setUint16(8, 0, true);
      local.view.setUint16(10, stamp.time, true);
      local.view.setUint16(12, stamp.date, true);
      local.view.setUint32(14, crc, true);
      local.view.setUint32(18, data.length, true);
      local.view.setUint32(22, data.length, true);
      local.view.setUint16(26, name.length, true);
      localParts.push(local.bytes, name, data);

      const central = header(46);
      central.view.setUint32(0, 0x02014b50, true);
      central.view.setUint16(4, 20, true);
      central.view.setUint16(6, 20, true);
      central.view.setUint16(8, 0x0800, true);
      central.view.setUint16(10, 0, true);
      central.view.setUint16(12, stamp.time, true);
      central.view.setUint16(14, stamp.date, true);
      central.view.setUint32(16, crc, true);
      central.view.setUint32(20, data.length, true);
      central.view.setUint32(24, data.length, true);
      central.view.setUint16(28, name.length, true);
      central.view.setUint32(42, offset, true);
      centralParts.push(central.bytes, name);
      offset += local.bytes.length + name.length + data.length;
    });

    const central = concat(centralParts);
    const end = header(22);
    end.view.setUint32(0, 0x06054b50, true);
    end.view.setUint16(8, files.length, true);
    end.view.setUint16(10, files.length, true);
    end.view.setUint32(12, central.length, true);
    end.view.setUint32(16, offset, true);
    return new Blob([...localParts, central, end.bytes], {
      type: 'application/zip',
    });
  }

  function imageExtension(value, url) {
    const contentType = String(value || '')
      .split(';')[0]
      .toLowerCase();
    const byType = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/avif': 'avif',
    }[contentType];
    if (byType) return byType;
    const match = String(url).match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
    return match ? match[1].toLowerCase() : 'jpg';
  }

  function htmlEscape(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function historyHtml(history, summary) {
    const cards = history.map(item => {
      const profile = profileFor(item);
      const paths = item.photoExport?.savedFiles || [];
      const vote = String(item.voteLabel || item.vote || 'Pending');
      const voteKey = vote.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const title = `${profile.name || item.name || 'Unknown'}${profile.age || item.age ? `, ${profile.age || item.age}` : ''}`;
      const search = [
        title,
        vote,
        profile.location,
        profile.distance,
        profile.lookingFor,
        profile.occupation,
        profile.education,
        profile.interests,
        profile.about,
        ...(item.tags || []),
        item.notes,
        ...(profile.prompts || []).flatMap(prompt => [prompt.q, prompt.a]),
      ].filter(Boolean).join(' ').toLowerCase();
      const badges = [
        `<span class="badge vote vote-${htmlEscape(voteKey)}">${htmlEscape(vote)}</span>`,
        Number.isFinite(Number(item.fitScore))
          ? `<span class="badge">Fit ${htmlEscape(item.fitScore)}%</span>`
          : '',
        profile.hasUserVoted || item.hasUserVoted
          ? '<span class="badge badge-good">They voted</span>'
          : '',
        profile.verified || item.verified
          ? '<span class="badge badge-good">Verified</span>'
          : '',
        item.favorite === true
          ? '<span class="badge badge-favorite">★ Favorite</span>'
          : '',
      ].filter(Boolean).join('');
      const photos = paths.length
        ? `<div class="gallery">${paths.map((path, index) =>
          `<a class="offline-photo" href="${htmlEscape(path)}"><img src="${htmlEscape(path)}" alt="${htmlEscape(title)} photo ${index + 1}" loading="lazy"></a>`).join('')}</div>`
        : '<div class="no-photos">No pictures were available for this profile</div>';
      const detailPairs = [
        ['Location', profile.location],
        ['Distance', profile.distance],
        ['Looking for', profile.lookingFor],
        ['Occupation', profile.occupation],
        ['Education', profile.education],
        ['Height', profile.height],
        ['Gender', profile.gender],
        ['Drinking', profile.drinking],
        ['Smoking', profile.smoking],
        ['Kids', profile.kids],
        ['Exercise', profile.exercise],
        ['Star sign', profile.starSign],
        ['Politics', profile.politics],
        ['Religion', profile.religion],
      ].filter(([, value]) => value);
      const details = detailPairs.length
        ? `<dl>${detailPairs.map(([label, value]) =>
          `<div><dt>${htmlEscape(label)}</dt><dd>${htmlEscape(value)}</dd></div>`).join('')}</dl>`
        : '';
      const prompts = (profile.prompts || []).filter(prompt => prompt?.a);
      const promptHtml = prompts.length
        ? `<section><h3>Prompt answers</h3>${prompts.map(prompt =>
          `<div class="prompt"><strong>${htmlEscape(prompt.q || prompt.id || 'Prompt')}</strong><p>${htmlEscape(prompt.a)}</p></div>`).join('')}</section>`
        : '';
      return `<article class="profile-card" data-search="${htmlEscape(search)}" data-vote="${htmlEscape(voteKey)}" data-pictures="${paths.length ? 'yes' : 'no'}" data-verified="${profile.verified || item.verified ? 'yes' : 'no'}">
        <div class="card-heading"><div><h2>${htmlEscape(title)}</h2><div class="badges">${badges}</div></div><time>${htmlEscape(isoDate(item.at).replace('T', ' ').replace('.000Z', ' UTC'))}</time></div>
        ${photos}
        ${profile.about ? `<section><h3>About</h3><p class="prose">${htmlEscape(profile.about)}</p></section>` : ''}
        ${profile.interests ? `<section><h3>Interests</h3><p class="prose">${htmlEscape(profile.interests)}</p></section>` : ''}
        ${item.tags?.length ? `<section><h3>Tags</h3><p class="prose">${htmlEscape(item.tags.join(', '))}</p></section>` : ''}
        ${item.notes ? `<section><h3>Private notes</h3><p class="prose">${htmlEscape(item.notes)}</p></section>` : ''}
        ${details}${promptHtml}
      </article>`;
    }).join('');
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>BeeSpy history export</title>
  <style>
    :root{color-scheme:dark;--bg:#0d0d12;--panel:#17171f;--panel2:#20202a;--line:#30303d;--text:#f4f4f7;--muted:#a0a0b2;--accent:#ff7a20;--good:#4ade80}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}a{color:inherit}
    .page{width:min(1500px,100%);margin:auto;padding:28px}.hero{display:flex;align-items:end;justify-content:space-between;gap:20px;margin-bottom:20px}.hero h1{margin:0;font-size:clamp(28px,5vw,48px)}.hero p{margin:5px 0 0;color:var(--muted)}
    .stats{display:grid;grid-template-columns:repeat(4,minmax(120px,1fr));gap:10px;margin:0 0 16px}.stat{padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}.stat strong{display:block;font-size:22px}.stat span{color:var(--muted);font-size:12px}
    .toolbar{position:sticky;top:0;z-index:5;display:grid;grid-template-columns:minmax(200px,1fr) 170px 170px 170px;gap:9px;padding:12px;margin-bottom:18px;border:1px solid var(--line);border-radius:13px;background:rgba(23,23,31,.96);backdrop-filter:blur(12px)}input,select{width:100%;min-height:42px;border:1px solid var(--line);border-radius:8px;background:var(--panel2);color:var(--text);font:inherit;padding:0 12px}input:focus,select:focus{outline:2px solid rgba(255,122,32,.45);border-color:var(--accent)}
    #results{align-self:center;color:var(--muted);font-size:13px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:16px}.profile-card{min-width:0;padding:18px;border:1px solid var(--line);border-radius:15px;background:var(--panel);box-shadow:0 10px 30px rgba(0,0,0,.18)}.profile-card[hidden]{display:none}
    .card-heading{display:flex;align-items:start;justify-content:space-between;gap:14px;margin-bottom:13px}.card-heading h2{margin:0 0 8px;font-size:23px}.card-heading time{color:var(--muted);font-size:11px;white-space:nowrap}.badges{display:flex;flex-wrap:wrap;gap:6px}.badge{padding:3px 8px;border:1px solid var(--line);border-radius:999px;background:var(--panel2);color:var(--muted);font-size:11px;font-weight:700}.vote-liked,.vote-super{border-color:rgba(74,222,128,.35);color:var(--good)}.vote-passed,.vote-reported{color:#fca5a5}.badge-good{color:var(--good)}.badge-favorite{color:#f5b81b}
    .gallery{display:grid;grid-auto-columns:minmax(170px,43%);grid-auto-flow:column;gap:8px;overflow-x:auto;scroll-snap-type:x mandatory;padding:1px 1px 9px}.gallery a{display:block;aspect-ratio:3/4;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:#0a0a0d;scroll-snap-align:start}.gallery img{display:block;width:100%;height:100%;object-fit:contain}.no-photos{display:grid;min-height:110px;place-items:center;border:1px dashed var(--line);border-radius:10px;color:var(--muted)}
    .viewer{position:fixed;inset:0;z-index:999;display:grid;place-items:center;padding:28px;background:rgba(0,0,0,.9);backdrop-filter:blur(14px)}.viewer[hidden]{display:none}.viewer img{max-width:min(96vw,1400px);max-height:92vh;object-fit:contain;border-radius:10px;box-shadow:0 25px 80px #000}.viewer button{position:absolute;top:18px;right:22px;width:44px;height:44px;border:1px solid #555;border-radius:50%;background:#17171f;color:white;font-size:30px;line-height:1;cursor:pointer}
    section{margin-top:16px}h3{margin:0 0 5px;color:var(--muted);font-size:11px;letter-spacing:.08em;text-transform:uppercase}.prose,.prompt p{margin:0;white-space:pre-wrap;word-break:break-word}.prompt{margin-top:9px;padding:10px;border-radius:8px;background:var(--panel2)}.prompt strong{font-size:12px}.prompt p{margin-top:3px;color:#dddde5}
    dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:16px 0 0}dl div{padding:9px;border-radius:8px;background:var(--panel2)}dt{color:var(--muted);font-size:10px;font-weight:700;text-transform:uppercase}dd{margin:2px 0 0;word-break:break-word}
    @media(max-width:760px){.page{padding:15px}.hero{align-items:start;flex-direction:column}.stats{grid-template-columns:repeat(2,1fr)}.toolbar{grid-template-columns:1fr 1fr}.toolbar input{grid-column:1/-1}.card-heading{flex-direction:column}.gallery{grid-auto-columns:75%}}
    @media print{body{background:white;color:#111}.toolbar{display:none}.page{width:100%;padding:0}.grid{display:block}.profile-card{break-inside:avoid;border-color:#ccc;background:white;box-shadow:none;margin-bottom:14px}.gallery{grid-auto-columns:150px;overflow:hidden}.stat{background:white;border-color:#ccc}.badge,dl div,.prompt{background:#f3f3f3;color:#222}}
  </style>
</head>
<body><main class="page">
  <header class="hero"><div><h1>BeeSpy history</h1><p>Offline export generated ${htmlEscape(summary.exportedAt.replace('T', ' ').replace('Z', ' UTC'))}</p></div><div id="results">${history.length} profiles</div></header>
  <section class="stats" aria-label="Export summary">
    <div class="stat"><strong>${history.length}</strong><span>Profiles exported</span></div>
    <div class="stat"><strong>${summary.profilesWithSavedPictures}</strong><span>Profiles with pictures</span></div>
    <div class="stat"><strong>${summary.picturesSaved}</strong><span>Pictures saved</span></div>
    <div class="stat"><strong>${summary.picturesUnavailable}</strong><span>Pictures unavailable</span></div>
  </section>
  <div class="toolbar">
    <input id="search" type="search" placeholder="Search names, locations, interests, bios…" aria-label="Search profiles">
    <select id="vote" aria-label="Filter by vote"><option value="">All votes</option><option value="liked">Liked</option><option value="passed">Passed</option><option value="super">Super</option><option value="reported">Reported</option></select>
    <select id="pictures" aria-label="Filter by pictures"><option value="">All profiles</option><option value="yes">With saved pictures</option><option value="no">Without saved pictures</option></select>
    <select id="verified" aria-label="Filter by verification"><option value="">Any verification</option><option value="yes">Verified</option><option value="no">Unverified</option></select>
  </div>
  <div class="grid" id="profiles">${cards}</div>
  <div class="viewer" id="viewer" hidden role="dialog" aria-modal="true" aria-label="Enlarged profile picture"><button type="button" aria-label="Close">×</button><img alt=""></div>
</main>
<script>(()=>{const cards=[...document.querySelectorAll('.profile-card')],search=document.querySelector('#search'),vote=document.querySelector('#vote'),pictures=document.querySelector('#pictures'),verified=document.querySelector('#verified'),results=document.querySelector('#results'),viewer=document.querySelector('#viewer'),viewerImage=viewer.querySelector('img');function apply(){const q=search.value.trim().toLowerCase();let shown=0;cards.forEach(card=>{const visible=(!q||card.dataset.search.includes(q))&&(!vote.value||card.dataset.vote===vote.value)&&(!pictures.value||card.dataset.pictures===pictures.value)&&(!verified.value||card.dataset.verified===verified.value);card.hidden=!visible;if(visible)shown++});results.textContent=shown+' of '+cards.length+' profiles'}function closeViewer(){viewer.hidden=true;viewerImage.removeAttribute('src')}[search,vote,pictures,verified].forEach(control=>control.addEventListener('input',apply));document.querySelectorAll('.offline-photo').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();viewerImage.src=link.href;viewerImage.alt=link.querySelector('img')?.alt||'Profile picture';viewer.hidden=false;viewer.querySelector('button').focus()}));viewer.addEventListener('click',event=>{if(event.target===viewer||event.target.closest('button'))closeViewer()});document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!viewer.hidden)closeViewer()})})();</script>
</body></html>`;
  }

  function exportPayload(history, summary, format) {
    return {
      schemaVersion: 2,
      exportedAt: summary.exportedAt,
      format,
      count: history.length,
      summary,
      history,
    };
  }

  function exportSummaryText(history, summary) {
    const failedProfiles = history.filter(item => item.photoExport?.failedCount);
    const failureLines = failedProfiles.map(item => {
      const name = profileFor(item).name || item.name || 'Unknown';
      const failures = item.photoExport.failures || [];
      const reasons = new Map();
      failures.forEach(failure =>
        reasons.set(failure.reason, (reasons.get(failure.reason) || 0) + 1));
      const reasonText = Array.from(reasons.entries())
        .map(([reason, count]) => `${reason} x${count}`)
        .join(', ');
      return `- ${name}: ${item.photoExport.savedFiles.length}/${item.photoExport.uniquePhotoCount} saved; ${reasonText}`;
    });
    return [
      'BeeSpy history export',
      `Generated: ${summary.exportedAt}`,
      `Format: ${summary.format}`,
      '',
      `Profiles exported: ${summary.profileCount}`,
      `Profiles with saved pictures: ${summary.profilesWithSavedPictures}`,
      `Profiles without saved pictures: ${summary.profilesWithoutSavedPictures}`,
      `Unique pictures found: ${summary.uniquePicturesFound}`,
      `Pictures saved: ${summary.picturesSaved}`,
      `Pictures unavailable: ${summary.picturesUnavailable}`,
      `Duplicate photo references removed before download: ${summary.duplicatePhotoReferencesRemoved}`,
      `Exact duplicate files skipped after download: ${summary.duplicateFilesSkipped}`,
      `Photo retrieval: ${summary.photoRetrieval}`,
      `Binary cache hits: ${summary.binaryCacheHits}`,
      `New background downloads: ${summary.backgroundNetworkFetched}`,
      `Background fetches: ${summary.backgroundFetchSucceeded}/${summary.backgroundFetchAttempts} succeeded`,
      `Direct fallbacks: ${summary.directFallbackSucceeded}/${summary.directFallbackAttempts} succeeded`,
      `Restored local pictures: ${summary.localDataSucceeded}/${summary.localDataAttempts} read`,
      `Files in archive: ${summary.archiveFileCount}`,
      '',
      ...(failureLines.length
        ? ['Unavailable pictures by profile:', ...failureLines]
        : ['All discovered pictures were saved successfully.']),
    ].join('\r\n');
  }

  function readStoredZip(data) {
    const entries = new Map();
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 0;
    while (offset + 30 <= data.length) {
      const signature = view.getUint32(offset, true);
      if (signature !== 0x04034b50) break;
      const method = view.getUint16(offset + 8, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const nameLength = view.getUint16(offset + 26, true);
      const extraLength = view.getUint16(offset + 28, true);
      if (method !== 0)
        throw new Error('This ZIP uses compression that BeeSpy cannot restore');
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLength + extraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > data.length) throw new Error('ZIP file is incomplete');
      const name = new TextDecoder().decode(
        data.subarray(nameStart, nameStart + nameLength),
      );
      entries.set(name.replace(/\\/g, '/'), data.slice(dataStart, dataEnd));
      offset = dataEnd;
    }
    if (!entries.size) throw new Error('No readable files were found in the ZIP');
    return entries;
  }

  function pictureMime(path) {
    const extension = String(path || '').split('.').pop().toLowerCase();
    return {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      avif: 'image/avif',
    }[extension] || 'image/jpeg';
  }

  function importedHistory(value) {
    const history = Array.isArray(value) ? value : value?.history;
    if (!Array.isArray(history))
      throw new Error('The backup does not contain a BeeSpy history array');
    return history.filter(item => item && typeof item === 'object');
  }

  async function restoreLocalPictures(history, readPicture) {
    let pictureCount = 0;
    for (const item of history) {
      const paths = Array.isArray(item.photoExport?.savedFiles)
        ? item.photoExport.savedFiles
        : [];
      const localPhotos = [];
      for (const path of paths) {
        const bytes = await readPicture(String(path).replace(/\\/g, '/'));
        if (!bytes?.length) continue;
        pictureCount++;
        localPhotos.push(
          `data:${pictureMime(path)};base64,${toBase64Bytes(bytes)}`,
        );
      }
      if (!localPhotos.length) continue;
      const profile = profileFor(item);
      item.photos = [...localPhotos];
      item.firstPhoto = localPhotos[0];
      item.photoCount = localPhotos.length;
      item.profile = {
        ...profile,
        photos: [...localPhotos],
        firstPhoto: localPhotos[0],
        photoCount: localPhotos.length,
      };
    }
    return pictureCount;
  }

  async function parseImportFolder(files) {
    const items = Array.from(files || []);
    if (!items.length) throw new Error('No extracted backup folder selected');
    const totalSize = items.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (totalSize > 600 * 1024 * 1024)
      throw new Error('Backup folder is larger than the 600 MB import limit');
    const historyFile = items.find(file =>
      /(^|\/)history\.json$/i.test(file.webkitRelativePath || file.name),
    );
    if (!historyFile) throw new Error('The selected folder does not contain history.json');
    const historyRelative = String(
      historyFile.webkitRelativePath || historyFile.name,
    ).replace(/\\/g, '/');
    const rootPrefix = historyRelative.slice(0, -'history.json'.length);
    const byPath = new Map();
    items.forEach(file => {
      const relative = String(file.webkitRelativePath || file.name).replace(
        /\\/g,
        '/',
      );
      const path = relative.startsWith(rootPrefix)
        ? relative.slice(rootPrefix.length)
        : relative;
      byPath.set(path, file);
    });
    const historyData = new Uint8Array(await historyFile.arrayBuffer());
    const payload = JSON.parse(
      new TextDecoder().decode(historyData).replace(/^\uFEFF/, ''),
    );
    const history = importedHistory(payload);
    const pictureCount = await restoreLocalPictures(history, async path => {
      const file = byPath.get(path);
      return file ? new Uint8Array(await file.arrayBuffer()) : null;
    });
    const folderName = rootPrefix.split('/').filter(Boolean).pop() || 'Extracted folder';
    return {
      source: `${folderName} folder`,
      importType: 'folder',
      recordCount: history.length,
      pictureCount,
      history,
    };
  }

  async function parseImportFile(file) {
    if (!file) throw new Error('No backup file selected');
    if (file.size > 600 * 1024 * 1024)
      throw new Error('Backup is larger than the 600 MB import limit');
    const data = new Uint8Array(await file.arrayBuffer());
    const isZip =
      /\.zip$/i.test(file.name) ||
      (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04);
    let history;
    let pictureCount = 0;
    let importType = 'json';
    if (!isZip) {
      const text = new TextDecoder().decode(data).replace(/^\uFEFF/, '');
      history = importedHistory(JSON.parse(text));
      pictureCount = history.reduce(
        (sum, item) =>
          sum +
          photosFor(item).filter(url => String(url).startsWith('data:image/'))
            .length,
        0,
      );
    } else {
      importType = 'zip';
      const entries = readStoredZip(data);
      const historyPath = Array.from(entries.keys()).find(
        path => path === 'history.json' || path.endsWith('/history.json'),
      );
      if (!historyPath) throw new Error('The ZIP does not contain history.json');
      const payload = JSON.parse(
        new TextDecoder().decode(entries.get(historyPath)).replace(/^\uFEFF/, ''),
      );
      history = importedHistory(payload);
      pictureCount = await restoreLocalPictures(
        history,
        async path => entries.get(path) || null,
      );
    }
    return {
      source: file.name,
      importType,
      recordCount: history.length,
      pictureCount,
      history,
    };
  }

  async function exportHistory(inputHistory, format) {
    const history = normalizeExportHistory(inputHistory);
    const exportedAt = new Date().toISOString();
    const stamp = exportedAt.replace(/[:.]/g, '-');
    const base = `BeeSpy-history-${stamp}`;
    const picturesDownloadAttempted = format === 'zip' || format === 'photos';
    const metadataSummary = {
      profileCount: history.length,
      uniquePicturesFound: history.reduce((sum, item) => sum + photosFor(item).length, 0),
      duplicatePhotoReferencesRemoved: history.reduce(
        (sum, item) =>
          sum + (item.photoExport?.duplicatePhotoReferencesRemoved || 0),
        0,
      ),
      picturesSaved: picturesDownloadAttempted ? 0 : null,
      picturesUnavailable: picturesDownloadAttempted ? 0 : null,
      profilesWithSavedPictures: picturesDownloadAttempted ? 0 : null,
      profilesWithoutSavedPictures: picturesDownloadAttempted
        ? history.length
        : null,
      duplicateFilesSkipped: 0,
      archiveFileCount: picturesDownloadAttempted ? 0 : null,
      picturesDownloadAttempted,
      photoRetrieval: picturesDownloadAttempted
        ? 'extension background worker with direct fallback'
        : 'not requested',
      backgroundFetchAttempts: 0,
      backgroundFetchSucceeded: 0,
      backgroundFetchFailed: 0,
      binaryCacheHits: 0,
      backgroundNetworkFetched: 0,
      directFallbackAttempts: 0,
      directFallbackSucceeded: 0,
      directFallbackFailed: 0,
      localDataAttempts: 0,
      localDataSucceeded: 0,
      localDataFailed: 0,
      exportedAt,
      format,
    };
    if (format === 'json') {
      const payload = exportPayload(history, metadataSummary, format);
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${base}.json`);
      return { message: `Exported ${history.length} profiles to JSON` };
    }
    if (format === 'csv') {
      downloadBlob(new Blob(['\ufeff', historyCsv(history)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
      return { message: `Exported ${history.length} profiles to CSV` };
    }

    const files = [];
    const failed = [];
    const contentKeys = new Map();
    const fetchDiagnostics = {
      backgroundAttempts: 0,
      backgroundSucceeded: 0,
      backgroundFailed: 0,
      cacheHits: 0,
      backgroundNetworkFetched: 0,
      directFallbackAttempts: 0,
      directFallbackSucceeded: 0,
      directFallbackFailed: 0,
      localDataAttempts: 0,
      localDataSucceeded: 0,
      localDataFailed: 0,
    };
    const photoJobs = history.flatMap(item => {
      const profile = profileFor(item);
      const urls = photosFor(item);
      return urls.map((url, index) => ({ item, profile, url, index }));
    });

    for (let i = 0; i < photoJobs.length; i++) {
      const job = photoJobs[i];
      post(EXPORT_PROGRESS, {
        message: `Downloading picture ${i + 1} of ${photoJobs.length}…`,
      });
      try {
        const loaded = await loadPhoto(job.url, fetchDiagnostics);
        const contentType = String(loaded.contentType || '').toLowerCase();
        if (contentType && !contentType.startsWith('image/') && !contentType.startsWith('application/octet-stream'))
          throw new Error(`Unexpected ${contentType.split(';')[0]} response`);
        const data = loaded.data;
        if (!data.length) throw new Error('Empty image');
        const folder = safePart(`${job.profile.name || job.item.name || 'profile'}-${job.item.userId || job.profile.userId || job.item.id}`);
        const contentKey = `${data.length}:${crc32(data)}`;
        const itemContentKeys = contentKeys.get(job.item.id) || new Set();
        if (itemContentKeys.has(contentKey)) {
          metadataSummary.duplicateFilesSkipped++;
          job.item.photoExport.duplicateFilesSkipped++;
          continue;
        }
        itemContentKeys.add(contentKey);
        contentKeys.set(job.item.id, itemContentKeys);
        const nextNumber = job.item.photoExport.savedFiles.length + 1;
        const path = `photos/${folder}/${String(nextNumber).padStart(2, '0')}.${imageExtension(contentType, job.url)}`;
        files.push({ name: path, data });
        job.item.photoExport.savedFiles.push(path);
      } catch (err) {
        const reason = String(err?.message || err || 'Download failed');
        const failure = {
          photoNumber: job.index + 1,
          reason,
          host: (() => {
            try { return new URL(job.url).host; } catch (_) { return ''; }
          })(),
        };
        job.item.photoExport.failedCount++;
        job.item.photoExport.failures = job.item.photoExport.failures || [];
        job.item.photoExport.failures.push(failure);
        failed.push(failure);
      }
    }

    metadataSummary.picturesSaved = history.reduce(
      (sum, item) => sum + item.photoExport.savedFiles.length, 0);
    metadataSummary.picturesUnavailable = failed.length;
    metadataSummary.profilesWithSavedPictures = history.filter(
      item => item.photoExport.savedFiles.length > 0).length;
    metadataSummary.profilesWithoutSavedPictures =
      history.length - metadataSummary.profilesWithSavedPictures;
    metadataSummary.backgroundFetchAttempts = fetchDiagnostics.backgroundAttempts;
    metadataSummary.backgroundFetchSucceeded = fetchDiagnostics.backgroundSucceeded;
    metadataSummary.backgroundFetchFailed = fetchDiagnostics.backgroundFailed;
    metadataSummary.binaryCacheHits = fetchDiagnostics.cacheHits;
    metadataSummary.backgroundNetworkFetched =
      fetchDiagnostics.backgroundNetworkFetched;
    metadataSummary.directFallbackAttempts = fetchDiagnostics.directFallbackAttempts;
    metadataSummary.directFallbackSucceeded = fetchDiagnostics.directFallbackSucceeded;
    metadataSummary.directFallbackFailed = fetchDiagnostics.directFallbackFailed;
    metadataSummary.localDataAttempts = fetchDiagnostics.localDataAttempts;
    metadataSummary.localDataSucceeded = fetchDiagnostics.localDataSucceeded;
    metadataSummary.localDataFailed = fetchDiagnostics.localDataFailed;

    if (format !== 'photos') {
      metadataSummary.archiveFileCount = files.length + 4;
      files.unshift(
        { name: 'history.json', data: JSON.stringify(exportPayload(history, metadataSummary, format), null, 2) },
        { name: 'history.csv', data: `\ufeff${historyCsv(history)}` },
        { name: 'index.html', data: historyHtml(history, metadataSummary) },
      );
    } else {
      metadataSummary.archiveFileCount = files.length + 1;
    }
    files.push({
      name: 'export-summary.txt',
      data: exportSummaryText(history, metadataSummary),
    });

    post(EXPORT_PROGRESS, { message: `Building ZIP with ${files.length} files…` });
    downloadBlob(makeZip(files), `${base}${format === 'photos' ? '-photos' : ''}.zip`);
    return {
      message: failed.length
        ? `Exported ${history.length} profiles with ${metadataSummary.picturesSaved} pictures; ${failed.length} unavailable`
        : `Exported ${history.length} profiles with ${metadataSummary.picturesSaved} pictures`,
    };
  }

  document.addEventListener('change', event => {
    const input = event.target;
    if (
      !(input instanceof HTMLInputElement) ||
      !['bi-history-import-file', 'bi-history-import-folder'].includes(input.id)
    )
      return;
    const files = input.files;
    if (!files?.length) return;
    const isFolder = input.id === 'bi-history-import-folder';
    const sourceName = isFolder
      ? files[0]?.webkitRelativePath?.split('/')[0] || 'folder'
      : files[0].name;
    post(EXPORT_PROGRESS, { message: `Reading ${sourceName}…` });
    (isFolder ? parseImportFolder(files) : parseImportFile(files[0]))
      .then(result => post(IMPORT_READY, result))
      .catch(err => {
        input.value = '';
        post(IMPORT_ERROR, {
          message: err?.message ? `Import failed: ${err.message}` : 'Import failed',
        });
      });
  });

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
        const stored = Array.isArray(data[KEY]) ? data[KEY] : [];
        migrateBase64History(stored)
          .then(result => {
            const finish = () => {
              post(LOADED, { history: result.history });
              if (result.changed) post(HISTORY_MIGRATED, { history: result.history });
              warmHistoryPhotos(result.history);
              refreshCacheStats();
            };
            if (!result.changed) {
              finish();
              return;
            }
            chrome.storage.local.set({ [KEY]: result.history }, finish);
          })
          .catch(error => post(ERROR, { message: error?.message || 'History migration failed' }));
      });
    } else if (msg.type === SAVE) {
      const history = Array.isArray(msg.history) ? msg.history : [];
      migrateBase64History(history)
        .then(result => {
          chrome.storage.local.set({ [KEY]: result.history }, () => {
            const err = chrome.runtime.lastError;
            if (err) {
              post(ERROR, { message: err.message || 'History save failed' });
              return;
            }
            if (result.changed) post(HISTORY_MIGRATED, { history: result.history });
            post(SAVED, { count: result.history.length });
            warmHistoryPhotos(result.history);
          });
        })
        .catch(error => post(ERROR, { message: error?.message || 'History migration failed' }));
    } else if (msg.type === CACHE_RESOLVE) {
      const key = String(msg.key || '');
      if (!key) return;
      workerRequest({ type: CACHE_GET, key })
        .then(response =>
          post(CACHE_RESOLVED, {
            key,
            dataUrl: `data:${response.contentType || 'image/jpeg'};base64,${response.dataBase64}`,
          }),
        )
        .catch(() => post(CACHE_RESOLVED, { key, dataUrl: '' }));
    } else if (msg.type === CACHE_STATS) {
      refreshCacheStats();
    } else if (msg.type === CACHE_CLEAR) {
      workerRequest({ type: CACHE_CLEAR })
        .then(() => {
          warmedPhotoKeys.clear();
          refreshCacheStats();
        })
        .catch(error => post(ERROR, { message: error?.message || 'Photo cache clear failed' }));
    } else if (msg.type === VISUAL_TRAIN) {
      visualTrainingQueue = visualTrainingQueue
        .then(() => trainVisualJobs(msg))
        .catch(error =>
          post(VISUAL_RESULTS, {
            requestId: String(msg.requestId || ''),
            results: [],
            total: Array.isArray(msg.jobs) ? msg.jobs.length : 0,
            failed: Array.isArray(msg.jobs) ? msg.jobs.length : 0,
            message: error?.message || 'Picture training failed',
          }),
        );
    } else if (msg.type === TRUSTED_CLICK_REQUEST) {
      const requestId = String(msg.requestId || '');
      const x = Number(msg.x);
      const y = Number(msg.y);
      if (
        !requestId ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 ||
        y < 0 ||
        x > window.innerWidth ||
        y > window.innerHeight
      ) {
        post(TRUSTED_CLICK_RESULT, {
          requestId,
          ok: false,
          message: 'Trusted click coordinates were invalid',
        });
        return;
      }
      chrome.runtime.sendMessage(
        {
          type: TRUSTED_CLICK_REQUEST,
          requestId,
          x,
          y,
        },
        response => {
          const error = chrome.runtime.lastError;
          post(TRUSTED_CLICK_RESULT, {
            requestId,
            ok: !error && response?.ok === true,
            message:
              error?.message ||
              response?.message ||
              (response?.ok ? '' : 'Trusted click failed'),
          });
        },
      );
    } else if (msg.type === EXPORT) {
      const history = Array.isArray(msg.history) ? msg.history : [];
      const format = ['zip', 'photos', 'json', 'csv'].includes(msg.format)
        ? msg.format
        : 'zip';
      exportHistory(history, format)
        .then(result => {
          if (!msg.silent) post(EXPORT_DONE, result);
        })
        .catch(err => {
          if (msg.silent) {
            console.warn('[BeeSpy import] safety backup failed', err);
          } else {
            post(EXPORT_ERROR, {
              message: err?.message ? `Export failed: ${err.message}` : 'Export failed',
            });
          }
        });
    }
  });
})();
