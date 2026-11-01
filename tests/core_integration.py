import asyncio
import json
import os
import signal
import stat
import subprocess
import sys
import time

import httpx


def test_real_uds_and_mcp_stdio_role_boundary(tmp_path):
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

    runtime_base = tmp_path / "runtime"
    runtime_base.mkdir(mode=0o700)
    env = dict(os.environ, XDG_RUNTIME_DIR=str(runtime_base), XDG_DATA_HOME=str(tmp_path / "data"))
    proc = subprocess.Popen([sys.executable, "-m", "astra_core.server"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True)
    runtime = runtime_base / "astra-companion"
    try:
        for _ in range(100):
            if (runtime / "core.sock").exists() and (runtime / "ui.token").exists():
                break
            assert proc.poll() is None, "Core exited before readiness"
            time.sleep(.05)
        assert (runtime / "core.sock").exists()
        assert stat.S_IMODE((runtime / "core.sock").stat().st_mode) == 0o600
        assert stat.S_IMODE((runtime / "ui.token").stat().st_mode) == 0o600
        assert stat.S_IMODE(runtime.stat().st_mode) == 0o700
        ui_token = (runtime / "ui.token").read_text()
        tools_token = (runtime / "tools.token").read_text()
        transport = httpx.HTTPTransport(uds=str(runtime / "core.sock"))
        with httpx.Client(transport=transport, base_url="http://core", trust_env=False, timeout=5) as client:
            for _ in range(100):
                try:
                    if client.get("/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    time.sleep(.05)
            assert client.get("/api/state", headers={"Authorization": f"Bearer {tools_token}"}).status_code == 403
            assert client.get("/api/state", headers={"Authorization": f"Bearer {ui_token}"}).json()["ok"]

            async def mcp_check():
                params = StdioServerParameters(command=sys.executable, args=["-m", "astra_core.mcp_server"], env=env)
                async with stdio_client(params) as (read, write):
                    async with ClientSession(read, write) as session:
                        await session.initialize()
                        listing = await session.list_tools()
                        names = {tool.name for tool in listing.tools}
                        assert "system_snapshot" in names and "shell_exec" not in names
                        assert "approval.resolve" not in names and "project.grant" not in names
                        result = await session.call_tool("todo_list", {})
                        encoded = result.content[0].text
                        assert ui_token not in encoded and tools_token not in encoded
                        assert json.loads(encoded)["data"]["todos"] == []
                        pending = json.loads((await session.call_tool("todo_create", {"title": "MCP synthetic task"})).content[0].text)
                        assert pending["data"]["status"] == "pending"
                        request_id = pending["data"]["id"]
                        approved = client.post("/api/action", headers={"Authorization": f"Bearer {ui_token}"}, json={"action": "approval.resolve", "params": {"request_id": request_id, "approve": True}})
                        assert approved.json()["data"]["status"] == "executed"
                        todos = json.loads((await session.call_tool("todo_list", {})).content[0].text)
                        assert todos["data"]["todos"][0]["title"] == "MCP synthetic task"
            asyncio.run(mcp_check())
    finally:
        os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=10)
        output = proc.stderr.read().decode()
        proc.stderr.close()
        assert "Bearer" not in output and "MCP synthetic task" not in output
