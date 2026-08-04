"""Audit exact and perceptual photo leakage in a sanitized BeeSpy ZIP."""

from __future__ import annotations

import hashlib
import io
import json
import math
import statistics
import sys
import zipfile

from PIL import Image, ImageOps


FOLDS = 3
REPEATS = 5
DHASH_LIMIT = 5
PHASH_LIMIT = 6
COSINES = [
    [math.cos(((2 * position + 1) * frequency * math.pi) / 64) for position in range(32)]
    for frequency in range(8)
]


def image_hashes(content):
    with Image.open(io.BytesIO(content)) as opened:
        image = ImageOps.exif_transpose(opened).convert("L")
        resampling = getattr(Image, "Resampling", Image).LANCZOS
        dhash_image = image.resize((9, 8), resampling)
        dhash_pixels = list(
            dhash_image.get_flattened_data()
            if hasattr(dhash_image, "get_flattened_data")
            else dhash_image.getdata()
        )
        dhash = 0
        for y in range(8):
            for x in range(8):
                dhash = (dhash << 1) | int(
                    dhash_pixels[y * 9 + x] > dhash_pixels[y * 9 + x + 1]
                )

        phash_image = image.resize((32, 32), resampling)
        pixels = list(
            phash_image.get_flattened_data()
            if hasattr(phash_image, "get_flattened_data")
            else phash_image.getdata()
        )
        coefficients = []
        for vertical in range(8):
            for horizontal in range(8):
                total = 0.0
                vertical_cosines = COSINES[vertical]
                horizontal_cosines = COSINES[horizontal]
                for y in range(32):
                    row = y * 32
                    cy = vertical_cosines[y]
                    for x in range(32):
                        total += pixels[row + x] * horizontal_cosines[x] * cy
                coefficients.append(total)
        median = statistics.median(coefficients[1:])
        phash = 0
        for coefficient in coefficients:
            phash = (phash << 1) | int(coefficient > median)
        return {
            "sha256": hashlib.sha256(content).hexdigest(),
            "dhash": dhash,
            "phash": phash,
        }


def bit_distance(left, right):
    return (left ^ right).bit_count()


if len(sys.argv) != 2:
    raise SystemExit("usage: phase1-archive-leakage.py <sanitized BeeSpy ZIP>")

with zipfile.ZipFile(sys.argv[1]) as archive:
    payload = json.loads(archive.read("history.json"))
    items = payload["history"]
    by_owner = {item["id"]: item for item in items}
    photos = []
    for item in items:
        for path in item.get("photoExport", {}).get("savedFiles", []):
            hashes = image_hashes(archive.read(path))
            photos.append({"owner": item["id"], "path": path, **hashes})

exact_photo_pairs = []
near_photo_pairs = []
for left_index, left in enumerate(photos):
    for right in photos[left_index + 1 :]:
        if left["owner"] == right["owner"]:
            continue
        if left["sha256"] == right["sha256"]:
            exact_photo_pairs.append((left, right))
            continue
        if (
            bit_distance(left["dhash"], right["dhash"]) <= DHASH_LIMIT
            and bit_distance(left["phash"], right["phash"]) <= PHASH_LIMIT
        ):
            near_photo_pairs.append((left, right))


def profile_pairs(photo_pairs):
    return {
        tuple(sorted((left["owner"], right["owner"])))
        for left, right in photo_pairs
    }


exact_profiles = profile_pairs(exact_photo_pairs)
near_profiles = profile_pairs(near_photo_pairs)
union_profiles = exact_profiles | near_profiles

print("=== CACHED PHOTO LEAKAGE (FULL COVERAGE) ===")
print(
    f"visual_examples={len(items)} decoded_photo_inputs={len(photos)} "
    f"archive_summary_saved={payload['summary']['picturesSaved']} unavailable={payload['summary']['picturesUnavailable']} "
    f"binary_cache_hits={payload['summary']['binaryCacheHits']}"
)
print(
    f"exact_content_photo_pairs={len(exact_photo_pairs)} exact_content_profile_pairs={len(exact_profiles)}"
)
print(
    f"near_nonidentical_photo_pairs={len(near_photo_pairs)} near_nonidentical_profile_pairs={len(near_profiles)} "
    f"threshold=dhash<={DHASH_LIMIT}&phash<={PHASH_LIMIT}"
)
print(f"duplicate_or_near_profile_pairs={len(union_profiles)}")

for repeat in range(REPEATS):
    for fold in range(FOLDS):
        def cross_count(pairs):
            return sum(
                (by_owner[left]["diagnosticFolds"][repeat] == fold)
                != (by_owner[right]["diagnosticFolds"][repeat] == fold)
                for left, right in pairs
            )

        print(
            f"run={repeat + 1}.{fold + 1} exact_cross_profile_pairs={cross_count(exact_profiles)} "
            f"near_cross_profile_pairs={cross_count(near_profiles)} "
            f"union_cross_profile_pairs={cross_count(union_profiles)}"
        )
