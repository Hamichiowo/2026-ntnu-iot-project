import base64
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("notification_secrets", Path(__file__).with_name("configure-notification-secrets.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NotificationSecretConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="notification-secret-test-")
        self.root = Path(self.temp.name)
        self.env = self.root / ".env"
        self.env.write_text("UNCHANGED_SETTING=unchanged\n", encoding="utf-8")
        self.directory = self.root / "credentials"
        self.directory.mkdir()
        self.credential = self.directory / "service-account.json"
        self.credential.write_text(json.dumps({
            "type": "service_account", "project_id": "test-project",
            "client_email": "test@example.invalid", "private_key": "synthetic fixture, not a private key",
        }), encoding="utf-8")

    def tearDown(self):
        self.temp.cleanup()

    def test_adds_missing_keys_and_preserves_them_on_repeat(self):
        changed = module.configure(self.env, self.directory, "test-project")
        self.assertEqual(len(changed), 4)
        initial = self.env.read_bytes()
        self.assertTrue(initial.startswith(b"UNCHANGED_SETTING=unchanged\n"))
        values = dict(line.split("=", 1) for line in initial.decode().splitlines())
        for key in ("FCM_TOKEN_ENCRYPTION_KEY", "LINE_BOT_TOKEN_ENCRYPTION_KEY"):
            self.assertEqual(len(base64.b64decode(values[key], validate=True)), 32)
        self.assertEqual(module.configure(self.env, self.directory, "test-project"), [])
        self.assertEqual(self.env.read_bytes(), initial)
        self.assertEqual(stat.S_IMODE(self.env.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.credential.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.directory.stat().st_mode), 0o700)

    def test_invalid_existing_key_is_not_rotated_or_partially_written(self):
        initial = b"LINE_BOT_TOKEN_ENCRYPTION_KEY=invalid\n"
        self.env.write_bytes(initial)
        with self.assertRaises(ValueError):
            module.configure(self.env, self.directory, "test-project")
        self.assertEqual(self.env.read_bytes(), initial)

    def test_project_mismatch_does_not_change_environment(self):
        initial = self.env.read_bytes()
        with self.assertRaises(ValueError):
            module.configure(self.env, self.directory, "another-project")
        self.assertEqual(self.env.read_bytes(), initial)

    def test_exported_and_spaced_existing_key_is_preserved(self):
        key = base64.b64encode(bytes(32)).decode()
        original = f"export LINE_BOT_TOKEN_ENCRYPTION_KEY = '{key}'\n"
        self.env.write_text(original, encoding="utf-8")
        changed = module.configure(self.env, self.directory, "test-project")
        self.assertNotIn("LINE_BOT_TOKEN_ENCRYPTION_KEY", changed)
        self.assertTrue(self.env.read_text().startswith(original))

    def test_duplicate_key_is_rejected_before_writing(self):
        initial = b"FCM_PROJECT_ID=test-project\nexport FCM_PROJECT_ID = test-project\n"
        self.env.write_bytes(initial)
        with self.assertRaises(ValueError):
            module.configure(self.env, self.directory, "test-project")
        self.assertEqual(self.env.read_bytes(), initial)


if __name__ == "__main__":
    unittest.main()
