"use strict";

// Read-only Phase 1 diagnostic harness. It deliberately mirrors the visual
// training/evaluation path without changing the extension's shipped model.
const crypto = require("node:crypto");
const fs = require("node:fs");
const BeeSpyAI = require("../ai-model.js");

const VISUAL_FOLDS = 3;
const VISUAL_REPEATS = 5;
const VISUAL_EPOCHS = 160;
const DIMENSIONS = 240;
const GROUPS = {
  luminance: Array.from({ length: 64 }, (_, index) => index),
  ycbcr: Array.from({ length: 32 }, (_, index) => index + 64),
  hog: Array.from({ length: 128 }, (_, index) => index + 96),
  lbp_texture: Array.from({ length: 16 }, (_, index) => index + 224),
  combined: Array.from({ length: DIMENSIONS }, (_, index) => index),
};

function historyLabel(item = {}) {
  if (String(item.vote ?? "").trim().toLowerCase() === "reported") return null;
  if (item.trainingLabel === "like" || item.trainingLabel === "pass")
    return item.trainingLabel;
  if (item.decisionSource === "auto-swipe" || item.hasAiDecision) return null;
  const vote = Number(item.vote);
  if (vote === 2 || vote === 7) return "like";
  if (vote === 3) return "pass";
  return null;
}

function uniqueExamples(history) {
  const sorted = history
    .filter((item) => historyLabel(item))
    .slice()
    .sort((left, right) => Number(right.at || 0) - Number(left.at || 0));
  const seen = new Set();
  return sorted.filter((item, index) => {
    const id = String(item.userId || item.profileUserId || "").trim();
    const key = id || `history-${item.recordId || index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stableHash(value) {
  let hash = 2166136261;
  const text = String(value || "");
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function publicId(id) {
  return `profile-${crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 12)}`;
}

function vectorHash(vector) {
  return crypto.createHash("sha256").update(Buffer.from(vector)).digest("hex").slice(0, 16);
}

function assignStableFolds(examples, repeat) {
  for (const label of ["like", "pass"]) {
    const classExamples = examples.filter((example) => example.label === label);
    for (const example of classExamples) {
      example.fold =
        stableHash(`beespy-face-validation-${repeat}:${label}:${example.id}`) %
        VISUAL_FOLDS;
    }
    const foldCounts = Array(VISUAL_FOLDS).fill(0);
    for (const example of classExamples) foldCounts[example.fold]++;
    const unsafe = foldCounts.some(
      (heldOutCount) => classExamples.length - heldOutCount < 2,
    );
    if (!unsafe) continue;
    classExamples
      .slice()
      .sort((left, right) => {
        const leftHash = stableHash(`${repeat}:${left.id}`);
        const rightHash = stableHash(`${repeat}:${right.id}`);
        return leftHash - rightHash || left.id.localeCompare(right.id);
      })
      .forEach((example, index) => {
        example.fold = index % VISUAL_FOLDS;
      });
  }
}

function sigmoid(value) {
  if (value >= 0) {
    const z = Math.exp(-Math.min(value, 60));
    return 1 / (1 + z);
  }
  const z = Math.exp(Math.max(value, -60));
  return z / (1 + z);
}

function logit(value) {
  const probability = Math.max(0.001, Math.min(0.999, Number(value) || 0.5));
  return Math.log(probability / (1 - probability));
}

function clampProbability(value) {
  return Math.max(0.03, Math.min(0.97, value));
}

function accuracyDetails(predictions, threshold = 0.5) {
  let trueLikes = 0;
  let falsePasses = 0;
  let truePasses = 0;
  let falseLikes = 0;
  for (const { probability, label } of predictions) {
    const predictedLike = probability >= threshold;
    if (label === "like") {
      if (predictedLike) trueLikes++;
      else falsePasses++;
    } else if (predictedLike) falseLikes++;
    else truePasses++;
  }
  const likeRecall = trueLikes / Math.max(1, trueLikes + falsePasses);
  const passRecall = truePasses / Math.max(1, truePasses + falseLikes);
  return {
    balancedAccuracy: (likeRecall + passRecall) / 2,
    likeRecall,
    passRecall,
    likes: trueLikes + falsePasses,
    passes: truePasses + falseLikes,
  };
}

function calibratedThreshold(predictions) {
  const probabilities = predictions
    .map((item) => Number(item.probability))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (!probabilities.length) return 0.5;
  const candidates = new Set([0.5]);
  for (let index = 1; index < probabilities.length; index++) {
    const midpoint = (probabilities[index - 1] + probabilities[index]) / 2;
    if (midpoint >= 0.25 && midpoint <= 0.75) candidates.add(midpoint);
  }
  let best = 0.5;
  let bestAccuracy = accuracyDetails(predictions, best).balancedAccuracy;
  for (const threshold of candidates) {
    const accuracy = accuracyDetails(predictions, threshold).balancedAccuracy;
    if (
      accuracy > bestAccuracy + 1e-9 ||
      (Math.abs(accuracy - bestAccuracy) <= 1e-9 &&
        Math.abs(threshold - 0.5) < Math.abs(best - 0.5))
    ) {
      best = threshold;
      bestAccuracy = accuracy;
    }
  }
  return best;
}

function normalizationStats(training, heldOut, indexes) {
  const means = new Float64Array(indexes.length);
  const rawDeviations = new Float64Array(indexes.length);
  for (const example of training) {
    indexes.forEach((sourceIndex, index) => {
      means[index] += example.vector[sourceIndex];
    });
  }
  for (let index = 0; index < indexes.length; index++) means[index] /= training.length;
  for (const example of training) {
    indexes.forEach((sourceIndex, index) => {
      const difference = example.vector[sourceIndex] - means[index];
      rawDeviations[index] += difference * difference;
    });
  }
  const deviations = new Float64Array(indexes.length);
  for (let index = 0; index < indexes.length; index++) {
    rawDeviations[index] = Math.sqrt(rawDeviations[index] / training.length);
    deviations[index] = Math.max(8, rawDeviations[index]);
  }
  const normalizedVariance = new Float64Array(indexes.length);
  let nanTrain = 0;
  let nanHeld = 0;
  for (const example of training) {
    indexes.forEach((sourceIndex, index) => {
      const value = (example.vector[sourceIndex] - means[index]) / deviations[index];
      if (!Number.isFinite(value)) nanTrain++;
      else normalizedVariance[index] += value * value;
    });
  }
  for (const example of heldOut) {
    indexes.forEach((sourceIndex, index) => {
      const value = (example.vector[sourceIndex] - means[index]) / deviations[index];
      if (!Number.isFinite(value)) nanHeld++;
    });
  }
  return {
    means,
    deviations,
    rawDeviations,
    zeroVariance: Array.from(normalizedVariance).filter((value) => value === 0).length,
    floorApplied: Array.from(rawDeviations).filter((value) => value < 8).length,
    nanTrain,
    nanHeld,
  };
}

function fitClassifier(examples, excludedFold, indexes) {
  const training = examples.filter((example) => example.fold !== excludedFold);
  const heldOut = examples.filter((example) => example.fold === excludedFold);
  const counts = {
    like: training.filter((example) => example.label === "like").length,
    pass: training.filter((example) => example.label === "pass").length,
  };
  const normalization = normalizationStats(training, heldOut, indexes);
  const weights = new Float64Array(indexes.length);
  let bias = 0;
  const classWeight = {
    like: training.length / (2 * counts.like),
    pass: training.length / (2 * counts.pass),
  };
  for (let epoch = 0; epoch < VISUAL_EPOCHS; epoch++) {
    const gradient = new Float64Array(indexes.length);
    let biasGradient = 0;
    for (const example of training) {
      let score = bias;
      indexes.forEach((sourceIndex, index) => {
        score +=
          weights[index] *
          ((example.vector[sourceIndex] - normalization.means[index]) /
            normalization.deviations[index]);
      });
      const expected = example.label === "like" ? 1 : 0;
      const error = (sigmoid(score) - expected) * classWeight[example.label];
      biasGradient += error;
      indexes.forEach((sourceIndex, index) => {
        gradient[index] +=
          error *
          ((example.vector[sourceIndex] - normalization.means[index]) /
            normalization.deviations[index]);
      });
    }
    const learningRate = 0.16 / (1 + epoch / 90);
    bias -= learningRate * (biasGradient / training.length);
    for (let index = 0; index < indexes.length; index++) {
      const regularized = gradient[index] / training.length + 0.035 * weights[index];
      weights[index] = Math.max(
        -2.5,
        Math.min(2.5, weights[index] - learningRate * regularized),
      );
    }
  }
  function rawPrediction(vector) {
    let score = bias;
    indexes.forEach((sourceIndex, index) => {
      score +=
        weights[index] *
        ((vector[sourceIndex] - normalization.means[index]) /
          normalization.deviations[index]);
    });
    return clampProbability(sigmoid(score / 1.6));
  }
  const decisionThreshold = calibratedThreshold(
    training.map((example) => ({
      probability: rawPrediction(example.vector),
      label: example.label,
    })),
  );
  function predict(vector) {
    const raw = rawPrediction(vector);
    return clampProbability(sigmoid(logit(raw) - logit(decisionThreshold)));
  }
  return { training, heldOut, counts, classWeight, normalization, decisionThreshold, predict };
}

function pct(value) {
  return `${(value * 100).toFixed(2)}%`;
}

function f6(value) {
  return Number(value).toFixed(6);
}

function canonicalPhoto(value) {
  try {
    const url = new URL(String(value));
    const embedded = url.searchParams.get("euri");
    if (embedded) {
      let decoded = embedded;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const next = decodeURIComponent(decoded);
          if (next === decoded) break;
          decoded = next;
        } catch (_) {
          break;
        }
      }
      return `euri:${decoded}`;
    }
    for (const key of ["size", "h", "t", "ck", "gs", "wm_offs", "wm_size"])
      url.searchParams.delete(key);
    url.hash = "";
    return url.href;
  } catch (_) {
    return String(value || "");
  }
}

const input = JSON.parse(fs.readFileSync(0, "utf8"));
if (!Array.isArray(input)) throw new Error("Expected a JSON history array on stdin");

const reported = input.filter((item) => String(item.vote).toLowerCase() === "reported");
const autoExcluded = input.filter(
  (item) => item.decisionSource === "auto-swipe" || item.hasAiDecision,
);
const unique = uniqueExamples(input);
const visualExamples = unique
  .map((item, index) => {
    const vector = item.visualFeatures?.vector?.map(Number);
    const label = historyLabel(item);
    const id = item.userId || item.profileUserId || item.recordId || index;
    return item.visualFeatures?.version === "beespy-face-visual-v3" &&
      Array.isArray(vector) &&
      vector.length === DIMENSIONS &&
      vector.every((value) => Number.isFinite(value) && value >= 0 && value <= 255)
      ? {
          key: `${String(id)}:${index}`,
          id: String(id),
          publicId: publicId(id),
          vector,
          vectorHash: vectorHash(vector),
          label,
          fold: 0,
          photos: Array.isArray(item.photos) ? item.photos.slice(0, 2) : [],
        }
      : null;
  })
  .filter(Boolean);

const reconstructed = input.map((item) => ({
  id: item.recordId,
  userId: item.userId,
  profile: {
    userId: item.profileUserId,
    visualFeatures: item.visualFeatures,
  },
  vote: item.vote,
  trainingLabel: item.trainingLabel,
  decisionSource: item.decisionSource,
  aiDecision: item.hasAiDecision ? {} : null,
  at: item.at,
}));
const apiBaseline = BeeSpyAI.train(reconstructed).visual;

console.log("=== DATASET ===");
console.log(`history=${input.length} unique_labeled=${unique.length} visual_examples=${visualExamples.length}`);
console.log(
  `class_counts like=${visualExamples.filter((item) => item.label === "like").length} pass=${visualExamples.filter((item) => item.label === "pass").length}`,
);
console.log(
  `reported_total=${reported.length} reported_in_training=${reported.filter((item) => historyLabel(item)).length} auto_excluded=${autoExcluded.length}`,
);
console.log(
  `api_baseline balanced=${pct(apiBaseline.balancedAccuracy)} std=${pct(apiBaseline.validationStdDev)} min=${pct(apiBaseline.validationMin)} max=${pct(apiBaseline.validationMax)} repeats=${apiBaseline.validationRepeats}`,
);

const baseSignatures = new Map(
  visualExamples.map((example) => [
    example.key,
    `${example.label}:${example.vectorHash}`,
  ]),
);
let totalAlignmentMismatches = 0;
let totalMembershipChecks = 0;
const baselineRuns = [];
const groupRuns = Object.fromEntries(Object.keys(GROUPS).map((name) => [name, []]));

for (let repeat = 0; repeat < VISUAL_REPEATS; repeat++) {
  assignStableFolds(visualExamples, repeat);
  for (let fold = 0; fold < VISUAL_FOLDS; fold++) {
    const training = visualExamples.filter((example) => example.fold !== fold);
    const heldOut = visualExamples.filter((example) => example.fold === fold);
    const after = [...training, ...heldOut];
    const afterKeys = new Set();
    let mismatches = 0;
    for (const example of after) {
      totalMembershipChecks++;
      if (afterKeys.has(example.key)) mismatches++;
      afterKeys.add(example.key);
      if (baseSignatures.get(example.key) !== `${example.label}:${example.vectorHash}`)
        mismatches++;
    }
    if (afterKeys.size !== baseSignatures.size)
      mismatches += Math.abs(afterKeys.size - baseSignatures.size);
    totalAlignmentMismatches += mismatches;

    for (const [group, indexes] of Object.entries(GROUPS)) {
      const classifier = fitClassifier(visualExamples, fold, indexes);
      const trainMetrics = accuracyDetails(
        classifier.training.map((example) => ({
          probability: classifier.predict(example.vector),
          label: example.label,
        })),
      );
      const heldMetrics = accuracyDetails(
        classifier.heldOut.map((example) => ({
          probability: classifier.predict(example.vector),
          label: example.label,
        })),
      );
      const run = {
        repeat,
        fold,
        trainMetrics,
        heldMetrics,
        heldPredictions: classifier.heldOut.map((example) => ({
          probability: classifier.predict(example.vector),
          label: example.label,
        })),
        classifier,
        mismatches,
      };
      groupRuns[group].push(run);
      if (group === "combined") baselineRuns.push(run);
    }
  }
}

console.log("\n=== ALIGNMENT ===");
assignStableFolds(visualExamples, 0);
for (const example of visualExamples.slice(0, 6))
  console.log(`before id=${example.publicId} label=${example.label} vector_hash=${example.vectorHash}`);
for (const example of visualExamples.slice(0, 6))
  console.log(
    `after  id=${example.publicId} label=${example.label} vector_hash=${example.vectorHash} repeat=1 fold=1 side=${example.fold === 0 ? "held" : "train"}`,
  );
console.log(
  `alignment_diff mismatches=${totalAlignmentMismatches} membership_checks=${totalMembershipChecks}`,
);

console.log("\n=== BASELINE PER FOLD ===");
for (const run of baselineRuns) {
  const { classifier, trainMetrics, heldMetrics } = run;
  console.log(
    `run=${run.repeat + 1}.${run.fold + 1} train_n=${classifier.training.length} held_n=${classifier.heldOut.length} ` +
      `train_like=${trainMetrics.likes} train_pass=${trainMetrics.passes} held_like=${heldMetrics.likes} held_pass=${heldMetrics.passes} ` +
      `class_weight_like=${f6(classifier.classWeight.like)} class_weight_pass=${f6(classifier.classWeight.pass)} ` +
      `threshold=${f6(classifier.decisionThreshold)} train_bal=${pct(trainMetrics.balancedAccuracy)} held_bal=${pct(heldMetrics.balancedAccuracy)} ` +
      `zero_var=${classifier.normalization.zeroVariance} nan_train=${classifier.normalization.nanTrain} nan_held=${classifier.normalization.nanHeld} std_floor=${classifier.normalization.floorApplied}`,
  );
}

console.log("\n=== BASELINE SUMMARY ===");
const foldTrainMean =
  baselineRuns.reduce((sum, run) => sum + run.trainMetrics.balancedAccuracy, 0) /
  baselineRuns.length;
const foldHeldMean =
  baselineRuns.reduce((sum, run) => sum + run.heldMetrics.balancedAccuracy, 0) /
  baselineRuns.length;
const repeatHeld = [];
for (let repeat = 0; repeat < VISUAL_REPEATS; repeat++) {
  const predictions = baselineRuns
    .filter((run) => run.repeat === repeat)
    .flatMap((run) => run.heldPredictions);
  const metrics = accuracyDetails(predictions);
  repeatHeld.push(metrics.balancedAccuracy);
  console.log(`repeat=${repeat + 1} pooled_held_bal=${pct(metrics.balancedAccuracy)}`);
}
console.log(
  `mean_fold_train=${pct(foldTrainMean)} mean_fold_held=${pct(foldHeldMean)} mean_repeat_held=${pct(repeatHeld.reduce((sum, value) => sum + value, 0) / repeatHeld.length)}`,
);

console.log("\n=== FEATURE ABLATION ===");
for (const [group, runs] of Object.entries(groupRuns)) {
  const foldTrain = runs.reduce((sum, run) => sum + run.trainMetrics.balancedAccuracy, 0) / runs.length;
  const foldHeld = runs.reduce((sum, run) => sum + run.heldMetrics.balancedAccuracy, 0) / runs.length;
  const repeats = [];
  for (let repeat = 0; repeat < VISUAL_REPEATS; repeat++) {
    const predictions = runs
      .filter((run) => run.repeat === repeat)
      .flatMap((run) => run.heldPredictions);
    repeats.push(accuracyDetails(predictions).balancedAccuracy);
  }
  const mean = repeats.reduce((sum, value) => sum + value, 0) / repeats.length;
  const variance =
    repeats.reduce((sum, value) => sum + (value - mean) ** 2, 0) / repeats.length;
  console.log(
    `group=${group} dims=${GROUPS[group].length} mean_fold_train=${pct(foldTrain)} mean_fold_held=${pct(foldHeld)} ` +
      `pooled_repeats=[${repeats.map(pct).join(", ")}] pooled_mean=${pct(mean)} pooled_std=${pct(Math.sqrt(variance))} ` +
      `pooled_min=${pct(Math.min(...repeats))} pooled_max=${pct(Math.max(...repeats))}`,
  );
}

console.log("\n=== STORED DESCRIPTOR DUPLICATES ===");
const vectorClusters = new Map();
for (const example of visualExamples) {
  if (!vectorClusters.has(example.vectorHash)) vectorClusters.set(example.vectorHash, []);
  vectorClusters.get(example.vectorHash).push(example);
}
const repeatedVectorClusters = [...vectorClusters.values()].filter((items) => items.length > 1);
const rawPhotoOwners = new Map();
const canonicalPhotoOwners = new Map();
for (const example of visualExamples) {
  for (const photo of example.photos) {
    const raw = String(photo || "");
    const canonical = canonicalPhoto(raw);
    if (!rawPhotoOwners.has(raw)) rawPhotoOwners.set(raw, new Set());
    if (!canonicalPhotoOwners.has(canonical)) canonicalPhotoOwners.set(canonical, new Set());
    rawPhotoOwners.get(raw).add(example.key);
    canonicalPhotoOwners.get(canonical).add(example.key);
  }
}
const repeatedRawPhotos = [...rawPhotoOwners.values()].filter((owners) => owners.size > 1);
const repeatedCanonicalPhotos = [...canonicalPhotoOwners.values()].filter(
  (owners) => owners.size > 1,
);
console.log(
  `identical_descriptor_clusters=${repeatedVectorClusters.length} identical_descriptor_profile_pairs=${repeatedVectorClusters.reduce((sum, items) => sum + (items.length * (items.length - 1)) / 2, 0)}`,
);
console.log(
  `reused_raw_photo_keys=${repeatedRawPhotos.length} reused_raw_photo_profile_pairs=${repeatedRawPhotos.reduce((sum, owners) => sum + (owners.size * (owners.size - 1)) / 2, 0)}`,
);
console.log(
  `reused_canonical_photo_keys=${repeatedCanonicalPhotos.length} reused_canonical_photo_profile_pairs=${repeatedCanonicalPhotos.reduce((sum, owners) => sum + (owners.size * (owners.size - 1)) / 2, 0)}`,
);

for (let repeat = 0; repeat < VISUAL_REPEATS; repeat++) {
  assignStableFolds(visualExamples, repeat);
  for (let fold = 0; fold < VISUAL_FOLDS; fold++) {
    let exactKeys = 0;
    let exactPairs = 0;
    for (const owners of canonicalPhotoOwners.values()) {
      const ownerExamples = visualExamples.filter((example) => owners.has(example.key));
      const trainCount = ownerExamples.filter((example) => example.fold !== fold).length;
      const heldCount = ownerExamples.filter((example) => example.fold === fold).length;
      if (trainCount && heldCount) {
        exactKeys++;
        exactPairs += trainCount * heldCount;
      }
    }
    console.log(
      `run=${repeat + 1}.${fold + 1} canonical_photo_cross_keys=${exactKeys} canonical_photo_cross_pairs=${exactPairs}`,
    );
  }
}
