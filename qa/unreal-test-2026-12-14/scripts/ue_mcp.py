#!/usr/bin/env python3
"""Minimal client for the Unreal Editor's MCP server (streamable HTTP, JSON-RPC), for driving the editor from a shell.

usage:
  ue_mcp.py tools [filter]                 list tools (name + first line of description)
  ue_mcp.py schema <tool>                  print a tool's input schema
  ue_mcp.py call <tool> '<json args>'      call a tool, print its result
URL: env UE_MCP_URL (default http://127.0.0.1:8000/mcp). The session id is cached in /tmp so calls reuse one session.
"""
import json, os, sys, urllib.request

URL = os.environ.get('UE_MCP_URL', 'http://127.0.0.1:8000/mcp')
SESS_FILE = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'ue_mcp_session')


def post(body, sid=None):
    h = {'content-type': 'application/json', 'accept': 'application/json, text/event-stream'}
    if sid: h['mcp-session-id'] = sid
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers=h, method='POST')
    with urllib.request.urlopen(req, timeout=600) as r:
        sid_out = r.headers.get('mcp-session-id') or sid
        raw = r.read().decode('utf-8', 'replace')
    if not raw.strip(): return None, sid_out
    if raw.lstrip().startswith('{'): return json.loads(raw), sid_out
    # SSE: take the last data: line carrying a JSON-RPC response
    msg = None
    for line in raw.splitlines():
        if line.startswith('data:'):
            try: msg = json.loads(line[5:].strip())
            except ValueError: pass
    return msg, sid_out


def session():
    if os.path.exists(SESS_FILE):
        sid = open(SESS_FILE).read().strip()
        try:
            msg, _ = post({'jsonrpc': '2.0', 'id': 0, 'method': 'ping'}, sid)
            if msg and 'error' not in msg: return sid
        except Exception: pass
    msg, sid = post({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {
        'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'lld-shell', 'version': '1'}}})
    if not msg or 'error' in msg: sys.exit(f'initialize failed: {msg}')
    post({'jsonrpc': '2.0', 'method': 'notifications/initialized'}, sid)
    if sid: open(SESS_FILE, 'w').write(sid)
    return sid


def rpc(method, params=None):
    sid = session()
    msg, _ = post({'jsonrpc': '2.0', 'id': 2, 'method': method, 'params': params or {}}, sid)
    if msg is None: sys.exit('no response')
    if 'error' in msg: sys.exit(json.dumps(msg['error'], indent=1))
    return msg['result']


def all_tools():
    out, cursor = [], None
    while True:
        r = rpc('tools/list', {'cursor': cursor} if cursor else {})
        out += r.get('tools', [])
        cursor = r.get('nextCursor')
        if not cursor: return out


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'tools'
    if cmd == 'tools':
        f = (sys.argv[2] if len(sys.argv) > 2 else '').lower()
        ts = all_tools()
        for t in ts:
            d = (t.get('description') or '').strip().splitlines()
            if f in t['name'].lower() or f in ' '.join(d).lower():
                print(f"{t['name']}: {d[0][:150] if d else ''}")
        print(f'-- {len(ts)} tools', file=sys.stderr)
    elif cmd == 'schema':
        t = next((t for t in all_tools() if t['name'] == sys.argv[2]), None)
        print(json.dumps(t, indent=1) if t else 'no such tool')
    elif cmd == 'call':
        r = rpc('tools/call', {'name': sys.argv[2], 'arguments': json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}})
        for c in r.get('content', []):
            print(c.get('text') if c.get('type') == 'text' else json.dumps(c)[:2000])
        if r.get('structuredContent'): print(json.dumps(r['structuredContent'], indent=1)[:20000])
        if r.get('isError'): sys.exit(1)
