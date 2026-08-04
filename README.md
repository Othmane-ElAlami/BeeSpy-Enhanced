<div align="center">

<img src="icons/icon128.png" width="72" alt="BeeSpy Enhanced icon" />

# BeeSpy Enhanced

**See more of the Bumble Web queue, keep a richer history, and filter profiles with your own rules.**

BeeSpy Enhanced is a Chromium-based browser extension for Bumble Web. It works in Chrome, Edge, and most Chromium browsers that support unpacked Manifest V3 extensions.

<br/>

[![Chromium Extension](https://img.shields.io/badge/Chromium-Extension-yellow?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![Microsoft Edge](https://img.shields.io/badge/Edge-Compatible-0078D7?logo=microsoftedge&logoColor=white)](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-blue)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Install from Source](https://img.shields.io/badge/Install-Clone-ff6500?logo=github&logoColor=white)](https://github.com/Othmane-ElAlami/BeeSpy-Enhanced)

</div>

---

## Enhanced vs Original

This version keeps the original Bumble Web queue visibility idea and adds the features we built on top of it:

| Area | BeeSpy Enhanced adds |
|---|---|
| **Browser support** | README and install flow now target Chromium browsers, including Chrome, Edge, Brave, Opera, and Vivaldi. |
| **Source install** | Clone the repository, build the explicit production file set with the included PowerShell packer, and load that output unpacked. |
| **Tabbed UI** | Dedicated `Queue`, `AI`, `Rules`, `History`, and `Fields` tabs so each feature has its own space. |
| **Queue controls** | Search and filter chips keep the visible stack in Bumble's real queue order. |
| **Preference rules** | Fit scoring for voted, verified, age, distance, photo count, location, height, intent, drinking, smoking, kids, exercise, education, required keywords, and blocked words. |
| **Face-only AI auto-swipe** | Learns Like/Super vs Pass patterns from saved History and locally detected face crops, shows a calibrated prediction for the current profile, and activates Bumble's visible controls only for high-confidence decisions. |
| **Persistent history** | Swipe history is saved in extension storage and remains until you delete records or clear extension data. |
| **Rich history records** | History stores parsed profile details, raw payload data where available, photo URLs, vote labels, timestamps, and per-record delete controls. |
| **History tools** | Search, filter, sort, and select saved swipes by vote, verification, prior vote, fit, date, or name. |
| **Compact History UI** | Keep search and profile summaries visible while filters, backup tools, profile details, notes, and tags stay in expandable drawers until needed. |
| **Complete exports** | Export selected or filtered history as JSON, CSV, a photos-only ZIP, or a complete offline ZIP with metadata, an HTML index, and downloaded pictures. |
| **Binary photo cache** | Cache each unique History picture once as a binary IndexedDB record and reuse it for later exports without repeated network requests or base64 growth in History JSON. |
| **Backup restore** | Preview and merge or replace History from BeeSpy JSON, complete ZIP backups, or extracted export folders, including locally archived pictures. |
| **Personal organization** | Favorite profiles and add private notes or comma-separated custom tags that remain searchable and exportable. |
| **Photos** | Profile cards include a gallery. Thumbnails switch the in-card preview, and the larger preview opens the full-size image. |
| **Full-size display** | Profile images use contained sizing so clicked/expanded previews preserve the photo ratio instead of forcing aggressive crops. |
| **Interests and prompts** | Captures interests, hobbies, badges, and numeric Bumble prompt answers instead of treating prompt IDs as unknown fields. |
| **Location and distance** | Promotes Bumble's `location` field into the profile, parses distance from mixed location strings, and uses it for distance rules. |
| **More profile fields** | Adds gender, occupation, religion, education aliases, star-sign aliases, and other lifestyle fields when Bumble Web sends them. |
| **Field discovery** | Unknown payload fields are listed in `Fields` with sample values, while known prompt fields stay out of the unknown list. |
| **Compact long text** | Bio and prompt answers are shown as compact expandable blocks instead of oversized row entries. |
| **Privacy mode** | Blur names, profile details, photos, history, rule tags, and field samples for screen sharing. |
| **Panel modes** | Floating, docked, and compact modes are available from the header. |
| **Diagnostics** | Footer status shows capture, API, swipe, parse-error, history-storage, queue, and like-quota state. |
| **Keyboard shortcuts** | Quick controls for collapse, privacy, panel mode, history, rules, fields, search focus, and returning to Queue. |
| **Cleaner repo** | The unused preview asset and old credit text were removed. Update checks point to this repository. |

---

## What It Shows

Every profile loaded into your Bumble Web swipe queue is displayed in a live stack, not just the current card.

| Field | Description |
|---|---|
| **Name, age, verification** | Instantly visible on each card |
| **Voted status** | Whether this person has already voted on your profile |
| **Your vote** | Like / Pass / Super, shown as soon as you swipe |
| **Looking for** | Relationship intent or other Bumble-provided intent text |
| **Interests** | Interests, hobbies, passions, favorites, or badges when Bumble sends them |
| **Location / distance** | Bumble location text and parsed distance when present |
| **Gender, height, drinking, smoking, kids** | Lifestyle fields |
| **Exercise, star sign, politics, religion, education** | Additional profile details |
| **Occupation** | Work field when Bumble sends it |
| **About me** | Bio text, shown compactly with expand/collapse |
| **Prompt answers** | Bumble prompt questions and answers, including numeric prompt IDs |
| **Photo count + gallery** | Photo count plus preview thumbnails and larger contained image preview |
| **Like quota** | Remaining likes with a progress bar and low-quota warning |
| **Unknown fields** | Any unclassified Bumble payload fields in the `Fields` tab |

Profiles are removed from the stack the instant you swipe, keeping the queue in sync with Bumble Web.

---

## Rules and Fit Score

Open the `Rules` tab to decide what counts as a better fit. Rules contribute to the `Fit N%` tag shown on profile cards and to the `Fit` filter.

| Rule type | Examples |
|---|---|
| **Soft preferences** | Prefer profiles that already voted on you, are verified, match intent, mention keywords, or match lifestyle text |
| **Numeric rules** | Age range, max distance, minimum photos, min/max height |
| **Location rules** | Match city/region text such as `Casablanca, Rabat` |
| **Lifestyle rules** | Drinking, smoking, kids, exercise, and education text |
| **Dealbreakers** | Block smoking profiles or profiles containing blocked words |

Comma-separated text rules match any listed term.

---

## Local AI Auto-Swipe

Open the dedicated `AI` tab. The profile model becomes available after at least 20 unique manual or explicitly corrected swipes, including at least 5 likes and 5 passes. That trained profile model can run auto-swipe on its own. A face model that clears its separate validation gate becomes an additional decision signal; a weaker face model is ignored rather than becoming a permanent lockout.

- Training and predictions run entirely in the browser. BeeSpy does not upload History, pictures, or model data and does not call an AI service.
- The model uses up to the 2,000 most recent unique Like/Super and Pass labels plus ordinary profile and lifestyle signals. It intentionally excludes names, IDs, raw payloads, personal notes, and the dedicated gender, religion, and politics fields.
- A bundled MediaPipe BlazeFace detector finds faces on-device. BeeSpy chooses the largest face above its confidence and size gates, applies a small face margin, and analyzes only that crop. Photos without a reliable face are skipped; there is no whole-picture fallback.
- A second on-device classifier learns visual preferences from compact descriptors of up to two saved face crops per profile. Image bytes and URLs never enter the preference model: a temporary 64×64 face crop becomes 240 illumination-normalized structure, texture, edge, and broad-color measurements, then only that non-reversible vector is retained.
- Training is fast because BeeSpy learns a 20-component PCA projection from the training side of each validation fold, then fits a class-balanced logistic classifier with L2 `0.035`. The bundled detector is already trained to locate faces; BeeSpy trains only this small personal Like/Pass layer and reuses already-extracted descriptors.
- Uneven vote totals are expected. During face-model fitting, Likes and Passes receive equal total weight, and validation uses balanced accuracy (the average of Like recall and Pass recall). A history such as 69 Likes and 233 Passes does not need to be made even, although at least 5 clear-face examples are still required on each side.
- The AI tab reports mean balanced face accuracy across five fixed 3-fold held-out runs, including the observed range. At least 65% is required before face evidence can influence an automatic decision. Below that gate, face scores are ignored and auto-swipe uses only sufficiently confident learned profile signals. This validation number is not a match rate or a guarantee for the next profile.
- BeeSpy does not claim one overall accuracy number for the combined model. The confidence beside a current profile is the model's certainty between the learned Like and Pass patterns for that decision, not the probability of receiving a match.
- When the face model is validated, every automatic decision requires the current profile's detected face to independently support the same Like or Pass direction at the configured confidence threshold. When the face model is below its validation gate, it is excluded entirely and the profile model must independently cross the configured confidence threshold; conflicting or uncertain profile evidence still pauses for manual review.
- Automatic swipes are excluded from future training so the model cannot reinforce its own mistakes. The confirmed swipe log provides `Teach AI: should Pass/Like`; that explicit correction becomes a training label without rewriting the actual Bumble vote.
- The current profile gets a visible `AI Like`, `AI Pass`, or `AI Review` insight with its confidence or validation reason; full model controls stay in the AI tab.
- The AI tab keeps a persistent, capped log of the latest 100 Bumble-confirmed auto-swipes. Each entry shows `Right · Like` or `Left · Pass`, profile, time, confidence, threshold, and up to three plain-language reasons. Script attempts are not logged as successful swipes until Bumble's outgoing vote confirms them.
- Clearing the AI swipe log removes only the stored AI-decision explanations from History; the underlying swipe records remain intact.
- Auto-swipe is off after every page load and requires a confirmation each time it starts.
- Bumble rejects script-created clicks. BeeSpy therefore uses Chromium's local `debugger` permission only while delivering the confirmed click to the visible Like or Pass control, then immediately detaches. It does not inspect other tabs, page traffic, or DevTools data through that permission.
- Only calibrated predictions above the chosen confidence threshold are actioned. Conflicting evidence or an uncertain profile pauses the mode for manual review.
- The mode also stops when the browser tab is hidden, the AI tab is left, the panel is collapsed, the session limit is reached, the Like quota is exhausted, Bumble's native control cannot be found, or Bumble does not confirm the vote.
- A configurable delay and session limit keep the mode bounded. Use automation responsibly and follow Bumble's current terms and limits.

The face model learns broad local appearance patterns from compact descriptors. It does not recognize identity, compare biometric identities, infer protected traits, label religion or religious clothing, analyze the surrounding scene or body, or retain reconstructable image pixels. Face-only descriptor versioning automatically invalidates older whole-picture descriptors so they are rebuilt from the saved local photos after the extension reloads.

---

## History

History is designed as a long-term archive:

- Records are saved in `chrome.storage.local` with `unlimitedStorage`.
- Records remain until you delete them, clear extension storage, or uninstall the extension.
- Each swipe stores the profile snapshot, vote, timestamp, parsed fields, raw payload data where available, and photo URLs.
- Individual records can be deleted, or the full history can be cleared.
- History can be searched, filtered by vote and profile attributes, sorted, and selectively exported.
- Favorites, private notes, and custom tags are stored with each history record and included in backup formats.
- JSON, complete ZIP backups, and extracted export folders can be previewed, merged without duplicate record IDs, or restored as a replacement after an automatic safety backup. Standalone JSON restores metadata; ZIP or folder import also restores picture bytes.
- A complete ZIP contains schema-versioned `history.json`, analysis-ready `history.csv`, a searchable offline `index.html`, actual downloaded picture files, and a concise export summary.
- Bumble photo URL variants are deduplicated by photo identity before download, with the highest-resolution available rendition preferred.
- Picture downloads run through the extension background worker to avoid page-level CORS restrictions, with a direct fallback and transport diagnostics in the summary.

History keeps lightweight Bumble URLs while an extension-owned IndexedDB cache stores one binary copy of each unique picture in the background. Later exports read the cache first and fetch only missing pictures. ZIP/folder imports go directly into this binary cache, and older imported base64 records migrate automatically to compact `beespy-cache:` references. This avoids repeated requests, base64 size overhead, and rewriting image data whenever History metadata changes. The History tab shows cache count/size and provides an explicit clear-cache control.

Complete and photos-only ZIP exports still include ordinary image files for portable offline backups. If a picture is neither cached nor available from Bumble, `export-summary.txt` reports it by profile without dumping long signed URLs.

---

## Installation

> Requires a Chromium-based browser with extension developer mode enabled, such as Chrome, Edge, Brave, Opera, or Vivaldi.

1. Clone this repository:

   ```bash
   git clone https://github.com/Othmane-ElAlami/BeeSpy-Enhanced.git
   ```

2. Open your browser's extensions page:

   | Browser | Extensions page |
   |---|---|
   | Chrome / Brave / Vivaldi | `chrome://extensions/` |
   | Edge | `edge://extensions/` |
   | Opera | `opera://extensions/` |

3. Enable **Developer mode**.
4. In PowerShell, run `./tools/pack-extension.ps1` from the cloned folder.
5. Click **Load unpacked** and select `dist/BeeSpy`. The generated `dist/BeeSpy.zip` contains the same explicit production file set for archival or distribution.
6. Navigate to Bumble Web and open the swipe page.

When pulling future updates, rerun the packer and refresh the unpacked extension from the same extensions page.

---

## Usage

| Action | How |
|---|---|
| **Move the panel** | Drag the header bar |
| **Resize the panel** | Drag the bottom-right grip |
| **Collapse / expand** | Click the `-` / `+` button |
| **Switch panel mode** | Click the layout icon to cycle floating, docked, and compact modes |
| **Toggle privacy mode** | Click the crossed-eye icon |
| **Toggle dark mode** | Click the sun / moon icon |
| **Adjust font size** | Click `A-` or `A+` |
| **Use feature tabs** | Switch between `Queue`, `AI`, `Rules`, `History`, and `Fields` |
| **Inspect a queue profile** | Click its compact card to expand pictures and full profile details; click again to collapse it |
| **Search the queue** | Open `Queue` and type in `Search` |
| **Filter the queue** | Use the `Voted`, `Verified`, and `Fit` chips |
| **Use AI auto-swipe** | Open `AI`, review the training measurements and current prediction, set confidence/delay/session limit, then click `Start` and `Confirm` within 10 seconds; open `Confirmed swipe log` afterward to audit every verified direction and reason |
| **Set preference rules** | Open `Rules` and set fit score, age, distance, location, height, lifestyle, education, keyword, and dealbreaker settings |
| **Inspect unknown fields** | Open `Fields` to review unclassified payload fields |
| **View saved swipes** | Open `History`; inspect records, delete one, or clear all |
| **Find saved swipes** | Search History, filter by vote / voted / verified / fit, and sort by date, name, or fit |
| **Export history** | Optionally select shown records, choose complete ZIP with pictures, photos ZIP, JSON, or CSV, then click `Export` |
| **Expand a profile** | Click a card header |
| **Enlarge a picture** | Click a queue or History picture to open the same-page viewer; click outside it or press `Esc` to close |
| **Expand bio/prompts** | Click a compact prose block |
| **Organize History** | Use the star, tags, and private notes on each saved profile; filter with `Favorites` |
| **Restore History** | Import JSON/ZIP, or choose `Import extracted folder` for an unpacked export with pictures; review the preview, then merge or replace |
| **Inspect photo cache** | History shows cached picture count and size; use `Clear cache` only when you intentionally want to remove locally stored picture binaries |

Keyboard shortcuts:

| Shortcut | Action |
|---|---|
| `Alt+B` | Collapse / expand |
| `Alt+P` | Toggle privacy mode |
| `Alt+M` | Switch panel mode |
| `Alt+H` | Open / close history |
| `Alt+R` | Open / close rules |
| `Alt+U` | Open / close unknown fields |
| `Alt+/` | Focus search |
| `Esc` | Return to Queue when focused inside BeeSpy |

---

## How It Works

Bumble Web communicates with its backend through `XMLHttpRequest` calls to `/mwebapi.phtml` using the `badoo.bma.BadooMessage` RPC protocol.

The extension runs `ai-model.js` and `content.js` in the page's main world. `content.js` wraps `XMLHttpRequest` and `JSON.parse` at the same JavaScript level as Bumble Web so it can read incoming encounter batches, outgoing vote requests, profile fields, quota fields, photos, and feature flags. `ai-model.js` trains a local classifier from the saved swipe labels without making network requests.

When auto-swipe is explicitly started, BeeSpy locates Bumble's visible Like or Pass control and asks the background worker to deliver one trusted Chromium input click at that control's viewport coordinates. The worker validates that the request came from a Bumble tab, attaches only for the click, and immediately detaches. BeeSpy then waits to observe Bumble's normal outgoing vote request before continuing. It does not construct or replay Bumble API requests.

It also runs isolated helper scripts for update checks, persistent history storage, trusted-input requests, photo decoding, and visual descriptors because those need extension APIs such as `chrome.runtime` and `chrome.storage.local`. The visual extractor reuses BeeSpy's existing permission-bounded Bumble photo fetch/cache path and adds no photo or non-Bumble host permissions.

These changes are local to your browser session. Requests are not modified on the wire.

---

## Debug

Open DevTools on Bumble Web:

```js
// All profiles in queue order
window.__beeSpy.orderedProfiles()

// Profiles after current search and filters
window.__beeSpy.visibleProfiles()

// Unknown profile fields found in the loaded queue
window.__beeSpy.discoveredFields()

// Distance parsing details for the first queued profile
window.__beeSpy.distanceDebug()

// Raw profile store
window.__beeSpy.store

// Current controls and diagnostics
window.__beeSpy.filters
window.__beeSpy.preferences
window.__beeSpy.history
window.__beeSpy.diagnostics
window.__beeSpy.privacyMode
window.__beeSpy.panelMode
window.__beeSpy.activeTab
```
