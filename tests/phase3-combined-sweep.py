"""Fold-honest Phase 3 sweep for PCA-pixel plus facial geometry.

The five saved deterministic 3-fold assignments are preserved. For every fold,
the 20-component pixel PCA, geometry imputation, and geometry normalization are
fitted on the training side only before the two blocks are concatenated.

This is a historical evaluator: it reads the saved Phase 2 geometry-results
JSON supplied on the command line. It does not import or invoke the retired
production geometry extractor or require its landmark model.
"""

from __future__ import annotations

import json
import sys
import zipfile

import numpy as np


REPEATS = 5
FOLDS = 3
EPOCHS = 160
PIXEL_DIMENSIONS = 240
PIXEL_COMPONENTS = 20
GEOMETRY_DIMENSIONS = 10
L2_VALUES = (0.0, 0.003, 0.01, 0.035, 0.1, 0.3, 1.0, 3.0)
EPSILON = 1e-12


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


def profile_id(item: dict) -> str:
    return str(item.get("userId") or item.get("id") or "")


def sigmoid(values: np.ndarray | float) -> np.ndarray | float:
    return 1.0 / (1.0 + np.exp(-np.clip(values, -60.0, 60.0)))


def balanced_accuracy(labels: np.ndarray, predicted: np.ndarray) -> float:
    likes = labels == 1
    passes = ~likes
    like_recall = float(np.mean(predicted[likes] == 1))
    pass_recall = float(np.mean(predicted[passes] == 0))
    return (like_recall + pass_recall) / 2.0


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


def combined_transform(
    train_pixels: np.ndarray,
    held_pixels: np.ndarray,
    train_geometry: np.ndarray,
    held_geometry: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    # This is the exact fold-local PCA preparation used by the Phase 2 sweep.
    pixel_mean = train_pixels.mean(axis=0)
    pixel_scale = np.maximum(EPSILON, train_pixels.std(axis=0))
    normalized_train_pixels = (train_pixels - pixel_mean) / pixel_scale
    normalized_held_pixels = (held_pixels - pixel_mean) / pixel_scale
    _, _, vh = np.linalg.svd(normalized_train_pixels, full_matrices=False)
    components = vh[:PIXEL_COMPONENTS]
    train_pixel_components = normalized_train_pixels @ components.T
    held_pixel_components = normalized_held_pixels @ components.T

    # Preserve all 330 profiles. Missing meshes receive the training-side mean,
    # becoming a neutral zero vector after fold-local standardization.
    geometry_mean = np.nanmean(train_geometry, axis=0)
    imputed_train_geometry = np.where(
        np.isnan(train_geometry), geometry_mean, train_geometry
    )
    imputed_held_geometry = np.where(
        np.isnan(held_geometry), geometry_mean, held_geometry
    )
    geometry_scale = np.maximum(EPSILON, imputed_train_geometry.std(axis=0))
    normalized_train_geometry = (
        imputed_train_geometry - geometry_mean
    ) / geometry_scale
    normalized_held_geometry = (
        imputed_held_geometry - geometry_mean
    ) / geometry_scale

    return (
        np.hstack((train_pixel_components, normalized_train_geometry)),
        np.hstack((held_pixel_components, normalized_held_geometry)),
    )


def fit_predict(
    train_x: np.ndarray,
    train_y: np.ndarray,
    held_x: np.ndarray,
    l2: float,
) -> tuple[np.ndarray, np.ndarray, float]:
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
    return train_raw >= threshold, held_raw >= threshold, threshold


def pct(value: float) -> str:
    return f"{value * 100:.2f}%"


def load_joined(
    archive_path: str, geometry_path: str
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, int]:
    with zipfile.ZipFile(archive_path) as archive:
        payload = json.loads(archive.read("history.json"))
    history = payload["history"] if isinstance(payload, dict) else payload
    geometry_payload = json.loads(open(geometry_path, encoding="utf-8").read())
    geometry_by_id = {item["id"]: item for item in geometry_payload["examples"]}
    rows = []
    for item in history:
        label = history_label(item)
        identifier = profile_id(item)
        visual = item.get("profile", {}).get("visualFeatures", {})
        vector = visual.get("vector")
        folds = item.get("diagnosticFolds")
        geometry = geometry_by_id.get(identifier)
        if (
            label is not None
            and visual.get("version") == "beespy-face-visual-v3"
            and isinstance(vector, list)
            and len(vector) == PIXEL_DIMENSIONS
            and isinstance(folds, list)
            and len(folds) == REPEATS
            and geometry is not None
            and geometry.get("label") == ("like" if label else "pass")
            and geometry.get("diagnosticFolds") == folds
        ):
            geometry_vector = geometry.get("vector")
            if not isinstance(geometry_vector, list):
                geometry_vector = [np.nan] * GEOMETRY_DIMENSIONS
            rows.append((vector, geometry_vector, label, folds))
    if len(rows) != 330:
        raise RuntimeError(f"Expected 330 joined examples, found {len(rows)}")
    pixels = np.asarray([row[0] for row in rows], dtype=np.float64)
    geometry = np.asarray([row[1] for row in rows], dtype=np.float64)
    labels = np.asarray([row[2] for row in rows], dtype=np.int8)
    assignments = np.asarray([row[3] for row in rows], dtype=np.int8)
    observed_geometry = int(np.sum(~np.all(np.isnan(geometry), axis=1)))
    if not np.all(np.isfinite(pixels)):
        raise RuntimeError("Non-finite pixel vector")
    if not np.all(np.isfinite(geometry[~np.isnan(geometry)])):
        raise RuntimeError("Non-finite observed geometry vector")
    return pixels, geometry, labels, assignments, observed_geometry


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(
            "usage: phase3-combined-sweep.py <BeeSpy archive.zip> <geometry-results.json>"
        )
    pixels, geometry, labels, assignments, observed_geometry = load_joined(
        sys.argv[1], sys.argv[2]
    )
    print(
        f"dataset n={len(labels)} likes={int(np.sum(labels == 1))} "
        f"passes={int(np.sum(labels == 0))} pixel_dims={pixels.shape[1]} "
        f"pixel_pca={PIXEL_COMPONENTS} geometry_dims={geometry.shape[1]} "
        f"geometry_observed={observed_geometry} "
        f"fold_honest_mean_imputed={len(labels) - observed_geometry} "
        f"repeats={REPEATS} folds={FOLDS}"
    )
    print(
        "setting,dims,l2,mean_fold_train,mean_fold_held,"
        "pooled_repeat_mean,pooled_repeat_std,pooled_repeats"
    )
    fold_data = []
    for repeat in range(REPEATS):
        for fold in range(FOLDS):
            held_mask = assignments[:, repeat] == fold
            train_mask = ~held_mask
            train_x, held_x = combined_transform(
                pixels[train_mask],
                pixels[held_mask],
                geometry[train_mask],
                geometry[held_mask],
            )
            fold_data.append(
                (repeat, train_x, labels[train_mask], held_x, labels[held_mask])
            )
    for l2 in L2_VALUES:
        fold_train = []
        fold_held = []
        repeat_predictions: list[list[tuple[int, bool]]] = [
            [] for _ in range(REPEATS)
        ]
        for repeat, train_x, train_y, held_x, held_y in fold_data:
            train_pred, held_pred, _ = fit_predict(train_x, train_y, held_x, l2)
            fold_train.append(balanced_accuracy(train_y, train_pred))
            fold_held.append(balanced_accuracy(held_y, held_pred))
            repeat_predictions[repeat].extend(zip(held_y.tolist(), held_pred.tolist()))
        pooled = []
        for predictions in repeat_predictions:
            repeat_labels = np.asarray(
                [item[0] for item in predictions], dtype=np.int8
            )
            repeat_pred = np.asarray(
                [item[1] for item in predictions], dtype=np.int8
            )
            pooled.append(balanced_accuracy(repeat_labels, repeat_pred))
        print(
            f"pca20+geometry,{PIXEL_COMPONENTS + GEOMETRY_DIMENSIONS},{l2:g},"
            f"{pct(float(np.mean(fold_train)))},{pct(float(np.mean(fold_held)))},"
            f"{pct(float(np.mean(pooled)))},{pct(float(np.std(pooled)))},"
            f"{'|'.join(pct(value) for value in pooled)}"
        )


if __name__ == "__main__":
    main()
