const assert = require("node:assert/strict");
const {
  VISUAL_VERSION,
  VISUAL_VECTOR_LENGTH,
  VISUAL_PCA_COMPONENTS,
  VISUAL_L2,
  VISUAL_VALIDATION_REPEATS,
  MIN_VISUAL_BALANCED_ACCURACY,
  profileFeatures,
  train,
} = require("../ai-model.js");

assert.equal(MIN_VISUAL_BALANCED_ACCURACY, 0.65);
assert.equal(VISUAL_VERSION, "beespy-face-visual-v3");
assert.equal(VISUAL_VECTOR_LENGTH, 240);
assert.equal(VISUAL_PCA_COMPONENTS, 20);
assert.equal(VISUAL_L2, 0.035);
assert.equal(VISUAL_VALIDATION_REPEATS, 5);

function visualFeatures(liked, index = 0) {
  return {
    version: VISUAL_VERSION,
    vector: Array.from({ length: VISUAL_VECTOR_LENGTH }, (_, dimension) =>
      liked
        ? 175 + ((dimension * 7 + index) % 65)
        : 15 + ((dimension * 5 + index) % 65),
    ),
    photoCount: 2,
  };
}

function profile(kind, index, overrides = {}) {
  const liked = kind === "like";
  return {
    userId: `${kind}-${index}`,
    name: liked ? "Liked Name" : "Passed Name",
    age: liked ? 29 : 42,
    distanceKm: liked ? 4 : 31,
    photoCount: liked ? 5 : 1,
    verified: liked,
    hasUserVoted: liked,
    lookingFor: liked ? "Relationship" : "Something casual",
    interests: liked ? "Hiking jazz museums" : "Nightclubs crypto",
    about: liked ? "Weekend trails and live music" : "Always trading",
    prompts: [{ q: "Perfect Sunday", a: liked ? "A mountain walk" : "Charts" }],
    ...overrides,
  };
}

function history(likes, passes) {
  return [
    ...Array.from({ length: likes }, (_, index) => ({
      id: `liked-${index}`,
      userId: `liked-${index}`,
      vote: index === 0 ? 7 : 2,
      at: 2000 + index,
      profile: profile("like", index),
    })),
    ...Array.from({ length: passes }, (_, index) => ({
      id: `passed-${index}`,
      userId: `passed-${index}`,
      vote: 3,
      at: 1000 + index,
      profile: profile("pass", index),
    })),
  ];
}

{
  const model = train(history(8, 8));
  assert.equal(model.ready, false);
  assert.equal(model.predict(profile("like", 99)).decision, "review");
}

{
  const model = train(history(20, 20));
  assert.equal(model.ready, true);
  assert.equal(model.counts.total, 40);
  assert.equal(model.predict(profile("like", 99), 0.8).decision, "like");
  assert.equal(model.predict(profile("pass", 99), 0.8).decision, "pass");
  assert.equal(
    model.predict(
      {
        ...profile("pass", 100),
        age: 29,
        distanceKm: 4,
        photoCount: 5,
        verified: true,
        hasUserVoted: true,
        lookingFor: "Relationship",
      },
      0.8,
    ).decision,
    "review",
  );
}

{
  const examples = history(20, 20);
  examples.push({
    id: "automated-like",
    userId: "automated-like",
    vote: 2,
    decisionSource: "auto-swipe",
    aiDecision: { decision: "like" },
    at: 9998,
    profile: profile("like", 998),
  });
  const withoutSelfTraining = train(examples);
  assert.deepEqual(withoutSelfTraining.counts, { total: 40, like: 20, pass: 20 });

  examples[examples.length - 1].decisionSource = "corrected";
  examples[examples.length - 1].trainingLabel = "pass";
  const withCorrection = train(examples);
  assert.deepEqual(withCorrection.counts, { total: 41, like: 20, pass: 21 });

  examples.push({
    id: "reported-with-stale-label",
    userId: "reported-with-stale-label",
    vote: "reported",
    decisionSource: "corrected",
    trainingLabel: "like",
    at: 9999,
    profile: profile("like", 999),
  });
  const withoutReported = train(examples);
  assert.deepEqual(withoutReported.counts, { total: 41, like: 20, pass: 21 });
}

{
  const duplicate = history(20, 20);
  duplicate.push({
    ...duplicate[0],
    id: "duplicate-newer",
    at: 9999,
  });
  const model = train(duplicate);
  assert.equal(model.counts.total, 40);
}

{
  const capped = train(history(1100, 1100));
  assert.equal(capped.counts.total, 2000);
  assert.equal(capped.counts.like, 1000);
  assert.equal(capped.counts.pass, 1000);
}

{
  const base = profile("like", 1);
  const sensitiveVariant = {
    ...base,
    name: "Different Name",
    userId: "secret-id",
    gender: "different",
    religion: "different",
    politics: "different",
    notes: "different",
    raw: { secret: "different" },
    photos: ["https://example.invalid/private.jpg"],
  };
  assert.deepEqual(profileFeatures(base), profileFeatures(sensitiveVariant));
}

console.log("BeeSpy AI model tests passed");

{
  const visualHistory = history(30, 30).map((item, index) => ({
    ...item,
    profile: {
      ...item.profile,
      visualFeatures: visualFeatures(Number(item.vote) !== 3, index),
    },
  }));
  const model = train(visualHistory);
  assert.equal(model.visual.ready, true);
  assert.equal(model.visual.minimumAccuracy, 0.65);
  assert.equal(model.visual.counts.total, 60);
  assert.ok(model.visual.balancedAccuracy >= 0.9);
  assert.equal(model.visual.validationRepeats, 5);
  assert.equal(model.visual.sourceDimensions, 240);
  assert.equal(model.visual.dimensions, 20);
  assert.equal(model.visual.l2, 0.035);
  assert.ok(model.visual.validationMin <= model.visual.balancedAccuracy);
  assert.ok(model.visual.validationMax >= model.visual.balancedAccuracy);
  assert.ok(model.visual.validationStdDev >= 0);
  const likedPrediction = model.predict({
    ...profile("like", 200),
    visualFeatures: visualFeatures(true, 200),
  });
  const passedPrediction = model.predict({
    ...profile("pass", 201),
    visualFeatures: visualFeatures(false, 201),
  });
  assert.ok(likedPrediction.visualProbability > 0.8);
  assert.ok(passedPrediction.visualProbability < 0.2);
  assert.equal(model.predict(profile("like", 202)).visualPending, true);
  assert.equal(model.predict(profile("like", 202)).decision, "review");
}

console.log("BeeSpy multimodal AI tests passed");

{
  const pickyHistory = history(10, 60).map((item, index) => ({
    ...item,
    profile: {
      ...item.profile,
      visualFeatures: visualFeatures(Number(item.vote) !== 3, index),
    },
  }));
  const model = train(pickyHistory);
  assert.deepEqual(model.visual.counts, { total: 70, like: 10, pass: 60 });
  assert.equal(model.visual.ready, true);
  assert.ok(model.visual.balancedAccuracy >= 0.9);
  assert.ok(
    model.predict({
      ...profile("like", 700),
      visualFeatures: visualFeatures(true, 700),
    }).visualProbability > 0.8,
    "minority Likes should remain strongly recognizable",
  );
  assert.ok(
    model.predict({
      ...profile("pass", 701),
      visualFeatures: visualFeatures(false, 701),
    }).visualProbability < 0.2,
    "majority Passes should not distort the balanced boundary",
  );
}

console.log("BeeSpy imbalanced face-preference tests passed");

{
  const minimumLikes = history(5, 60).map((item, index) => ({
    ...item,
    // IDs deliberately share a prefix; stratification must still place each
    // manual class across all validation folds.
    userId: `same-prefix-${index}`,
    profile: {
      ...item.profile,
      visualFeatures: visualFeatures(Number(item.vote) !== 3, index),
    },
  }));
  const model = train(minimumLikes);
  assert.deepEqual(model.visual.counts, { total: 65, like: 5, pass: 60 });
  assert.equal(model.visual.ready, true);
  assert.ok(model.visual.balancedAccuracy >= 0.9);
  assert.ok(model.visual.decisionThreshold >= 0.25);
  assert.ok(model.visual.decisionThreshold <= 0.75);
}

console.log("BeeSpy stratified face-validation tests passed");
