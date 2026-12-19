#!/usr/bin/env python3
"""Add missing notification configuration without rotating existing encryption keys.

Run only after backing up the deployment. Credentials must already be in the private
credentials directory; this script never prints their contents or changes cloud IAM.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import secrets
import tempfile


def configure(env_path: Path, credentials_dir: Path, project: str) -> list[str]:
    env_path = env_path.resolve(strict=True)
    credentials_dir = credentials_dir.resolve(strict=True)
    credential = credentials_dir / "service-account.json"
    if credential.is_symlink():
        raise ValueError("Credential file must not be a symlink")
    account = json.loads(credential.read_text(encoding="utf-8"))
    if account.get("type") != "service_account" or account.get("project_id") != project:
        raise ValueError("Firebase project mismatch; no configuration changed")
    if not isinstance(account.get("private_key"), str) or not isinstance(account.get("client_email"), str):
        raise ValueError("Invalid service account structure")
    text = env_path.read_text(encoding="utf-8")
    lines = text.splitlines()
    desired = {
        "FCM_PROJECT_ID": project,
        "FCM_CREDENTIALS_DIR": str(credentials_dir),
        "FCM_TOKEN_ENCRYPTION_KEY": None,
        "LINE_BOT_TOKEN_ENCRYPTION_KEY": None,
    }
    changes: list[str] = []
    for key, required in desired.items():
        pattern = re.compile(r"^\s*(?:export\s+)?" + re.escape(key) + r"\s*=(.*)$")
        matches = [i for i, line in enumerate(lines) if pattern.match(line)]
        if len(matches) > 1:
            raise ValueError(f"Duplicate {key}; resolve it manually before continuing")
        value = pattern.match(lines[matches[0]]).group(1).strip().strip("\"'") if matches else ""
        if value:
            if required is not None and value != required:
                raise ValueError(f"Existing {key} differs; refusing to overwrite it")
            if required is None:
                try:
                    raw = base64.b64decode(value, validate=True)
                except ValueError as error:
                    raise ValueError(f"Invalid existing {key}; refusing key rotation") from error
                if len(raw) != 32 or base64.b64encode(raw).decode("ascii") != value:
                    raise ValueError(f"Invalid existing {key}; refusing key rotation")
            continue
        replacement = required if required is not None else base64.b64encode(secrets.token_bytes(32)).decode("ascii")
        if "\n" in replacement or "\r" in replacement or " " in replacement:
            raise ValueError("Configuration values must not contain whitespace")
        if matches:
            lines[matches[0]] = f"{key}={replacement}"
        else:
            lines.append(f"{key}={replacement}")
        changes.append(key)
    os.chmod(credentials_dir, 0o700)
    os.chmod(credential, 0o600)
    if changes:
        fd, temporary = tempfile.mkstemp(prefix=".notification-env-", dir=env_path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                output.write("\n".join(lines) + "\n")
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, env_path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
    os.chmod(env_path, 0o600)
    return changes


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--credentials-dir", type=Path, required=True)
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    changed = configure(args.env_file, args.credentials_dir, args.project)
    print("Configured keys: " + (", ".join(changed) if changed else "none; existing keys preserved"))
