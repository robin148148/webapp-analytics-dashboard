#!/usr/bin/env python3
"""
Collects GitHub Repository Traffic (Views, Clones, Referrers, Stars, Forks),
GitHub Pages URLs, and Live Web-App Status across multiple GitHub accounts,
persisting daily history beyond GitHub's 14-day limit.
"""

import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
HISTORY_FILE = DATA_DIR / "history.json"
LATEST_FILE = DATA_DIR / "latest.json"
CONFIG_FILE = ROOT / "config.json"

ACCOUNTS = [
    {"username": "robin148148", "env_var": "GH_TOKEN_ROBIN"},
    {"username": "leememory292-crypto", "env_var": "GH_TOKEN_LEE"},
]

USER_AGENT = "WebApp-Analytics-Dashboard/1.0"


def get_token(username: str, env_var: str) -> str:
    token = os.environ.get(env_var, "").strip()
    if token:
        return token
    try:
        out = subprocess.check_output(
            ["gh", "auth", "token", "-u", username],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=10,
        ).strip()
        if out:
            return out
    except Exception:
        pass
    return os.environ.get("GITHUB_TOKEN", "").strip()


def gh_api(path: str, token: str):
    url = f"https://api.github.com/{path.lstrip('/')}"
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            return None
        print(f"  [WARN] GitHub API {path} -> HTTP {e.code}")
        return None
    except Exception as e:
        print(f"  [WARN] GitHub API {path} -> {e}")
        return None


def check_live_url(url: str, tracker_hint: str = "webapp-tracker"):
    if not url:
        return {"online": False, "status_code": None, "latency_ms": None, "has_tracker": False}
    t0 = time.perf_counter()
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; WebAppStatusBot/1.0)"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            latency = int((time.perf_counter() - t0) * 1000)
            body = resp.read(5_000_000).decode("utf-8", errors="ignore")
            has_tracker = (tracker_hint in body) or ("/t.js" in body)
            return {
                "online": 200 <= resp.status < 400,
                "status_code": resp.status,
                "latency_ms": latency,
                "has_tracker": has_tracker,
            }
    except urllib.error.HTTPError as e:
        latency = int((time.perf_counter() - t0) * 1000)
        return {"online": False, "status_code": e.code, "latency_ms": latency, "has_tracker": False}
    except Exception:
        return {"online": False, "status_code": None, "latency_ms": None, "has_tracker": False}


def load_history():
    if HISTORY_FILE.exists():
        try:
            return json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"updated_at": None, "repos": {}}


def merge_daily(existing_map: dict, incoming_list: list):
    for item in incoming_list or []:
        ts = item.get("timestamp", "")
        if len(ts) < 10:
            continue
        day = ts[:10]
        count = int(item.get("count", 0))
        uniques = int(item.get("uniques", 0))
        prev = existing_map.get(day)
        if prev is None:
            existing_map[day] = {"count": count, "uniques": uniques}
        else:
            existing_map[day] = {
                "count": max(int(prev.get("count", 0)), count),
                "uniques": max(int(prev.get("uniques", 0)), uniques),
            }


def main():
    config = {}
    if CONFIG_FILE.exists():
        try:
            config = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass

    history = load_history()
    if "repos" not in history:
        history["repos"] = {}

    now_iso = datetime.now(timezone.utc).isoformat()
    repos_output = []
    global_daily = {}  # date -> {views, views_uniques, clones, clones_uniques}
    account_summary = {}

    for acc in ACCOUNTS:
        username = acc["username"]
        token = get_token(username, acc["env_var"])
        has_token = bool(token)
        print(f"=== Collecting account: {username} (token={'yes' if has_token else 'no'}) ===")

        raw_repos = gh_api(f"users/{username}/repos?per_page=100&type=owner&sort=updated", token)
        if not isinstance(raw_repos, list):
            print(f"  [ERROR] Could not fetch repos for {username}")
            continue

        acc_stats = {
            "username": username,
            "public_repos": 0,
            "live_webapps": 0,
            "online_webapps": 0,
            "stars": 0,
            "forks": 0,
            "views_14d": 0,
            "views_uniques_14d": 0,
            "clones_14d": 0,
            "clones_uniques_14d": 0,
            "views_all_time": 0,
            "clones_all_time": 0,
        }

        for r in raw_repos:
            if r.get("private"):
                continue
            name = r["name"]
            full_name = f"{username}/{name}"
            site_key = full_name.lower()

            # Detect live URL (homepage or GitHub Pages)
            homepage = (r.get("homepage") or "").strip()
            pages_url = ""
            if r.get("has_pages"):
                pages_info = gh_api(f"repos/{full_name}/pages", token)
                if isinstance(pages_info, dict) and pages_info.get("html_url"):
                    pages_url = pages_info["html_url"].strip()
                else:
                    pages_url = f"https://{username}.github.io/{name}/"

            live_url = pages_url or (homepage if homepage.startswith("http") else "")

            # Fetch GitHub Traffic API (requires push access token)
            views_data = gh_api(f"repos/{full_name}/traffic/views", token) if has_token else None
            clones_data = gh_api(f"repos/{full_name}/traffic/clones", token) if has_token else None
            referrers_data = gh_api(f"repos/{full_name}/traffic/popular/referrers", token) if has_token else None

            views_14d = int(views_data.get("count", 0)) if isinstance(views_data, dict) else 0
            views_uniques_14d = int(views_data.get("uniques", 0)) if isinstance(views_data, dict) else 0
            clones_14d = int(clones_data.get("count", 0)) if isinstance(clones_data, dict) else 0
            clones_uniques_14d = int(clones_data.get("uniques", 0)) if isinstance(clones_data, dict) else 0

            # Merge into persistent history
            if site_key not in history["repos"]:
                history["repos"][site_key] = {"views": {}, "clones": {}}
            if isinstance(views_data, dict):
                merge_daily(history["repos"][site_key]["views"], views_data.get("views", []))
            if isinstance(clones_data, dict):
                merge_daily(history["repos"][site_key]["clones"], clones_data.get("clones", []))

            hist_views = history["repos"][site_key]["views"]
            hist_clones = history["repos"][site_key]["clones"]

            views_all_time = sum(int(v.get("count", 0)) for v in hist_views.values())
            clones_all_time = sum(int(c.get("count", 0)) for c in hist_clones.values())

            # Combine daily series for this repo
            all_dates = sorted(set(hist_views.keys()) | set(hist_clones.keys()))
            daily_series = []
            for d in all_dates:
                v = hist_views.get(d, {"count": 0, "uniques": 0})
                c = hist_clones.get(d, {"count": 0, "uniques": 0})
                daily_series.append({
                    "date": d,
                    "views": int(v["count"]),
                    "views_uniques": int(v["uniques"]),
                    "clones": int(c["count"]),
                    "clones_uniques": int(c["uniques"]),
                })
                if d not in global_daily:
                    global_daily[d] = {
                        "date": d,
                        "views": 0,
                        "views_uniques": 0,
                        "clones": 0,
                        "clones_uniques": 0,
                    }
                global_daily[d]["views"] += int(v["count"])
                global_daily[d]["views_uniques"] += int(v["uniques"])
                global_daily[d]["clones"] += int(c["count"])
                global_daily[d]["clones_uniques"] += int(c["uniques"])

            # Check live web-app status
            live_status = check_live_url(live_url) if live_url else {
                "online": False,
                "status_code": None,
                "latency_ms": None,
                "has_tracker": False,
            }

            referrers = []
            if isinstance(referrers_data, list):
                for ref in referrers_data[:8]:
                    referrers.append({
                        "referrer": ref.get("referrer", ""),
                        "count": int(ref.get("count", 0)),
                        "uniques": int(ref.get("uniques", 0)),
                    })

            repo_entry = {
                "id": site_key,
                "owner": username,
                "name": name,
                "full_name": full_name,
                "description": r.get("description") or "",
                "repo_url": r.get("html_url"),
                "live_url": live_url,
                "has_pages": bool(r.get("has_pages")),
                "language": r.get("language") or "HTML",
                "stars": int(r.get("stargazers_count", 0)),
                "forks": int(r.get("forks_count", 0)),
                "watchers": int(r.get("watchers_count", 0)),
                "open_issues": int(r.get("open_issues_count", 0)),
                "pushed_at": r.get("pushed_at"),
                "updated_at": r.get("updated_at"),
                "created_at": r.get("created_at"),
                "live_status": live_status,
                "traffic": {
                    "views_14d": views_14d,
                    "views_uniques_14d": views_uniques_14d,
                    "clones_14d": clones_14d,
                    "clones_uniques_14d": clones_uniques_14d,
                    "views_all_time": views_all_time,
                    "clones_all_time": clones_all_time,
                    "referrers": referrers,
                    "daily": daily_series,
                },
            }
            repos_output.append(repo_entry)

            acc_stats["public_repos"] += 1
            if live_url:
                acc_stats["live_webapps"] += 1
            if live_status["online"]:
                acc_stats["online_webapps"] += 1
            acc_stats["stars"] += repo_entry["stars"]
            acc_stats["forks"] += repo_entry["forks"]
            acc_stats["views_14d"] += views_14d
            acc_stats["views_uniques_14d"] += views_uniques_14d
            acc_stats["clones_14d"] += clones_14d
            acc_stats["clones_uniques_14d"] += clones_uniques_14d
            acc_stats["views_all_time"] += views_all_time
            acc_stats["clones_all_time"] += clones_all_time

            print(
                f"  - {full_name}: views14={views_14d}, clones14={clones_14d}, "
                f"live={'ON' if live_status['online'] else ('OFF' if live_url else '-')}, "
                f"tracker={'YES' if live_status['has_tracker'] else 'NO'}"
            )

        account_summary[username] = acc_stats

    history["updated_at"] = now_iso
    HISTORY_FILE.write_text(json.dumps(history, indent=2, ensure_ascii=False), encoding="utf-8")

    global_daily_list = [global_daily[d] for d in sorted(global_daily.keys())]

    summary = {
        "total_repos": len(repos_output),
        "live_webapps": sum(1 for r in repos_output if r["live_url"]),
        "online_webapps": sum(1 for r in repos_output if r["live_status"]["online"]),
        "tracked_webapps": sum(1 for r in repos_output if r["live_status"]["has_tracker"]),
        "total_stars": sum(r["stars"] for r in repos_output),
        "total_forks": sum(r["forks"] for r in repos_output),
        "views_14d": sum(r["traffic"]["views_14d"] for r in repos_output),
        "views_uniques_14d": sum(r["traffic"]["views_uniques_14d"] for r in repos_output),
        "clones_14d": sum(r["traffic"]["clones_14d"] for r in repos_output),
        "clones_uniques_14d": sum(r["traffic"]["clones_uniques_14d"] for r in repos_output),
        "views_all_time": sum(r["traffic"]["views_all_time"] for r in repos_output),
        "clones_all_time": sum(r["traffic"]["clones_all_time"] for r in repos_output),
    }

    latest_payload = {
        "generated_at": now_iso,
        "worker_url": config.get("worker_url", ""),
        "summary": summary,
        "accounts": account_summary,
        "global_daily": global_daily_list,
        "repos": repos_output,
    }
    LATEST_FILE.write_text(json.dumps(latest_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nDone! Wrote {LATEST_FILE} ({len(repos_output)} repos) and {HISTORY_FILE}.")


if __name__ == "__main__":
    main()
