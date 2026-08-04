/**
 * BeeSpy local preference model.
 *
 * This file deliberately has no network access and only learns from explicit
 * Like / Super / Pass history labels. Names, IDs, image bytes/URLs, notes, raw
 * payloads, and dedicated gender, religion, and politics fields are excluded.
 * Optional face-crop descriptors are compact, non-reversible numeric vectors.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BeeSpyAI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MIN_EXAMPLES = 20;
  const MIN_CLASS_EXAMPLES = 5;
  const MAX_EXAMPLES = 2000;
  const MAX_EXAMPLES_PER_CLASS = MAX_EXAMPLES / 2;
  const MAX_TEXT_FEATURES = 80;
  const MAX_VOCABULARY = 5000;
  const VISUAL_VERSION = "beespy-face-visual-v3";
  const VISUAL_VECTOR_LENGTH = 240;
  const VISUAL_FOLDS = 3;
  const VISUAL_VALIDATION_REPEATS = 5;
  const VISUAL_EPOCHS = 160;
  const VISUAL_PCA_COMPONENTS = 20;
  const VISUAL_L2 = 0.035;
  const VISUAL_PCA_KRYLOV_DIMENSIONS = 40;
  const PCA_EPSILON = 1e-12;
  const MIN_VISUAL_BALANCED_ACCURACY = 0.65;
  const TEXT_FIELDS = ["about", "interests", "lookingFor", "occupation"];
  const CATEGORICAL_FIELDS = [
    "lookingFor",
    "drinking",
    "smoking",
    "kids",
    "exercise",
    "education",
    "occupation",
    "location",
  ];
  const STOP_WORDS = new Set([
    "about",
    "after",
    "again",
    "also",
    "avec",
    "avoir",
    "been",
    "being",
    "dans",
    "elle",
    "elles",
    "faire",
    "from",
    "have",
    "just",
    "like",
    "mais",
    "more",
    "pour",
    "that",
    "their",
    "them",
    "then",
    "they",
    "this",
    "tres",
    "vous",
    "want",
    "what",
    "when",
    "where",
    "with",
    "your",
  ]);

  function finiteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizeText(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/\p{Mark}/gu, "")
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .trim();
  }

  function tokens(value) {
    return normalizeText(value)
      .split(/\s+/)
      .filter(
        (token) =>
          token.length >= 3 &&
          token.length <= 28 &&
          !STOP_WORDS.has(token) &&
          !/^\d+$/.test(token),
      );
  }

  function addCategorical(features, prefix, value) {
    const normalized = normalizeText(value);
    if (normalized) features.add(`${prefix}:${normalized.slice(0, 80)}`);
  }

  function normalizeLocation(value) {
    return normalizeText(value)
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:km|kilometers?|kilometres?|mi|miles?)\b/g, " ")
      .replace(/\b(?:away|from you|de vous|a proximite)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function profileFeatures(profile = {}) {
    const features = new Set();
    const age = finiteNumber(profile.age);
    const distance = finiteNumber(profile.distanceKm);
    const photoCount = finiteNumber(profile.photoCount);

    if (age !== null && age >= 18 && age <= 100)
      features.add(`age:${Math.floor(age / 3) * 3}-${Math.floor(age / 3) * 3 + 2}`);
    if (distance !== null && distance >= 0)
      features.add(`distance:${Math.min(100, Math.floor(distance / 5) * 5)}`);
    if (photoCount !== null && photoCount >= 0)
      features.add(`photos:${Math.min(6, Math.floor(photoCount))}`);

    features.add(`verified:${profile.verified === true ? "yes" : "no"}`);
    features.add(`voted:${profile.hasUserVoted === true ? "yes" : "no"}`);

    CATEGORICAL_FIELDS.forEach((field) => {
      const value = field === "location" ? normalizeLocation(profile[field]) : profile[field];
      addCategorical(features, field, value);
    });

    const promptText = (Array.isArray(profile.prompts) ? profile.prompts : [])
      .flatMap((prompt) => [prompt?.q, prompt?.a])
      .join(" ");
    const text = [...TEXT_FIELDS.map((field) => profile[field]), promptText].join(
      " ",
    );
    Array.from(new Set(tokens(text)))
      .slice(0, MAX_TEXT_FEATURES)
      .forEach((token) => features.add(`text:${token}`));

    return Array.from(features);
  }

  function historyLabel(item = {}) {
    // A report is a safety/policy action, never a preference signal. Check it
    // before an explicit correction so stale/future metadata cannot relabel it.
    if (String(item.vote ?? "").trim().toLowerCase() === "reported") return null;
    if (item.trainingLabel === "like" || item.trainingLabel === "pass")
      return item.trainingLabel;
    // Never let the model train on its own decisions. Only manual swipes and
    // explicit user corrections are preference labels.
    if (item.decisionSource === "auto-swipe" || item.aiDecision) return null;
    const vote = Number(item.vote);
    if (vote === 2 || vote === 7) return "like";
    if (vote === 3) return "pass";
    return null;
  }

  function profileFromHistory(item = {}) {
    if (!item.profile || typeof item.profile !== "object") return item;
    return item.profile.visualFeatures || !item.visualFeatures
      ? item.profile
      : { ...item.profile, visualFeatures: item.visualFeatures };
  }

  function uniqueExamples(history) {
    const sorted = (Array.isArray(history) ? history : [])
      .filter((item) => historyLabel(item))
      .slice()
      .sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
    const seen = new Set();
    const unique = sorted.filter((item, index) => {
      const id = String(item.userId || item.profile?.userId || "").trim();
      const key = id || `history-${item.id || index}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (unique.length <= MAX_EXAMPLES) return unique;

    const perClass = { like: 0, pass: 0 };
    return unique.filter((item) => {
      const label = historyLabel(item);
      if (perClass[label] >= MAX_EXAMPLES_PER_CLASS) return false;
      perClass[label]++;
      return true;
    });
  }

  function clampProbability(value) {
    return Math.max(0.03, Math.min(0.97, value));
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

  function visualVector(profile = {}) {
    const descriptor = profile.visualFeatures;
    if (
      !descriptor ||
      descriptor.version !== VISUAL_VERSION ||
      !Array.isArray(descriptor.vector) ||
      descriptor.vector.length !== VISUAL_VECTOR_LENGTH
    )
      return null;
    const vector = descriptor.vector.map(Number);
    return vector.every((value) => Number.isFinite(value) && value >= 0 && value <= 255)
      ? vector
      : null;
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

  function balancedAccuracyAtThreshold(predictions, threshold) {
    let trueLikes = 0;
    let falsePasses = 0;
    let truePasses = 0;
    let falseLikes = 0;
    predictions.forEach(({ probability, label }) => {
      const predictedLike = probability >= threshold;
      if (label === "like") {
        if (predictedLike) trueLikes++;
        else falsePasses++;
      } else if (predictedLike) falseLikes++;
      else truePasses++;
    });
    const likeRecall = trueLikes / Math.max(1, trueLikes + falsePasses);
    const passRecall = truePasses / Math.max(1, truePasses + falseLikes);
    return (likeRecall + passRecall) / 2;
  }

  function calibratedVisualThreshold(predictions) {
    const probabilities = predictions
      .map((item) => Number(item.probability))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (!probabilities.length) return 0.5;
    const candidates = new Set([0.5]);
    for (let index = 1; index < probabilities.length; index++) {
      const midpoint = (probabilities[index - 1] + probabilities[index]) / 2;
      if (midpoint >= 0.25 && midpoint <= 0.75) candidates.add(midpoint);
    }
    let bestThreshold = 0.5;
    let bestAccuracy = balancedAccuracyAtThreshold(predictions, bestThreshold);
    candidates.forEach((threshold) => {
      const accuracy = balancedAccuracyAtThreshold(predictions, threshold);
      if (
        accuracy > bestAccuracy + 1e-9 ||
        (Math.abs(accuracy - bestAccuracy) <= 1e-9 &&
          Math.abs(threshold - 0.5) < Math.abs(bestThreshold - 0.5))
      ) {
        bestAccuracy = accuracy;
        bestThreshold = threshold;
      }
    });
    return bestThreshold;
  }

  function dot(left, right) {
    let sum = 0;
    for (let index = 0; index < left.length; index++) sum += left[index] * right[index];
    return sum;
  }

  function orthonormalize(vector, basis) {
    // Re-orthogonalizing makes the deterministic Krylov basis stable enough
    // for the small, highly correlated 240-byte visual descriptors.
    for (let pass = 0; pass < 2; pass++) {
      basis.forEach((direction) => {
        const projection = dot(vector, direction);
        for (let index = 0; index < vector.length; index++)
          vector[index] -= projection * direction[index];
      });
    }
    const norm = Math.sqrt(Math.max(0, dot(vector, vector)));
    if (norm <= PCA_EPSILON) return null;
    for (let index = 0; index < vector.length; index++) vector[index] /= norm;
    return vector;
  }

  function fallbackPcaDirection(basis, dimensions) {
    for (let offset = 0; offset < dimensions; offset++) {
      const candidate = new Float64Array(dimensions);
      candidate[(basis.length * 37 + offset) % dimensions] = 1;
      const normalized = orthonormalize(candidate, basis);
      if (normalized) return normalized;
    }
    return null;
  }

  function covarianceProduct(rows, direction) {
    const product = new Float64Array(direction.length);
    rows.forEach((row) => {
      const projection = dot(row, direction);
      for (let index = 0; index < direction.length; index++)
        product[index] += row[index] * projection;
    });
    return product;
  }

  function symmetricEigenvectors(matrix) {
    const size = matrix.length;
    const values = matrix.map((row) => Float64Array.from(row));
    const vectors = Array.from({ length: size }, (_, row) => {
      const vector = new Float64Array(size);
      vector[row] = 1;
      return vector;
    });
    const limit = size * size * 24;

    for (let iteration = 0; iteration < limit; iteration++) {
      let first = 0;
      let second = 1;
      let largest = 0;
      for (let row = 0; row < size; row++) {
        for (let column = row + 1; column < size; column++) {
          const magnitude = Math.abs(values[row][column]);
          if (magnitude > largest) {
            largest = magnitude;
            first = row;
            second = column;
          }
        }
      }
      if (largest <= 1e-10) break;

      const aa = values[first][first];
      const bb = values[second][second];
      const ab = values[first][second];
      const angle = 0.5 * Math.atan2(2 * ab, bb - aa);
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);

      for (let index = 0; index < size; index++) {
        if (index === first || index === second) continue;
        const a = values[index][first];
        const b = values[index][second];
        values[index][first] = values[first][index] = cosine * a - sine * b;
        values[index][second] = values[second][index] = sine * a + cosine * b;
      }
      values[first][first] =
        cosine * cosine * aa - 2 * sine * cosine * ab + sine * sine * bb;
      values[second][second] =
        sine * sine * aa + 2 * sine * cosine * ab + cosine * cosine * bb;
      values[first][second] = values[second][first] = 0;

      for (let row = 0; row < size; row++) {
        const a = vectors[row][first];
        const b = vectors[row][second];
        vectors[row][first] = cosine * a - sine * b;
        vectors[row][second] = sine * a + cosine * b;
      }
    }

    return Array.from({ length: size }, (_, index) => index).sort(
      (left, right) => values[right][right] - values[left][left],
    ).map((index) => ({ value: values[index][index], index, vectors }));
  }

  function fitVisualPca(examples) {
    const means = new Float64Array(VISUAL_VECTOR_LENGTH);
    const deviations = new Float64Array(VISUAL_VECTOR_LENGTH);
    examples.forEach((example) => {
      for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++)
        means[index] += example.vector[index];
    });
    for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++)
      means[index] /= examples.length;
    examples.forEach((example) => {
      for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++) {
        const difference = example.vector[index] - means[index];
        deviations[index] += difference * difference;
      }
    });
    for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++)
      deviations[index] = Math.max(
        PCA_EPSILON,
        Math.sqrt(deviations[index] / examples.length),
      );

    const rows = examples.map((example) => {
      const row = new Float64Array(VISUAL_VECTOR_LENGTH);
      for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++)
        row[index] = (example.vector[index] - means[index]) / deviations[index];
      return row;
    });
    const basisSize = Math.min(
      VISUAL_PCA_KRYLOV_DIMENSIONS,
      VISUAL_VECTOR_LENGTH,
      rows.length,
    );
    const seed = new Float64Array(VISUAL_VECTOR_LENGTH);
    let state = 0x9e3779b9;
    for (let index = 0; index < seed.length; index++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      seed[index] = (state >>> 0) / 0xffffffff - 0.5;
    }
    const basis = [orthonormalize(seed, [])];
    while (basis.length < basisSize) {
      const product = covarianceProduct(rows, basis[basis.length - 1]);
      const next =
        orthonormalize(product, basis) ||
        fallbackPcaDirection(basis, VISUAL_VECTOR_LENGTH);
      if (!next) break;
      basis.push(next);
    }

    const rayleigh = Array.from(
      { length: basis.length },
      () => new Float64Array(basis.length),
    );
    basis.forEach((direction, column) => {
      const product = covarianceProduct(rows, direction);
      for (let row = 0; row <= column; row++) {
        const value = dot(basis[row], product);
        rayleigh[row][column] = value;
        rayleigh[column][row] = value;
      }
    });
    const eigenvectors = symmetricEigenvectors(rayleigh);
    const componentCount = Math.min(VISUAL_PCA_COMPONENTS, eigenvectors.length);
    const components = eigenvectors.slice(0, componentCount).map(({ index, vectors }) => {
      const component = new Float64Array(VISUAL_VECTOR_LENGTH);
      for (let basisIndex = 0; basisIndex < basis.length; basisIndex++) {
        const coefficient = vectors[basisIndex][index];
        for (let dimension = 0; dimension < VISUAL_VECTOR_LENGTH; dimension++)
          component[dimension] += coefficient * basis[basisIndex][dimension];
      }
      const pivot = component.reduce(
        (best, value, position) =>
          Math.abs(value) > Math.abs(component[best]) ? position : best,
        0,
      );
      if (component[pivot] < 0)
        for (let dimension = 0; dimension < component.length; dimension++)
          component[dimension] = -component[dimension];
      return component;
    });

    return {
      dimensions: components.length,
      project(vector) {
        const normalized = new Float64Array(VISUAL_VECTOR_LENGTH);
        for (let index = 0; index < VISUAL_VECTOR_LENGTH; index++)
          normalized[index] = (vector[index] - means[index]) / deviations[index];
        return components.map((component) => dot(normalized, component));
      },
    };
  }

  function fitVisualClassifier(examples, excludedFold = -1) {
    const training = examples.filter((example) => example.fold !== excludedFold);
    const counts = {
      like: training.filter((example) => example.label === "like").length,
      pass: training.filter((example) => example.label === "pass").length,
    };
    if (counts.like < 2 || counts.pass < 2) return null;

    // Fit standardization and PCA strictly on this training side. Held-out
    // rows are only projected afterward, matching the settled 5x3 protocol.
    const pca = fitVisualPca(training);
    const dimensions = pca.dimensions;
    if (!dimensions) return null;
    const projectedTraining = training.map((example) => ({
      label: example.label,
      vector: pca.project(example.vector),
    }));

    const weights = new Float64Array(dimensions);
    // Each class has equal total weight, so an imbalanced manual history (for
    // example 69 Likes and 233 Passes) does not teach "Pass" by default.
    let bias = 0;
    const classWeight = {
      like: training.length / (2 * counts.like),
      pass: training.length / (2 * counts.pass),
    };

    for (let epoch = 0; epoch < VISUAL_EPOCHS; epoch++) {
      const gradient = new Float64Array(dimensions);
      let biasGradient = 0;
      projectedTraining.forEach((example) => {
        let score = bias;
        for (let index = 0; index < dimensions; index++)
          score += weights[index] * example.vector[index];
        const expected = example.label === "like" ? 1 : 0;
        const error = (sigmoid(score) - expected) * classWeight[example.label];
        biasGradient += error;
        for (let index = 0; index < dimensions; index++)
          gradient[index] += error * example.vector[index];
      });
      const learningRate = 0.16 / (1 + epoch / 90);
      bias -= learningRate * (biasGradient / training.length);
      for (let index = 0; index < dimensions; index++) {
        const regularized = gradient[index] / training.length + VISUAL_L2 * weights[index];
        weights[index] = Math.max(-2.5, Math.min(2.5, weights[index] - learningRate * regularized));
      }
    }

    function rawPrediction(vector) {
      const projected = pca.project(vector);
      let score = bias;
      for (let index = 0; index < dimensions; index++)
        score += weights[index] * projected[index];
      return clampProbability(sigmoid(score / 1.6));
    }

    // Calibrate the Like/Pass boundary from the training side of each fold.
    // The held-out fold never participates, so validation remains honest.
    const decisionThreshold = calibratedVisualThreshold(
      training.map((example) => ({
        probability: rawPrediction(example.vector),
        label: example.label,
      })),
    );

    return {
      decisionThreshold,
      dimensions,
      predict(vector) {
        const raw = rawPrediction(vector);
        return clampProbability(sigmoid(logit(raw) - logit(decisionThreshold)));
      },
    };
  }

  function assignStableVisualFolds(examples, repeat) {
    ["like", "pass"].forEach((label) => {
      const classExamples = examples.filter((example) => example.label === label);
      classExamples.forEach((example) => {
        // Unlike rank-based round-robin assignment, this does not move older
        // profiles to a different fold whenever a new swipe is inserted.
        example.fold =
          stableHash(`beespy-face-validation-${repeat}:${label}:${example.id}`) %
          VISUAL_FOLDS;
      });

      const foldCounts = Array(VISUAL_FOLDS).fill(0);
      classExamples.forEach((example) => foldCounts[example.fold]++);
      const unsafeSplit = foldCounts.some(
        (heldOutCount) => classExamples.length - heldOutCount < 2,
      );
      if (!unsafeSplit) return;

      // Only tiny/pathological classes need this deterministic fallback. It
      // guarantees every fold leaves enough examples of both decisions to fit.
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
    });
  }

  function visualValidationPass(examples, repeat) {
    assignStableVisualFolds(examples, repeat);
    const predictions = [];
    for (let fold = 0; fold < VISUAL_FOLDS; fold++) {
      const classifier = fitVisualClassifier(examples, fold);
      if (!classifier) continue;
      examples
        .filter((example) => example.fold === fold)
        .forEach((example) => {
          predictions.push({
            probability: classifier.predict(example.vector),
            label: example.label,
          });
        });
    }
    if (predictions.length !== examples.length) return null;
    return balancedAccuracyAtThreshold(predictions, 0.5);
  }

  function trainVisual(examples) {
    const visualExamples = examples
      .map((item, index) => {
        const vector = visualVector(profileFromHistory(item));
        const label = historyLabel(item);
        const id = item.userId || item.profile?.userId || item.id || index;
        return vector && label
          ? { vector, label, id: String(id), fold: 0 }
          : null;
      })
      .filter(Boolean);
    const counts = {
      like: visualExamples.filter((example) => example.label === "like").length,
      pass: visualExamples.filter((example) => example.label === "pass").length,
    };
    const ready =
      visualExamples.length >= MIN_EXAMPLES &&
      counts.like >= MIN_CLASS_EXAMPLES &&
      counts.pass >= MIN_CLASS_EXAMPLES;
    if (!ready) {
      return {
        ready: false,
        usable: false,
        counts: { total: visualExamples.length, ...counts },
        balancedAccuracy: null,
        validationStdDev: null,
        validationMin: null,
        validationMax: null,
        validationRepeats: VISUAL_VALIDATION_REPEATS,
        quality: 0,
        sourceDimensions: VISUAL_VECTOR_LENGTH,
        dimensions: VISUAL_PCA_COMPONENTS,
        l2: VISUAL_L2,
        decisionThreshold: 0.5,
        predict: () => 0.5,
      };
    }

    const validationScores = Array.from(
      { length: VISUAL_VALIDATION_REPEATS },
      (_, repeat) => visualValidationPass(visualExamples, repeat),
    ).filter(Number.isFinite);
    const balancedAccuracy = validationScores.length
      ? validationScores.reduce((sum, score) => sum + score, 0) /
        validationScores.length
      : 0.5;
    const validationVariance = validationScores.length
      ? validationScores.reduce(
          (sum, score) => sum + (score - balancedAccuracy) ** 2,
          0,
        ) / validationScores.length
      : 0;
    const validationStdDev = Math.sqrt(validationVariance);
    const validationMin = validationScores.length
      ? Math.min(...validationScores)
      : null;
    const validationMax = validationScores.length
      ? Math.max(...validationScores)
      : null;
    const quality = Math.max(0, Math.min(1, (balancedAccuracy - 0.5) / 0.25));
    const classifier = fitVisualClassifier(visualExamples);

    return {
      ready: Boolean(classifier),
      usable:
        Boolean(classifier) &&
        balancedAccuracy >= MIN_VISUAL_BALANCED_ACCURACY,
      counts: { total: visualExamples.length, ...counts },
      balancedAccuracy,
      validationStdDev,
      validationMin,
      validationMax,
      validationRepeats: validationScores.length,
      quality,
      sourceDimensions: VISUAL_VECTOR_LENGTH,
      dimensions: classifier?.dimensions || VISUAL_PCA_COMPONENTS,
      l2: VISUAL_L2,
      decisionThreshold: classifier?.decisionThreshold || 0.5,
      predict: (vector) => (classifier && vector ? classifier.predict(vector) : 0.5),
    };
  }

  function train(history) {
    const examples = uniqueExamples(history);
    const counts = { like: 0, pass: 0 };
    const documentFrequency = {
      like: new Map(),
      pass: new Map(),
    };
    const vocabulary = new Set();

    examples.forEach((item) => {
      const label = historyLabel(item);
      const features = profileFeatures(profileFromHistory(item));
      counts[label]++;
      features.forEach((feature) => {
        if (!vocabulary.has(feature) && vocabulary.size >= MAX_VOCABULARY)
          return;
        vocabulary.add(feature);
        const frequencies = documentFrequency[label];
        frequencies.set(feature, (frequencies.get(feature) || 0) + 1);
      });
    });

    const ready =
      examples.length >= MIN_EXAMPLES &&
      counts.like >= MIN_CLASS_EXAMPLES &&
      counts.pass >= MIN_CLASS_EXAMPLES;
    const weights = new Map();
    const likePrior = (counts.like + 1) / (examples.length + 2);
    const passPrior = (counts.pass + 1) / (examples.length + 2);
    const intercept = Math.log(likePrior / passPrior);

    vocabulary.forEach((feature) => {
      const likeProbability =
        ((documentFrequency.like.get(feature) || 0) + 1) / (counts.like + 2);
      const passProbability =
        ((documentFrequency.pass.get(feature) || 0) + 1) / (counts.pass + 2);
      const support =
        (documentFrequency.like.get(feature) || 0) +
        (documentFrequency.pass.get(feature) || 0);
      const supportReliability = Math.min(1, Math.sqrt(support / 6));
      const rawWeight =
        Math.log(likeProbability / passProbability) * supportReliability;
      weights.set(
        feature,
        Math.max(-2.25, Math.min(2.25, rawWeight)),
      );
    });

    const sampleReliability = Math.min(1, Math.sqrt(examples.length / 40));
    const balanceReliability = Math.min(
      1,
      Math.sqrt(Math.min(counts.like, counts.pass) / 8),
    );
    const reliability = sampleReliability * balanceReliability;
    const visual = trainVisual(examples);

    function predict(profile, threshold = 0.8) {
      const featureList = profileFeatures(profile);
      let logOdds = intercept;
      const contributions = [];
      featureList.forEach((feature) => {
        const weight = weights.get(feature) || 0;
        logOdds += weight;
        if (weight) contributions.push({ feature, weight });
      });

      const metaProbability = ready
        ? 0.5 + (clampProbability(sigmoid(logOdds / 2.6)) - 0.5) * reliability
        : 0.5;
      const vector = visualVector(profile);
      const visualProbability = visual.usable && vector ? visual.predict(vector) : null;
      const visualWeight = visualProbability === null ? 0 : 0.25 + 0.25 * visual.quality;
      const probability = clampProbability(
        visualProbability === null
          ? metaProbability
          : sigmoid(logit(metaProbability) * (1 - visualWeight) + logit(visualProbability) * visualWeight),
      );
      const normalizedThreshold = Math.max(
        0.55,
        Math.min(0.95, Number(threshold) || 0.8),
      );
      const enoughEvidence = contributions.length >= 2 || visualProbability !== null;
      const positiveEvidence = contributions
        .filter((item) => item.weight > 0)
        .reduce((sum, item) => sum + item.weight, 0);
      const negativeEvidence = contributions
        .filter((item) => item.weight < 0)
        .reduce((sum, item) => sum + Math.abs(item.weight), 0);
      const evidenceConflict =
        Math.min(positiveEvidence, negativeEvidence) >= 2 &&
        Math.min(positiveEvidence, negativeEvidence) /
          Math.max(positiveEvidence, negativeEvidence) >=
          0.4;
      const decision = !ready || !enoughEvidence || evidenceConflict || (visual.usable && !vector)
        ? "review"
        : probability >= normalizedThreshold
          ? "like"
          : probability <= 1 - normalizedThreshold
            ? "pass"
            : "review";
      const direction = decision === "pass" ? -1 : 1;
      const reasons = contributions
        .filter((item) => item.weight * direction > 0)
        .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
        .slice(0, 3)
        .map((item) => ({
          feature: item.feature,
          strength: Math.abs(item.weight),
        }));
      if (visualProbability !== null && Math.abs(visualProbability - 0.5) >= 0.04) {
        reasons.unshift({
          feature: `visual:${visualProbability >= 0.5 ? "liked face patterns" : "passed face patterns"}`,
          strength: Math.abs(visualProbability - 0.5) * 4,
        });
        reasons.splice(3);
      }

      return {
        ready,
        decision,
        probability,
        confidence: Math.max(probability, 1 - probability),
        reasons,
        visualPending: visual.usable && !vector,
        visualProbability,
      };
    }

    return {
      ready,
      counts: {
        total: examples.length,
        like: counts.like,
        pass: counts.pass,
      },
      minimums: {
        total: MIN_EXAMPLES,
        perClass: MIN_CLASS_EXAMPLES,
      },
      vocabularySize: vocabulary.size,
      reliability,
      visual: {
        ready: visual.ready,
        usable: visual.usable,
        minimumAccuracy: MIN_VISUAL_BALANCED_ACCURACY,
        counts: visual.counts,
        balancedAccuracy: visual.balancedAccuracy,
        validationStdDev: visual.validationStdDev,
        validationMin: visual.validationMin,
        validationMax: visual.validationMax,
        validationRepeats: visual.validationRepeats,
        quality: visual.quality,
        sourceDimensions: visual.sourceDimensions,
        dimensions: visual.dimensions,
        l2: visual.l2,
        decisionThreshold: visual.decisionThreshold,
      },
      predict,
    };
  }

  return {
    MIN_EXAMPLES,
    MIN_CLASS_EXAMPLES,
    MAX_EXAMPLES,
    VISUAL_VERSION,
    VISUAL_VECTOR_LENGTH,
    VISUAL_PCA_COMPONENTS,
    VISUAL_L2,
    VISUAL_VALIDATION_REPEATS,
    MIN_VISUAL_BALANCED_ACCURACY,
    profileFeatures,
    visualVector,
    train,
  };
});
