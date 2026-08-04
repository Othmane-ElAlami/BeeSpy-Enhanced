"""Fold-honest Phase 2 regularization/PCA sweep for the archived BeeSpy data.

This is a diagnostic harness only. It preserves the five saved deterministic
3-fold assignments and mirrors the extension's class-balanced logistic fit.
PCA scaling and components are fitted separately on each training side.
"""

from __future__ import annotations

import json
import math
import sys
import zipfile
from dataclasses import dataclass

import numpy as np


REPEATS = 5
FOLDS = 3
EPOCHS = 160
BASELINE_SCALE_FLOOR = 8.0
EPSILON = 1e-12


@dataclass(frozen=True)
class Setting:
    name: str
    dimensions: int
    l2: float


FULL_L2 = (0.0, 0.003, 0.01, 0.035, 0.1, 0.3, 1.0, 3.0)
PCA_L2 = (0.01, 0.035, 0.1, 0.3, 1.0)
SETTINGS = [Setting("full", 240, value) for value in FULL_L2] + [
    Setting("pca", dimensions, value)
    for dimensions in (10, 20, 30)
    for value in PCA_L2
]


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


def sigmoid(values: np.ndarray | float) -> np.ndarray | float:
    values = np.clip(values, -60.0, 60.0)
    return 1.0 / (1.0 + np.exp(-values))


def balanced_accuracy(labels: np.ndarray, predicted: np.ndarray) -> float:
    positives = labels == 1
    negatives = ~positives
    like_recall = float(np.mean(predicted[positives] == 1))
    pass_recall = float(np.mean(predicted[negatives] == 0))
    return (like_recall + pass_recall) / 2.0


def calibrated_threshold(probabilities: np.ndarray, labels: np.ndarray) -> float:
    ordered = np.sort(probabilities)
    candidates = [0.5]
    midpoints = (ordered[:-1] + ordered[1:]) / 2.0
    candidates.extend(midpoints[(midpoints >= 0.25) & (midpoints <= 0.75)].tolist())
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


def transform_fold(
    train: np.ndarray, held: np.ndarray, setting: Setting
) -> tuple[np.ndarray, np.ndarray]:
    mean = train.mean(axis=0)
    deviation = train.std(axis=0)
    if setting.name == "full":
        scale = np.maximum(BASELINE_SCALE_FLOOR, deviation)
        return (train - mean) / scale, (held - mean) / scale

    # Standard PCA pipeline: all preprocessing is learned from the training
    # side. A tiny numerical floor replaces the byte-feature-specific floor.
    scale = np.maximum(EPSILON, deviation)
    normalized_train = (train - mean) / scale
    normalized_held = (held - mean) / scale
    _, _, vh = np.linalg.svd(normalized_train, full_matrices=False)
    components = vh[: setting.dimensions]
    return normalized_train @ components.T, normalized_held @ components.T


def fit_predict(
    train_x: np.ndarray,
    train_y: np.ndarray,
    held_x: np.ndarray,
    l2: float,
) -> tuple[np.ndarray, np.ndarray, float]:
    dimensions = train_x.shape[1]
    weights = np.zeros(dimensions, dtype=np.float64)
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


def load_archive(path: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    with zipfile.ZipFile(path) as archive:
        payload = json.loads(archive.read("history.json"))
    history = payload["history"] if isinstance(payload, dict) else payload
    examples: list[tuple[list[float], int, list[int]]] = []
    for item in history:
        label = history_label(item)
        visual = item.get("profile", {}).get("visualFeatures", {})
        vector = visual.get("vector")
        folds = item.get("diagnosticFolds")
        if (
            label is not None
            and visual.get("version") == "beespy-face-visual-v3"
            and isinstance(vector, list)
            and len(vector) == 240
            and isinstance(folds, list)
            and len(folds) == REPEATS
        ):
            examples.append((vector, label, folds))
    if len(examples) != 330:
        raise RuntimeError(f"Expected 330 archived examples, found {len(examples)}")
    vectors = np.asarray([item[0] for item in examples], dtype=np.float64)
    labels = np.asarray([item[1] for item in examples], dtype=np.int8)
    assignments = np.asarray([item[2] for item in examples], dtype=np.int8)
    if not np.all(np.isfinite(vectors)):
        raise RuntimeError("Archive contains non-finite visual features")
    return vectors, labels, assignments


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: phase2-capacity-sweep.py <BeeSpy archive.zip>")
    vectors, labels, assignments = load_archive(sys.argv[1])
    print(
        f"dataset n={len(labels)} likes={int(np.sum(labels == 1))} "
        f"passes={int(np.sum(labels == 0))} repeats={REPEATS} folds={FOLDS}"
    )
    print("setting,dims,l2,mean_fold_train,mean_fold_held,pooled_repeat_mean,pooled_repeat_std,pooled_repeats")
    for setting in SETTINGS:
        fold_train: list[float] = []
        fold_held: list[float] = []
        repeat_predictions: list[list[tuple[int, bool]]] = [[] for _ in range(REPEATS)]
        for repeat in range(REPEATS):
            for fold in range(FOLDS):
                held_mask = assignments[:, repeat] == fold
                train_mask = ~held_mask
                train_x, held_x = transform_fold(
                    vectors[train_mask], vectors[held_mask], setting
                )
                train_pred, held_pred, _ = fit_predict(
                    train_x, labels[train_mask], held_x, setting.l2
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
        print(
            f"{setting.name},{setting.dimensions},{setting.l2:g},"
            f"{pct(float(np.mean(fold_train)))},{pct(float(np.mean(fold_held)))},"
            f"{pct(float(np.mean(pooled)))},{pct(float(np.std(pooled)))},"
            f"{'|'.join(pct(value) for value in pooled)}"
        )


if __name__ == "__main__":
    main()
