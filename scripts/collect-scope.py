"""Build one desktop batch using the project's installed browser adapter."""
import argparse
import asyncio
import json
import random
import runpy
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path


def cutoff(date):
    if not date:
        return 0
    midnight = datetime.strptime(date, "%Y-%m-%d")
    return int(midnight.replace(tzinfo=timezone(timedelta(hours=8))).timestamp())


def finished_ids(database):
    if not database.exists():
        return set()
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='items'").fetchone():
            return set()
        return {str(row[0]) for row in db.execute(
            "SELECT aweme_id FROM items WHERE status IN ('written','skipped')"
        )}


async def select_items(fetch, convert, log, args, finished):
    since = cutoff(args.start_date)
    cursor = 0
    cursors = set()
    seen = set()
    selected = []
    while len(seen) < args.scan_limit:
        if cursor in cursors:
            raise ValueError("收藏翻页游标重复，已停止")
        cursors.add(cursor)
        page = len(cursors)
        log(f"[collect] 正在读取第 {page} 页，单次请求最多等待 30 秒")
        for attempt in range(3):
            try:
                result = await asyncio.wait_for(fetch(cursor=cursor, count=20), 30)
            except asyncio.TimeoutError as exc:
                raise ValueError(f"第 {page} 页请求超时（30 秒）") from exc
            if result.get("ok"):
                break
            if attempt == 2:
                raise ValueError(f"第 {page} 页读取失败，HTTP={result.get('http_status')}，"
                                 f"status_code={result.get('status_code')}")
            log(f"[collect] 第 {page} 页返回异常，准备重试")
            await asyncio.sleep(2.5 * (attempt + 1) + random.random())
        items = result.get("items")
        if not isinstance(items, list):
            raise ValueError("收藏接口未返回有效列表")
        # 收藏顺序与发布时间不同，遇到旧作品也要继续检查后面的条目。
        for raw in items:
            item = convert(raw)
            if not item or item["aweme_id"] in seen:
                continue
            key = item["aweme_id"]
            seen.add(key)
            if key not in finished and (not since or item["create_time"] >= since):
                selected.append(item)
            if len(selected) >= args.limit or len(seen) >= args.scan_limit:
                break
        log(f"[collect] 已检查 {len(seen)} 条，符合条件且待处理 {len(selected)}/{args.limit} 条")
        if len(selected) >= args.limit or not result.get("has_more") or not items:
            break
        if len(seen) >= args.scan_limit:
            log("[collect] 已到本轮检查上限，后面仍有收藏")
            break
        cursor = int(result.get("cursor") or 0)
        await asyncio.sleep(1.2 + random.random() * 0.6)
    return selected


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, required=True)
    parser.add_argument("--scan-limit", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--start-date", default="")
    parser.add_argument("--collects-id", default="")
    parser.add_argument("--collects-name", default="")
    args = parser.parse_args()
    if not 0 < args.limit <= args.scan_limit:
        parser.error("无效的采集条数")
    cutoff(args.start_date)
    adapter = runpy.run_path(str(Path("scripts/collect-favorites.py").resolve()))
    browser = adapter["Collector"](adapter["DEFAULT_PROFILE_DIR"])
    finished = finished_ids(args.output.parent / "state.sqlite3")
    await browser.open(headless=False)
    try:
        await browser.navigate()
        if not await browser.authenticated():
            raise ValueError("当前浏览器未登录，请在设置页扫码登录")
        observed = adapter["utc_now"]()

        async def fetch(**params):
            if args.collects_id:
                return await browser.fetch_collects_video(collects_id=args.collects_id, **params)
            return await browser.fetch_page(**params)

        items = await select_items(fetch, lambda raw: adapter["to_store_item"](raw, observed),
                                   adapter["log"], args, finished)
    finally:
        await browser.close()
    payload = dict(items=items, batch_at=adapter["utc_now"](), collects_id=args.collects_id,
                   collects_name=args.collects_name)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"count": len(items)}))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as error:
        print(f"采集失败：{error}", file=sys.stderr)
        sys.exit(1)
