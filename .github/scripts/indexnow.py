#!/usr/bin/env python3
"""Notify Bing and other search engines (IndexNow) of pages changed by a push.

Usage:
  indexnow.py diff <before_sha> <after_sha>   # pages changed by a push
  indexnow.py all                             # every URL in the live sitemap
The script waits until GitHub Pages has built <after_sha> before sending.
"""
import json, os, re, subprocess, sys, time, urllib.request, urllib.error

HOST = "toolslab.sambleparker.com"
SITE = "https://" + HOST
KEY = "c652f125e22d61eed85e408d0e52b7cc"
KEY_LOCATION = f"{SITE}/{KEY}.txt"
ENDPOINT = "https://api.indexnow.org/indexnow"
REPO = os.environ.get("GITHUB_REPOSITORY", "ToolsLab-ops/review")
TOKEN = os.environ.get("GITHUB_TOKEN", "")

POST_RE = re.compile(r"^_posts/(\d{4})-(\d{2})-(\d{2})-(.+)\.(md|markdown|html)$")
TOOL_RE = re.compile(r"^_tools/(.+)\.(md|html)$")


def front_matter_permalink(path):
    try:
        text = open(path, encoding="utf-8").read()
    except (OSError, ValueError):
        return None
    if not text.startswith("---"):
        return None
    end = text.find("\n---", 3)
    m = re.search(r"^permalink:\s*[\"']?([^\"'\s]+)", text[:end], re.M)
    return m.group(1) if m else None


def has_front_matter(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read(3) == "---"
    except (OSError, ValueError):
        return False


def url_for(path, exists):
    """Map a source file to its public URL, or None when it is not a page."""
    if not path.endswith((".html", ".md", ".markdown")):
        return None
    if exists:
        pl = front_matter_permalink(path)
        if pl:
            return SITE + pl
    m = POST_RE.match(path)
    if m:
        y, mo, d, slug, _ = m.groups()
        return f"{SITE}/{y}/{mo}/{d}/{slug}/"
    m = TOOL_RE.match(path)
    if m:
        return f"{SITE}/tools/{m.group(1)}/"
    if path.startswith(("_", ".")) or "/_" in path or "/." in path:
        return None
    if not path.endswith((".html", ".md")):
        return None
    if exists and path.endswith(".md") and not has_front_matter(path):
        return None  # plain markdown is not rendered as a page
    if path.endswith("index.html") or path.endswith("index.md"):
        d = path.rsplit("/", 1)[0] if "/" in path else ""
        return f"{SITE}/{d}/" if d else SITE + "/"
    if re.match(r"^google[0-9a-f]+\.html$", path):
        return None
    return SITE + "/" + re.sub(r"\.(md|html)$", ".html", path)


def changed_urls(before, after):
    out = subprocess.run(["git", "diff", "--name-status", "--no-renames", before, after],
                         capture_output=True, text=True, check=True).stdout
    urls = []
    for line in out.splitlines():
        status, path = line.split("\t", 1)
        u = url_for(path, status != "D")
        if u and u not in urls:
            urls.append(u)
    return urls


def sitemap_urls():
    with urllib.request.urlopen(SITE + "/sitemap.xml", timeout=30) as r:
        return re.findall(r"<loc>([^<]+)</loc>", r.read().decode("utf-8"))


def wait_for_build(sha, timeout=900):
    if not sha:
        return
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/pages/builds/latest",
                                 headers={"Accept": "application/vnd.github+json",
                                          "Authorization": f"Bearer {TOKEN}"} if TOKEN else {})
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                b = json.load(r)
            print(f"pages build: commit={b.get('commit','')[:7]} status={b.get('status')}")
            if b.get("commit") == sha and b.get("status") == "built":
                time.sleep(60)  # let the CDN pick up the new files
                return
            if b.get("commit") == sha and b.get("status") == "errored":
                sys.exit("pages build errored; nothing sent")
        except urllib.error.URLError as e:
            print("pages API:", e)
        time.sleep(20)
    sys.exit("timed out waiting for the pages build; nothing sent")


def submit(urls):
    urls = [u for u in urls if u.startswith(SITE)]
    if not urls:
        print("no page URLs to send")
        return
    for i in range(0, len(urls), 10000):
        body = json.dumps({"host": HOST, "key": KEY, "keyLocation": KEY_LOCATION,
                           "urlList": urls[i:i + 10000]}).encode()
        req = urllib.request.Request(ENDPOINT, data=body, method="POST",
                                     headers={"Content-Type": "application/json; charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                print(f"IndexNow HTTP {r.status}: sent {len(urls[i:i + 10000])} URLs")
        except urllib.error.HTTPError as e:
            sys.exit(f"IndexNow HTTP {e.code}: {e.read()[:300]!r}")
    for u in urls:
        print(" ", u)


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "all":
        wait_for_build(os.environ.get("GITHUB_SHA", ""))
        submit(sitemap_urls())
    elif len(sys.argv) == 4 and sys.argv[1] == "diff":
        before, after = sys.argv[2], sys.argv[3]
        if set(before) == {"0"}:
            print("new branch push; nothing to compare")
            return
        urls = changed_urls(before, after)
        if urls:
            wait_for_build(after)
        submit(urls)
    elif len(sys.argv) == 3 and sys.argv[1] == "dry":
        for u in changed_urls(*sys.argv[2].split("..")):
            print(u)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
