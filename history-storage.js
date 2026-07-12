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

  const encoder = new TextEncoder();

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

  function backgroundPhoto(url) {
    return new Promise((resolve, reject) => {
      if (!chrome?.runtime?.sendMessage) {
        reject(new Error('Extension background worker is unavailable'));
        return;
      }
      chrome.runtime.sendMessage({ type: FETCH_PHOTO, url }, response => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message || 'Background message failed'));
          return;
        }
        if (!response?.ok) {
          reject(new Error(response?.message || 'Background photo fetch failed'));
          return;
        }
        try {
          const data = fromBase64(response.dataBase64);
          if (response.byteLength && data.length !== response.byteLength)
            throw new Error('Background photo response was incomplete');
          resolve({
            data,
            contentType: response.contentType || '',
            transport: 'background',
          });
        } catch (err) {
          reject(err);
        }
      });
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
    let backgroundError = '';
    diagnostics.backgroundAttempts++;
    try {
      const result = await backgroundPhoto(url);
      diagnostics.backgroundSucceeded++;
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
      ].filter(Boolean).join('');
      const photos = paths.length
        ? `<div class="gallery">${paths.map((path, index) =>
          `<a href="${htmlEscape(path)}" target="_blank" rel="noopener"><img src="${htmlEscape(path)}" alt="${htmlEscape(title)} photo ${index + 1}" loading="lazy"></a>`).join('')}</div>`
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
    .card-heading{display:flex;align-items:start;justify-content:space-between;gap:14px;margin-bottom:13px}.card-heading h2{margin:0 0 8px;font-size:23px}.card-heading time{color:var(--muted);font-size:11px;white-space:nowrap}.badges{display:flex;flex-wrap:wrap;gap:6px}.badge{padding:3px 8px;border:1px solid var(--line);border-radius:999px;background:var(--panel2);color:var(--muted);font-size:11px;font-weight:700}.vote-liked,.vote-super{border-color:rgba(74,222,128,.35);color:var(--good)}.vote-passed,.vote-reported{color:#fca5a5}.badge-good{color:var(--good)}
    .gallery{display:grid;grid-auto-columns:minmax(170px,43%);grid-auto-flow:column;gap:8px;overflow-x:auto;scroll-snap-type:x mandatory;padding:1px 1px 9px}.gallery a{display:block;aspect-ratio:3/4;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:#0a0a0d;scroll-snap-align:start}.gallery img{display:block;width:100%;height:100%;object-fit:contain}.no-photos{display:grid;min-height:110px;place-items:center;border:1px dashed var(--line);border-radius:10px;color:var(--muted)}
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
</main>
<script>(()=>{const cards=[...document.querySelectorAll('.profile-card')],search=document.querySelector('#search'),vote=document.querySelector('#vote'),pictures=document.querySelector('#pictures'),verified=document.querySelector('#verified'),results=document.querySelector('#results');function apply(){const q=search.value.trim().toLowerCase();let shown=0;cards.forEach(card=>{const visible=(!q||card.dataset.search.includes(q))&&(!vote.value||card.dataset.vote===vote.value)&&(!pictures.value||card.dataset.pictures===pictures.value)&&(!verified.value||card.dataset.verified===verified.value);card.hidden=!visible;if(visible)shown++});results.textContent=shown+' of '+cards.length+' profiles'}[search,vote,pictures,verified].forEach(control=>control.addEventListener('input',apply))})();</script>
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
      `Background fetches: ${summary.backgroundFetchSucceeded}/${summary.backgroundFetchAttempts} succeeded`,
      `Direct fallbacks: ${summary.directFallbackSucceeded}/${summary.directFallbackAttempts} succeeded`,
      `Files in archive: ${summary.archiveFileCount}`,
      '',
      ...(failureLines.length
        ? ['Unavailable pictures by profile:', ...failureLines]
        : ['All discovered pictures were saved successfully.']),
    ].join('\r\n');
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
      directFallbackAttempts: 0,
      directFallbackSucceeded: 0,
      directFallbackFailed: 0,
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
      directFallbackAttempts: 0,
      directFallbackSucceeded: 0,
      directFallbackFailed: 0,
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
    metadataSummary.directFallbackAttempts = fetchDiagnostics.directFallbackAttempts;
    metadataSummary.directFallbackSucceeded = fetchDiagnostics.directFallbackSucceeded;
    metadataSummary.directFallbackFailed = fetchDiagnostics.directFallbackFailed;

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
    } else if (msg.type === EXPORT) {
      const history = Array.isArray(msg.history) ? msg.history : [];
      const format = ['zip', 'photos', 'json', 'csv'].includes(msg.format)
        ? msg.format
        : 'zip';
      exportHistory(history, format)
        .then(result => post(EXPORT_DONE, result))
        .catch(err => post(EXPORT_ERROR, {
          message: err?.message ? `Export failed: ${err.message}` : 'Export failed',
        }));
    }
  });
})();
