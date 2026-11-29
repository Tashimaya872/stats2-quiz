#!/usr/bin/env python3
"""問題データの検証スクリプト。

使い方（プロジェクトのフォルダで）:
    .venv/bin/python tools/validate.py

チェック内容:
  - categories.json と各分野の JSON が正しい形式か
  - 必須項目がそろっているか、余計な項目がないか、型が正しいか
  - id の形式・重複
  - 正解 (answer) が選択肢 (choices) に含まれているか、選択肢の重複
  - 数式の区切り記号 $ が各行で閉じているか
  - verify がある問題は、式を scipy などで計算し直して正解と一致するか
  - hints（段階ヒント 1〜3個）と qa（メモへの補足 Q&A）の形式
エラーが1件でもあれば終了コード 1 を返す（GitHub Actions はここで止まり、公開されない）。
"""
from __future__ import annotations

import json
import math
import re
import sys
from fractions import Fraction
from pathlib import Path

import numpy as np
from scipy import stats

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

REQUIRED = {
    "id": str,
    "category": str,
    "difficulty": int,
    "question": str,
    "choices": list,
    "answer": str,
    "explanation": str,
}
OPTIONAL = {"hints": list, "qa": list, "verify": dict}
ID_RE = re.compile(r"^[a-z]+-\d{3}$")
NUM_RE = re.compile(r"-?\d+(?:\.\d+)?")

# verify.expr の中で使える名前
EVAL_NS = {
    "__builtins__": {},
    "stats": stats,
    "np": np,
    "math": math,
    "Fraction": Fraction,
    "sqrt": math.sqrt,
    "exp": math.exp,
    "log": math.log,
    "comb": math.comb,
    "perm": math.perm,
    "factorial": math.factorial,
    "ceil": math.ceil,
    "floor": math.floor,
    "abs": abs,
    "str": str,
    "round": round,
    "sum": sum,
    "min": min,
    "max": max,
    "len": len,
    "range": range,
}

errors: list[str] = []
warnings: list[str] = []


def err(where: str, msg: str) -> None:
    errors.append(f"[ERROR] {where}: {msg}")


def warn(where: str, msg: str) -> None:
    warnings.append(f"[WARN]  {where}: {msg}")


def first_number(text: str) -> float | None:
    m = NUM_RE.search(text.replace(",", ""))
    return float(m.group()) if m else None


def check_dollars(where: str, field: str, text: str) -> None:
    """数式の $ が各行で偶数個（＝閉じている）か。\\$ はエスケープ扱い。"""
    for n, line in enumerate(text.split("\n"), 1):
        count = len(re.findall(r"(?<!\\)\$", line))
        if count % 2:
            err(where, f"{field} の {n} 行目で $ が閉じていません")


def check_verify(where: str, q: dict) -> None:
    v = q["verify"]
    if "expr" not in v or not isinstance(v["expr"], str):
        err(where, "verify.expr（文字列）がありません")
        return
    if ("value" in v) == ("expect" in v):
        err(where, "verify には value か expect のどちらか一方だけを書いてください")
        return
    extra = set(v) - {"expr", "value", "tol", "expect"}
    if extra:
        err(where, f"verify に不明な項目があります: {sorted(extra)}")
    try:
        result = eval(v["expr"], EVAL_NS)  # noqa: S307 （自作の問題データのみを評価する）
    except Exception as e:  # noqa: BLE001
        err(where, f"verify.expr の計算に失敗: {e!r}")
        return

    if "expect" in v:
        expect = v["expect"]
        got = str(result) if isinstance(expect, str) else result
        if isinstance(expect, bool):
            got = bool(result)
        if got != expect:
            err(where, f"verify 不一致: expr={v['expr']} → {got!r}（期待値 {expect!r}）")
        return

    value, tol = v["value"], v.get("tol")
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        err(where, "verify.value は数値にしてください")
        return
    if tol is None:
        err(where, "verify.tol（許容誤差）を指定してください（例: 小数第2位まで → 0.005）")
        return
    try:
        result = float(result)
    except Exception:  # noqa: BLE001
        err(where, f"verify.expr の結果が数値ではありません: {result!r}")
        return
    if abs(result - value) > tol:
        err(where, f"計算結果が一致しません: expr={v['expr']} → {result:.6g}、value={value}（tol={tol}）")

    ans_num = first_number(q["answer"])
    if ans_num is None:
        err(where, "verify.value があるのに answer に数値が含まれていません")
    elif abs(ans_num - value) > tol:
        err(where, f"answer の数値 {ans_num} が verify.value {value} と一致しません")

    for c in q["choices"]:
        if c == q["answer"]:
            continue
        n = first_number(c)
        if n is not None and abs(n - value) <= tol:
            err(where, f"不正解の選択肢 {c!r} が正解の値と区別できません")


def check_question(where: str, q: dict, cat: dict, seen: dict) -> None:
    if not isinstance(q, dict):
        err(where, "問題がオブジェクト形式ではありません")
        return
    for key, typ in REQUIRED.items():
        if key not in q:
            err(where, f"必須項目 {key} がありません")
        elif not isinstance(q[key], typ) or (typ is int and isinstance(q[key], bool)):
            err(where, f"{key} の型が {typ.__name__} ではありません")
    for key, typ in OPTIONAL.items():
        if key in q and not isinstance(q[key], typ):
            err(where, f"{key} の型が {typ.__name__} ではありません")
    unknown = set(q) - set(REQUIRED) - set(OPTIONAL)
    if unknown:
        err(where, f"不明な項目があります: {sorted(unknown)}")
    if any(k not in q or not isinstance(q[k], REQUIRED[k]) for k in REQUIRED):
        return

    qid = q["id"]
    if not ID_RE.match(qid):
        err(where, f"id {qid!r} の形式が不正です（例: est-001）")
    elif not qid.startswith(cat["prefix"] + "-"):
        err(where, f"id {qid!r} は {cat['prefix']}- で始めてください")
    if qid in seen:
        err(where, f"id {qid!r} が重複しています（{seen[qid]} と同じ）")
    seen[qid] = where

    if q["category"] != cat["id"]:
        err(where, f"category {q['category']!r} がファイルの分野 {cat['id']!r} と違います")
    if not 1 <= q["difficulty"] <= 3:
        err(where, "difficulty は 1〜3 にしてください")
    for f in ("question", "explanation"):
        if not q[f].strip():
            err(where, f"{f} が空です")

    choices = q["choices"]
    if not 4 <= len(choices) <= 5:
        err(where, f"選択肢は4〜5個にしてください（現在 {len(choices)} 個）")
    if not all(isinstance(c, str) and c.strip() for c in choices):
        err(where, "選択肢に空または文字列でないものがあります")
        return
    if len(set(choices)) != len(choices):
        err(where, "選択肢に重複があります")
    if q["answer"] not in choices:
        err(where, f"正解 {q['answer']!r} が選択肢に含まれていません")

    for f in ("question", "explanation", "answer"):
        check_dollars(where, f, q[f])
    for i, c in enumerate(choices):
        check_dollars(where, f"choices[{i}]", c)

    if "hints" in q:
        hints = q["hints"]
        if not 1 <= len(hints) <= 3 or not all(isinstance(t, str) and t.strip() for t in hints):
            err(where, "hints は空でない文字列 1〜3 個の配列にしてください")
        else:
            for i, t in enumerate(hints):
                check_dollars(where, f"hints[{i}]", t)
                if q["answer"] in t:
                    warn(where, f"hints[{i}] に正解の文字列がそのまま含まれています")
    else:
        warn(where, "hints がありません（学習初期のため全問に付ける方針）")

    if "qa" in q:
        for i, item in enumerate(q["qa"]):
            if not isinstance(item, dict) or set(item) - {"q", "a", "date"} \
                    or not all(isinstance(item.get(k), str) and item[k].strip() for k in ("q", "a")):
                err(where, f"qa[{i}] は {{q, a, date(任意)}} の形にしてください")
                continue
            if "date" in item and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(item["date"])):
                err(where, f"qa[{i}].date は YYYY-MM-DD 形式にしてください")
            check_dollars(where, f"qa[{i}].q", item["q"])
            check_dollars(where, f"qa[{i}].a", item["a"])

    if "verify" in q:
        check_verify(where, q)
    else:
        pure = re.compile(r"^\$?\s*-?[\d.,]+\s*(\\%)?\s*\$?\s*%?$")
        if all(pure.match(c.strip()) for c in choices):
            warn(where, "選択肢がすべて数値ですが verify がありません（計算問題なら追加してください）")


def main() -> int:
    cat_path = DATA / "categories.json"
    try:
        categories = json.loads(cat_path.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"[ERROR] categories.json を読めません: {e}")
        return 1

    seen_ids: dict[str, str] = {}
    cat_ids, prefixes = set(), set()
    summary = []
    for i, cat in enumerate(categories):
        where = f"categories.json[{i}]"
        if not all(isinstance(cat.get(k), str) and cat.get(k) for k in ("id", "name", "file", "prefix")):
            err(where, "id, name, file, prefix が必要です")
            continue
        if cat["id"] in cat_ids:
            err(where, f"分野 id {cat['id']!r} が重複しています")
        if cat["prefix"] in prefixes:
            err(where, f"prefix {cat['prefix']!r} が重複しています")
        cat_ids.add(cat["id"])
        prefixes.add(cat["prefix"])

        path = DATA / cat["file"]
        try:
            questions = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            err(cat["file"], "ファイルがありません")
            continue
        except json.JSONDecodeError as e:
            err(cat["file"], f"JSON の形式が不正です: {e}")
            continue
        if not isinstance(questions, list) or not questions:
            err(cat["file"], "問題の配列（1問以上）にしてください")
            continue

        n_verify = 0
        for j, q in enumerate(questions):
            qid = q.get("id", "?") if isinstance(q, dict) else "?"
            check_question(f"{cat['file']}[{j}] {qid}", q, cat, seen_ids)
            n_verify += isinstance(q, dict) and "verify" in q
        summary.append((cat["name"], len(questions), n_verify))

    listed = {c.get("file") for c in categories if isinstance(c, dict)}
    for p in sorted(DATA.glob("*.json")):
        if p.name != "categories.json" and p.name not in listed:
            warn(p.name, "categories.json に登録されていないファイルです（アプリに表示されません）")

    for name, n, nv in summary:
        print(f"  {name}: {n}問（うち計算検証 {nv}問）")
    print(f"  合計: {sum(s[1] for s in summary)}問（うち計算検証 {sum(s[2] for s in summary)}問）")
    print()
    for w in warnings:
        print(w)
    for e in errors:
        print(e)
    if errors:
        print(f"\n✗ 検証失敗: エラー {len(errors)} 件")
        return 1
    print(f"\n✓ 検証成功（警告 {len(warnings)} 件）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
