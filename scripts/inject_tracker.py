#!/usr/bin/env python3
"""
Safely injects the 1-line Cloudflare Worker tracking script into index.html
of all GitHub Pages web-apps across robin148148 and leememory292-crypto.
"""

import base64
import json
import re
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LATEST_FILE = ROOT / "data" / "latest.json"
WORKER_URL = "https://webapp-tracker.sunnyrobin148.workers.dev"
SCRIPT_MARKER = "webapp-tracker.sunnyrobin148.workers.dev/t.js"


def get_token(username: str) -> str:
    return subprocess.check_output(
        ["gh", "auth", "token", "-u", username],
        text=True,
        timeout=10,
    ).strip()


def gh_req(method: str, path: str, token: str, payload=None):
    url = f"https://api.github.com/{path.lstrip('/')}"
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "User-Agent": "WebApp-Tracker-Injector/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception:
        return 0, None


def main():
    latest = json.loads(LATEST_FILE.read_text(encoding="utf-8"))
    tokens = {}
    injected = []
    already = []
    skipped = []

    for repo in latest.get("repos", []):
        if not repo.get("has_pages"):
            continue
        owner = repo["owner"]
        name = repo["name"]
        full_name = repo["full_name"]
        site_id = full_name.lower()

        if owner not in tokens:
            tokens[owner] = get_token(owner)
        token = tokens[owner]

        status, pages = gh_req("GET", f"repos/{full_name}/pages", token)
        if status != 200 or not isinstance(pages, dict):
            skipped.append((full_name, "no pages API info"))
            continue

        source = pages.get("source") or {}
        branch = source.get("branch")
        path_prefix = (source.get("path") or "/").strip("/")
        if not branch:
            skipped.append((full_name, "workflow/custom pages build"))
            continue

        target_path = f"{path_prefix}/index.html" if path_prefix else "index.html"
        st, file_info = gh_req(
            "GET",
            f"repos/{full_name}/contents/{target_path}?ref={branch}",
            token,
        )
        if st != 200 or not isinstance(file_info, dict) or not file_info.get("content"):
            skipped.append((full_name, f"missing {target_path} on {branch}"))
            continue

        raw_html = base64.b64decode(file_info["content"]).decode("utf-8", errors="ignore")
        if SCRIPT_MARKER in raw_html:
            already.append(full_name)
            continue

        snippet = f'\n<script defer src="{WORKER_URL}/t.js" data-site="{site_id}"></script>\n'
        if re.search(r"</body>", raw_html, flags=re.IGNORECASE):
            new_html = re.sub(
                r"</body>",
                snippet + "</body>",
                raw_html,
                count=1,
                flags=re.IGNORECASE,
            )
        elif re.search(r"</html>", raw_html, flags=re.IGNORECASE):
            new_html = re.sub(
                r"</html>",
                snippet + "</html>",
                raw_html,
                count=1,
                flags=re.IGNORECASE,
            )
        else:
            new_html = raw_html + snippet

        encoded = base64.b64encode(new_html.encode("utf-8")).decode("ascii")
        put_st, _ = gh_req(
            "PUT",
            f"repos/{full_name}/contents/{target_path}",
            token,
            payload={
                "message": "chore: add lightweight webapp analytics tracker",
                "content": encoded,
                "sha": file_info["sha"],
                "branch": branch,
            },
        )
        if put_st in (200, 201):
            injected.append(full_name)
            print(f"[INJECTED] {full_name} ({branch}:{target_path})")
        else:
            skipped.append((full_name, f"PUT failed HTTP {put_st}"))

    print("\n=== SUMMARY ===")
    print(f"Injected ({len(injected)}): {injected}")
    print(f"Already had tracker ({len(already)}): {already}")
    print(f"Skipped ({len(skipped)}): {skipped}")


if __name__ == "__main__":
    main()
