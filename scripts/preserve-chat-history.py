#!/usr/bin/env python3
"""Migrate the old backend's in-memory conversations without changing its UI session."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import socket
import stat
import sys
import tempfile
from uuid import uuid4

from websockets.asyncio.client import connect


def private_file(path: Path) -> bool:
    info = path.lstat()
    return stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077


async def receive(ws, kinds, navigation_id=None):
    while True:
        event = json.loads(await ws.recv())
        if event.get('type') in kinds and (navigation_id is None or event.get('navigation_id') == navigation_id):
            return event


async def history_list(ws):
    await ws.send(json.dumps({'type': 'fetch-history-list'}))
    rows = (await receive(ws, {'history-list'}))['histories']
    if not isinstance(rows, list) or len(rows) > 20:
        raise ValueError('Invalid legacy history list')
    return rows


async def checkpoint(token_file):
    if not private_file(token_file):
        raise PermissionError('Unsafe backend token file')
    token = token_file.read_text().strip()
    # Preconnect to loopback, so system or environment proxies are never used.
    with socket.create_connection(('127.0.0.1', 12393), timeout=2) as sock:
        sock.setblocking(False)
        async with asyncio.timeout(20), connect(
            'ws://127.0.0.1:12393/client-ws', sock=sock,
            additional_headers={'Authorization': 'Bearer ' + token},
            max_size=8 * 1024 * 1024,
        ) as ws:
            conf = (await receive(ws, {'set-model-and-conf'}))['conf_uid']
            status = await receive(ws, {'ac1-status'})
            if status.get('chat_persistence') is True:
                return None
            if status.get('chat_persistence') is not False or not isinstance(conf, str):
                raise ValueError('Unknown history protocol')
            for _ in range(2):
                before = await history_list(ws)
                records = []
                for row in before:
                    uid = row['uid']
                    if not isinstance(uid, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', uid):
                        raise ValueError('Invalid legacy chat ID')
                    nav = uuid4().hex
                    await ws.send(json.dumps({'type': 'fetch-and-set-history', 'history_uid': uid, 'navigation_id': nav}))
                    result = await receive(ws, {'history-data', 'history-error'}, nav)
                    if result['type'] == 'history-error':
                        break  # A chat was deleted while taking the snapshot.
                    messages = result['messages']
                    if result.get('history_uid') != uid or not isinstance(messages, list) or len(messages) > 100:
                        raise ValueError('Invalid legacy chat snapshot')
                    records.append({'conf_uid': conf, 'uid': uid, 'messages': messages})
                if len(records) == len(before) and before == await history_list(ws):
                    return records
            raise RuntimeError('Chats changed during snapshot')


def write_checkpoint(path, records):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(records, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['checkpoint', 'restore'])
    parser.add_argument('file', type=Path)
    parser.add_argument('--token-file', type=Path)
    args = parser.parse_args()
    try:
        if args.operation == 'checkpoint':
            records = asyncio.run(checkpoint(args.token_file))
            if records is not None:
                write_checkpoint(args.file, records)
                print(f'Legacy chat checkpoint saved ({len(records)} conversations).')
        else:
            if not private_file(args.file) or args.file.stat().st_size > 100 * 1024 * 1024:
                raise PermissionError('Unsafe legacy history checkpoint')
            root = Path(__file__).resolve().parents[1]
            sys.path.insert(0, str(root / 'upstream/Open-LLM-VTuber'))
            from src.open_llm_vtuber.chat_history_manager import import_histories

            count = import_histories(json.loads(args.file.read_text()))
            args.file.unlink()
            print(f'Legacy chat checkpoint imported ({count} conversations).')
    except Exception as exc:
        # Error details from the server or parser may include transcript text.
        print(f'Chat history migration failed ({type(exc).__name__}).', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
