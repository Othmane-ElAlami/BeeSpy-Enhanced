"""Fold-honest Phase 4 sweep for PCA pixels plus simple profile signals.

This diagnostic keeps the established five deterministic 3-fold assignments,
fits the 20-component pixel PCA on each training side, and fits all profile
imputation/normalization on that same training side. Reported and uncorrected
auto-swipe records remain excluded. It never loads face geometry features.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np


REPEATS = 5
FOLDS = 3
EPOCHS = 160
PIXEL_DIMENSIONS = 240
PIXEL_COMPONENTS = 20
SETTLED_VISUAL_BALANCED_ACCURACY = 0.5644
VISUAL_L2 = 0.035
L2_VALUES = (0.01, 0.035, 0.1, 0.3, 1.0)
EPSILON = 1e-12
NOISE_BAND_POINTS = 2.0


def history_label(item: dict) -> int | None:
    if str(item.get("vote", "")).strip().lower() == "reported":
        return None
    explicit = item.get("trainingLabel")
    if explicit in ("like", "pass"):
        return 1 if explicit == "like" else 0
    if item.get("decisionSource") == "auto-swipe" or item.get("aiDecision"):
        return None
    try:
        vote = int(item.get("vote"))
    except (TypeError, ValueError):
        return None
    if vote in (2, 7):
        return 1
    if vote == 3:
        return 0
    return None


def profile_from_history(item: dict) -> dict:
    profile = item.get("profile")
    if not isinstance(profile, dict):
        return item
    if profile.get("visualFeatures") or not item.get("visualFeatures"):
        return profile
    return {**profile, "visualFeatures": item.get("visualFeatures")}


def unique_examples(history: list[dict]) -> list[dict]:
    labeled = [item for item in history if history_label(item) is not None]
    labeled.sort(key=lambda item: float(item.get("at") or 0), reverse=True)
    seen: set[str] = set()
    unique: list[dict] = []
    for index, item in enumerate(labeled):
        profile = item.get("profile") if isinstance(item.get("profile"), dict) else {}
        identifier = str(item.get("userId") or profile.get("userId") or "").strip()
        key = identifier or f"history-{item.get('id') or index}"
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique


def stable_hash(value: str) -> int:
    # JavaScript charCodeAt hashes UTF-16 code units, not Unicode code points.
    encoded = str(value).encode("utf-16-le", errors="surrogatepass")
    result = 2166136261
    for offset in range(0, len(encoded), 2):
        code_unit = encoded[offset] | (encoded[offset + 1] << 8)
        result ^= code_unit
        result = (result * 16777619) & 0xFFFFFFFF
    return result


def assign_stable_folds(ids: np.ndarray, labels: np.ndarray, repeat: int) -> np.ndarray:
    assignments = np.zeros(len(ids), dtype=np.int8)
    for label, name in ((1, "like"), (0, "pass")):
        indexes = np.flatnonzero(labels == label)
        for index in indexes:
            assignments[index] = (
                stable_hash(f"beespy-face-validation-{repeat}:{name}:{ids[index]}")
                % FOLDS
            )
        counts = np.bincount(assignments[indexes], minlength=FOLDS)
        if not np.any(len(indexes) - counts < 2):
            continue
        ordered = sorted(
            indexes.tolist(),
            key=lambda index: (stable_hash(f"{repeat}:{ids[index]}"), ids[index]),
        )
        for rank, index in enumerate(ordered):
            assignments[index] = rank % FOLDS
    return assignments


def finite_number(value: object) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def distance_km(item: dict, profile: dict) -> float:
    for value in (profile.get("distanceKm"), item.get("distanceKm")):
        number = finite_number(value)
        if number is not None:
            return number
    for value in (profile.get("distance"), item.get("distance")):
        if isinstance(value, (int, float)):
            number = finite_number(value)
            if number is not None:
                return number
        match = re.search(r"(\d+(?:[.,]\d+)?)\s*km\b", str(value or ""), re.I)
        if match:
            return float(match.group(1).replace(",", "."))
    return math.nan


def normalized_text(value: object) -> str:
    return " ".join(str(value or "").split())


def word_count(value: str) -> int:
    return len(re.findall(r"[^\W_]+(?:['’][^\W_]+)*", value, re.UNICODE))


def profile_features(item: dict, profile: dict, user_age: float | None) -> list[float]:
    about = normalized_text(profile.get("about") or profile.get("bio"))
    prompts = profile.get("prompts") if isinstance(profile.get("prompts"), list) else []
    answers = []
    for prompt in prompts:
        if not isinstance(prompt, dict):
            continue
        answer = normalized_text(
            prompt.get("a") or prompt.get("answer") or prompt.get("value")
        )
        if answer:
            answers.append(answer)
    prompt_text = " ".join(answers)
    distance = distance_km(item, profile)
    verified = profile.get("verified")
    if verified is None:
        verified = item.get("verified")
    values = [
        distance,
        0.0 if math.isfinite(distance) else 1.0,
        1.0 if bool(verified) else 0.0,
        float(len(about)),
        float(word_count(about)),
        float(len(prompt_text)),
        float(word_count(prompt_text)),
        float(len(answers)),
        1.0 if answers else 0.0,
    ]
    if user_age is not None:
        age = finite_number(profile.get("age") if profile.get("age") is not None else item.get("age"))
        values.append(abs(age - user_age) if age is not None else math.nan)
    return values


def load_history(path: Path) -> list[dict]:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as archive:
            candidates = [name for name in archive.namelist() if name.endswith("history.json")]
            if not candidates:
                raise RuntimeError("Archive does not contain history.json")
            payload = json.loads(archive.read(min(candidates, key=len)))
    else:
        payload = json.loads(path.read_text(encoding="utf-8"))
    history = payload.get("history") if isinstance(payload, dict) else payload
    if not isinstance(history, list):
        raise RuntimeError("Expected a history array")
    return history


def load_examples(
    history: list[dict], user_age: float | None
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, list[str]]:
    rows: list[tuple[list[float], list[float], int, str]] = []
    for index, item in enumerate(unique_examples(history)):
        profile = profile_from_history(item)
        visual = profile.get("visualFeatures") if isinstance(profile, dict) else None
        vector = visual.get("vector") if isinstance(visual, dict) else None
        label = history_label(item)
        identifier = str(
            item.get("userId")
            or profile.get("userId")
            or item.get("id")
            or index
        )
        if (
            label is not None
            and isinstance(visual, dict)
            and visual.get("version") == "beespy-face-visual-v3"
            and isinstance(vector, list)
            and len(vector) == PIXEL_DIMENSIONS
            and all(
                isinstance(value, (int, float))
                and math.isfinite(value)
                and 0 <= value <= 255
                for value in vector
            )
        ):
            rows.append(
                (vector, profile_features(item, profile, user_age), label, identifier)
            )
    pixels = np.asarray([row[0] for row in rows], dtype=np.float64)
    profiles = np.asarray([row[1] for row in rows], dtype=np.float64)
    labels = np.asarray([row[2] for row in rows], dtype=np.int8)
    ids = np.asarray([row[3] for row in rows], dtype=str)
    names = [
        "distance_km",
        "distance_missing",
        "verified",
        "bio_chars",
        "bio_words",
        "prompt_answer_chars",
        "prompt_answer_words",
        "filled_prompt_count",
        "has_filled_prompt",
    ]
    if user_age is not None:
        names.append("age_gap")
    return pixels, profiles, labels, ids, names


def transform_pixels(train: np.ndarray, held: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    mean = train.mean(axis=0)
    scale = np.maximum(EPSILON, train.std(axis=0))
    normalized_train = (train - mean) / scale
    normalized_held = (held - mean) / scale
    _, _, vh = np.linalg.svd(normalized_train, full_matrices=False)
    components = vh[:PIXEL_COMPONENTS]
    return normalized_train @ components.T, normalized_held @ components.T


def transform_profiles(
    train: np.ndarray, held: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    train = train.copy()
    held = held.copy()
    for column in range(train.shape[1]):
        observed = train[np.isfinite(train[:, column]), column]
        fill = float(np.median(observed)) if observed.size else 0.0
        train[~np.isfinite(train[:, column]), column] = fill
        held[~np.isfinite(held[:, column]), column] = fill
    mean = train.mean(axis=0)
    scale = np.maximum(EPSILON, train.std(axis=0))
    return (train - mean) / scale, (held - mean) / scale


def sigmoid(values: np.ndarray | float) -> np.ndarray | float:
    return 1.0 / (1.0 + np.exp(-np.clip(values, -60.0, 60.0)))


def balanced_accuracy(labels: np.ndarray, predicted: np.ndarray) -> float:
    likes = labels == 1
    passes = ~likes
    return (
        float(np.mean(predicted[likes] == 1))
        + float(np.mean(predicted[passes] == 0))
    ) / 2.0


def calibrated_threshold(probabilities: np.ndarray, labels: np.ndarray) -> float:
    ordered = np.sort(probabilities)
    midpoints = (ordered[:-1] + ordered[1:]) / 2.0
    candidates = [0.5, *midpoints[(midpoints >= 0.25) & (midpoints <= 0.75)].tolist()]
    best = 0.5
    best_accuracy = balanced_accuracy(labels, probabilities >= best)
    for threshold in candidates:
        accuracy = balanced_accuracy(labels, probabilities >= threshold)
        if accuracy > best_accuracy + 1e-9 or (
            abs(accuracy - best_accuracy) <= 1e-9
            and abs(threshold - 0.5) < abs(best - 0.5)
        ):
            best = float(threshold)
            best_accuracy = accuracy
    return best


def fit_predict(
    train_x: np.ndarray,
    train_y: np.ndarray,
    held_x: np.ndarray,
    l2: float,
) -> tuple[np.ndarray, np.ndarray]:
    weights = np.zeros(train_x.shape[1], dtype=np.float64)
    bias = 0.0
    likes = int(np.sum(train_y == 1))
    passes = int(np.sum(train_y == 0))
    class_weights = np.where(
        train_y == 1,
        len(train_y) / (2.0 * likes),
        len(train_y) / (2.0 * passes),
    )
    for epoch in range(EPOCHS):
        probabilities = sigmoid(train_x @ weights + bias)
        errors = (probabilities - train_y) * class_weights
        learning_rate = 0.16 / (1.0 + epoch / 90.0)
        bias -= learning_rate * float(np.mean(errors))
        gradient = train_x.T @ errors / len(train_y) + l2 * weights
        weights = np.clip(weights - learning_rate * gradient, -2.5, 2.5)
    train_raw = np.clip(sigmoid((train_x @ weights + bias) / 1.6), 0.03, 0.97)
    held_raw = np.clip(sigmoid((held_x @ weights + bias) / 1.6), 0.03, 0.97)
    threshold = calibrated_threshold(train_raw, train_y)
    return train_raw >= threshold, held_raw >= threshold


def pct(value: float) -> str:
    return f"{value * 100:.2f}%"


def evaluate(
    pixels: np.ndarray,
    profiles: np.ndarray,
    labels: np.ndarray,
    ids: np.ndarray,
) -> None:
    settings = [("pca20", PIXEL_COMPONENTS, VISUAL_L2)] + [
        ("pca20+profile", PIXEL_COMPONENTS + profiles.shape[1], value)
        for value in L2_VALUES
    ]
    results: dict[tuple[str, float], dict[str, object]] = {}
    assignments = [assign_stable_folds(ids, labels, repeat) for repeat in range(REPEATS)]

    for name, dimensions, l2 in settings:
        fold_train: list[float] = []
        fold_held: list[float] = []
        repeat_predictions: list[list[tuple[int, bool]]] = [[] for _ in range(REPEATS)]
        for repeat in range(REPEATS):
            for fold in range(FOLDS):
                held_mask = assignments[repeat] == fold
                train_mask = ~held_mask
                train_pixels, held_pixels = transform_pixels(
                    pixels[train_mask], pixels[held_mask]
                )
                if name == "pca20+profile":
                    train_profiles, held_profiles = transform_profiles(
                        profiles[train_mask], profiles[held_mask]
                    )
                    train_x = np.hstack((train_pixels, train_profiles))
                    held_x = np.hstack((held_pixels, held_profiles))
                else:
                    train_x, held_x = train_pixels, held_pixels
                train_pred, held_pred = fit_predict(
                    train_x, labels[train_mask], held_x, l2
                )
                fold_train.append(balanced_accuracy(labels[train_mask], train_pred))
                fold_held.append(balanced_accuracy(labels[held_mask], held_pred))
                repeat_predictions[repeat].extend(
                    zip(labels[held_mask].tolist(), held_pred.tolist())
                )
        pooled = []
        for predictions in repeat_predictions:
            repeat_labels = np.asarray([item[0] for item in predictions], dtype=np.int8)
            repeat_pred = np.asarray([item[1] for item in predictions], dtype=np.int8)
            pooled.append(balanced_accuracy(repeat_labels, repeat_pred))
        results[(name, l2)] = {
            "dimensions": dimensions,
            "fold_train": float(np.mean(fold_train)),
            "fold_held": float(np.mean(fold_held)),
            "pooled": pooled,
            "pooled_mean": float(np.mean(pooled)),
            "pooled_std": float(np.std(pooled)),
        }

    print(
        "setting,dims,l2,mean_fold_train,mean_fold_held,"
        "pooled_repeat_mean,pooled_repeat_std,pooled_repeats"
    )
    for name, _, l2 in settings:
        result = results[(name, l2)]
        print(
            f"{name},{result['dimensions']},{l2:g},"
            f"{pct(result['fold_train'])},{pct(result['fold_held'])},"
            f"{pct(result['pooled_mean'])},{pct(result['pooled_std'])},"
            f"{'|'.join(pct(value) for value in result['pooled'])}"
        )

    control = results[("pca20", VISUAL_L2)]
    best_key = max(
        (("pca20+profile", value) for value in L2_VALUES),
        key=lambda key: results[key]["pooled_mean"],
    )
    best = results[best_key]
    differences = [
        combined - visual
        for combined, visual in zip(best["pooled"], control["pooled"])
    ]
    delta_control = best["pooled_mean"] - control["pooled_mean"]
    delta_settled = best["pooled_mean"] - SETTLED_VISUAL_BALANCED_ACCURACY
    if delta_control * 100 > NOISE_BAND_POINTS:
        verdict = "complementary"
    elif delta_control * 100 < -NOISE_BAND_POINTS:
        verdict = "worse"
    else:
        verdict = "redundant"
    print("\nPAIRED COMPARISON")
    print(
        f"best_l2={best_key[1]:g} visual_control={pct(control['pooled_mean'])} "
        f"combined={pct(best['pooled_mean'])} mean_delta={delta_control * 100:+.2f}pp"
    )
    print(
        "paired_repeat_differences="
        + "|".join(f"{difference * 100:+.2f}pp" for difference in differences)
    )
    print(
        f"settled_reference={pct(SETTLED_VISUAL_BALANCED_ACCURACY)} "
        f"unpaired_mean_delta={delta_settled * 100:+.2f}pp"
    )
    print(
        "comparison_note=56.44% is the settled old-export mean; paired differences "
        "use the visual-only control on this same new export and identical folds"
    )
    print(f"verdict={verdict} noise_band=+/-{NOISE_BAND_POINTS:.1f}pp")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("history", type=Path)
    parser.add_argument("--user-age", type=float, default=None)
    args = parser.parse_args()
    history = load_history(args.history)
    vote_counts = Counter(str(item.get("voteLabel") or "Unknown") for item in history)
    pixels, profiles, labels, ids, feature_names = load_examples(history, args.user_age)
    print(
        f"history={len(history)} voteLabel_Liked={vote_counts['Liked']} "
        f"voteLabel_Passed={vote_counts['Passed']} "
        f"voteLabel_Reported={vote_counts['Reported']}"
    )
    print(
        f"eligible_visual={len(labels)} likes={int(np.sum(labels == 1))} "
        f"passes={int(np.sum(labels == 0))} repeats={REPEATS} folds={FOLDS}"
    )
    print(
        f"profile_features={len(feature_names)} names={'|'.join(feature_names)} "
        f"age_gap={'enabled' if args.user_age is not None else 'unavailable'}"
    )
    print(
        f"distance_observed={int(np.sum(np.isfinite(profiles[:, 0])))} "
        f"distance_missing={int(np.sum(~np.isfinite(profiles[:, 0])))}"
    )
    if not np.all(np.isfinite(pixels)):
        raise RuntimeError("Pixel matrix contains non-finite values")
    evaluate(pixels, profiles, labels, ids)


if __name__ == "__main__":
    main()
