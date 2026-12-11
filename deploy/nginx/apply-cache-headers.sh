#!/usr/bin/env python3
"""Make nginx revalidate the Void Lance client files instead of caching them.

A deploy rewrites server/public (index.html, game.js, online/*.js, …). Without
cache headers a browser can keep serving an old index.html next to new
scripts — or an old offline build next to a new one, which is how a pilot
lands on a client that cannot join a round.

Run it on the VPS as root:

    sudo bash deploy/nginx/apply-cache-headers.sh

Use --dry-run to print the patch without touching anything.
"""
import pathlib
import re
import shutil
import subprocess
import sys
import time

ENABLED = pathlib.Path('/etc/nginx/sites-enabled/starships.yourdev.net')
AVAILABLE = pathlib.Path('/etc/nginx/sites-available/starships.yourdev.net')

ASSET_BLOCK = """    location ~* \\.(?:js|css|svg|png|webp|ico)$ {
        expires -1;
        add_header Cache-Control "no-cache, must-revalidate" always;
        try_files $uri =404;
    }"""

INDEX_BLOCK = """    # index.html decides whether a pilot lands on the online client or on the
    # offline build, so it must never be cached.
    location = /index.html {
        add_header Cache-Control "no-cache, must-revalidate" always;
        try_files $uri =404;
    }

"""

OLD_ASSET_BLOCK = re.compile(
    r"    location ~\* \\\\?\.\(\?:js\|css\|svg\|png\|webp\|ico\)\$ \{\n"
    r"(?:        .*\n)*?    \}\n",
    re.MULTILINE,
)


def target() -> pathlib.Path:
    if ENABLED.exists():
        return ENABLED.resolve()
    return AVAILABLE


STALE_COMMENT = ('    # Hashed-looking static assets can be cached briefly. Game/online scripts\n'
                 '    # change with each deploy, so keep the cache short.\n')


def patch(text: str) -> str:
    text = text.replace(STALE_COMMENT, '')
    text = OLD_ASSET_BLOCK.sub(ASSET_BLOCK + '\n', text, count=1)
    if 'location = /index.html' not in text:
        text = text.replace(ASSET_BLOCK, INDEX_BLOCK + ASSET_BLOCK, 1)
    return text


def main() -> int:
    dry = '--dry-run' in sys.argv
    path = target()
    if not path.exists():
        print('no nginx site found at ' + str(path))
        return 1
    original = path.read_text()
    updated = patch(original)
    if updated == original:
        print('already patched: ' + str(path))
        return 0
    if dry:
        print('--- would patch ' + str(path) + ' ---')
        import difflib
        for line in difflib.unified_diff(original.splitlines(), updated.splitlines(), lineterm=''):
            print(line)
        return 0

    backup = path.with_suffix(path.suffix + '.bak-' + time.strftime('%Y%m%d-%H%M%S'))
    shutil.copy2(path, backup)
    path.write_text(updated)
    check = subprocess.run(['nginx', '-t'], capture_output=True, text=True)
    if check.returncode != 0:
        shutil.copy2(backup, path)
        print('nginx rejected the patch, restored ' + str(backup))
        print(check.stderr)
        return 1
    reload = subprocess.run(['systemctl', 'reload', 'nginx'], capture_output=True, text=True)
    if reload.returncode != 0:
        shutil.copy2(backup, path)
        print('reload failed, restored ' + str(backup))
        print(reload.stderr)
        return 1
    print('patched ' + str(path) + ' (backup: ' + str(backup) + ') and reloaded nginx')
    return 0


if __name__ == '__main__':
    sys.exit(main())
