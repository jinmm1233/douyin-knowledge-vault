import argparse
import asyncio
import runpy
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

scope = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/collect-scope.py"))


class ScopeTest(unittest.IsolatedAsyncioTestCase):
    async def select(self, pages, limit=20, scan=3000, date="2026-12-01"):
        args = argparse.Namespace(limit=limit, scan_limit=scan, start_date=date)
        fetch = AsyncMock(side_effect=[
            dict(ok=True, items=[dict(aweme_id=k, create_time=t) for k, t in page],
                 cursor=i+1, has_more=i+1 < len(pages))
            for i, page in enumerate(pages)
        ])
        with patch.object(asyncio, "sleep", new=AsyncMock()):
            items = await scope["select_items"](fetch, lambda x: x, lambda _: None, args, {"done"})
        return [item["aweme_id"] for item in items], fetch.await_count

    async def test_unsorted_dates_and_duplicates(self):
        start = scope["cutoff"]("2026-12-01")
        self.assertEqual(start, 1796054400)
        pages = [[("old", start-1), ("unknown", 0), ("done", start)],
                 [("edge", start), ("edge", start), ("new", start+1)]]
        self.assertEqual(await self.select(pages), (["edge", "new"], 2))

    async def test_shortcuts_stop_early(self):
        for n in [1, 20]:
            page = [(str(i), 1800000000) for i in range(20)]
            self.assertEqual(await self.select([page, page], n), ([str(i) for i in range(n)], 1))

    async def test_count_window_includes_completed_positions(self):
        self.assertEqual(await self.select([[("done", 1), ("a", 1), ("b", 1)]], 2, 2, ""), (["a"], 1))

    async def test_no_matches(self):
        self.assertEqual(await self.select([[("old", 1)]]), ([], 1))


if __name__ == "__main__":
    unittest.main()
