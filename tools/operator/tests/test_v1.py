"""Regression tests for the archived v1 operator checker using synthetic data."""
from contextlib import redirect_stdout
import hashlib
import io
import json
import runpy
import unittest
from pathlib import Path
from unittest.mock import patch


V1 = Path(__file__).resolve().parents[1] / "v1"


class ArchivedRelease(unittest.TestCase):
    def test_preserve_original_v1_bytes(self):
        digests = {
            "README.txt": "deed25f829227aa20026859104773918137859e386ee561cff66ec5c20de2399",
            "classic-check.py": "9f291a1255b9225695569fb48f1c0e6b2669a85a92e39db69f8901d5aae68162",
            "network.json": "73a52202ea2bc5cbc8b7c505a5e26a078569b57a34d649d6c50dadc60fdefb5f",
        }
        for name, digest in digests.items():
            self.assertEqual(hashlib.sha256((V1 / name).read_bytes()).hexdigest(), digest)


class ArchivedObserve(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            import resource  # noqa: F401
        except ImportError:
            raise unittest.SkipTest("The archived checker requires Unix resource limits.")
        cls.check = runpy.run_path(str(V1 / "classic-check.py"))

    def test_public_pins(self):
        pins = json.loads((V1 / "network.json").read_bytes())
        self.assertEqual(self.check["GENESIS"], pins["genesis"])
        self.assertEqual(self.check["IDENTITY"], pins["validatorIdentity"])
        self.assertEqual(self.check["DIGEST"], pins["linuxReleaseSha256"])

    def observe(self, other_first=False, wrong_tower=False, stationary=False):
        entries = [
            {"signature": str(i) * 88, "slot": 50 + i, "kind": "Vote", "status": "Finalized"}
            for i in (2, 3)
        ]
        if other_first:
            entries.reverse()
        calls = []

        def read(path, data=None):
            calls.append(path)
            if path == "feed":
                return {"finalizedSlot": 50 if stationary or len(calls) == 1 else 54,
                        "entries": entries}
            self.assertEqual(path, "transaction")
            self.assertEqual(data, {"signature": entries[0]["signature"]})
            return {
                **entries[0],
                "payer": "1" * 32 if other_first else self.check["IDENTITY"],
                "programs": [self.check["VOTE"]],
                "tower": {"root": 51 if wrong_tower else 49, "lockouts": [{"slot": 51}]},
            }

        observe = self.check["observe"]
        with patch.dict(observe.__globals__, {"read": read}), patch("time.sleep"), \
                patch("socket.socket", side_effect=AssertionError("Network disabled")), \
                redirect_stdout(io.StringIO()) as output:
            observe()
        return output.getvalue()

    def test_valid_public_vote(self):
        self.assertIn("Finalized 50 to 54", self.observe())

    def test_stale_feed_stops(self):
        with self.assertRaisesRegex(ValueError, "No finalized progress"):
            self.observe(stationary=True)

    def test_invalid_tower_stops(self):
        with self.assertRaisesRegex(ValueError, "Unexpected Tower"):
            self.observe(wrong_tower=True)

    def test_v1_limitation_other_vote_first(self):
        # Preserve this known limitation in the archived version only.
        with self.assertRaisesRegex(ValueError, "pinned operator"):
            self.observe(other_first=True)


if __name__ == "__main__":
    unittest.main()
