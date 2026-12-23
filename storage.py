"""Persistent server storage for Bingo18 LAB.

Backends:
- PostgreSQL when DATABASE_URL is set (e.g. a free Neon or Supabase database).
  Survives Render Free restarts/sleep. Requires the `psycopg` package.
- SQLite file otherwise (DATA_DIR/bingo18.sqlite3, default ./data). Good for local
  use; on Render Free the disk is ephemeral, so data is lost on restart.
- Memory-only when BINGO18_STORAGE=memory (used by tests).

All writes are idempotent: existing rows are never overwritten, matching the
"keep the stored version on conflict" policy of the app.
"""
import json
import os
import sqlite3
import threading
from pathlib import Path

SCHEMA = (
    '''CREATE TABLE IF NOT EXISTS draws (
        id TEXT PRIMARY KEY, date TEXT NOT NULL DEFAULT '', n1 INTEGER NOT NULL,
        n2 INTEGER NOT NULL, n3 INTEGER NOT NULL, total INTEGER NOT NULL,
        source TEXT NOT NULL DEFAULT '', first_seen_at TEXT NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS xsmt (
        date TEXT NOT NULL, province TEXT NOT NULL, eighth TEXT NOT NULL,
        special TEXT NOT NULL, first_seen_at TEXT NOT NULL,
        PRIMARY KEY (date, province))''',
    '''CREATE TABLE IF NOT EXISTS receipts (
        client_id TEXT NOT NULL, target_id TEXT NOT NULL, base_id TEXT NOT NULL,
        nums TEXT NOT NULL, total INTEGER NOT NULL, saved_at TEXT NOT NULL,
        source_checked_at TEXT, source_url TEXT, nonce TEXT NOT NULL,
        fingerprint TEXT NOT NULL, PRIMARY KEY (client_id, target_id))''',
)


class _Memory:
    kind = 'memory'
    durable = False

    def __init__(self):
        self.draws, self.xsmt, self.receipts = {}, {}, {}


class Store:
    """Thread-safe facade. Every public method swallows backend errors and
    reports them through `last_error`, so a database outage never breaks the
    live API (the in-memory cache keeps working)."""

    def __init__(self, url=None, data_dir=None, mode=None):
        self.lock = threading.Lock()
        self.last_error = None
        self.conn = None
        mode = mode or os.environ.get('BINGO18_STORAGE', '')
        url = url if url is not None else os.environ.get('DATABASE_URL', '')
        if mode == 'memory':
            self.backend = _Memory()
            self.kind, self.durable = 'memory', False
        elif url:
            self.kind, self.durable, self.url = 'postgres', True, url
            self.placeholder = '%s'
            self._connect()
        else:
            self.kind, self.durable = 'sqlite', False
            self.placeholder = '?'
            folder = Path(data_dir or os.environ.get('DATA_DIR') or Path(__file__).resolve().parent / 'data')
            folder.mkdir(parents=True, exist_ok=True)
            self.path = folder / 'bingo18.sqlite3'
            self._connect()

    # ---- connection handling -------------------------------------------------
    def _connect(self):
        try:
            if self.kind == 'postgres':
                import psycopg  # imported lazily: optional dependency
                self.conn = psycopg.connect(self.url, autocommit=True, connect_timeout=10)
            else:
                self.conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=10)
                self.conn.execute('PRAGMA journal_mode=WAL')
            for stmt in SCHEMA:
                self._exec(stmt)
            self.last_error = None
        except Exception as exc:  # pragma: no cover - depends on environment
            self.conn = None
            self.last_error = type(exc).__name__ + ': ' + str(exc)[:160]

    def _sql(self, sql):
        return sql.replace('?', self.placeholder)

    def _exec(self, sql, params=(), fetch=False, many=False):
        cur = self.conn.cursor()
        try:
            if many:
                cur.executemany(self._sql(sql), params)
            else:
                cur.execute(self._sql(sql), params)
            rows = cur.fetchall() if fetch else None
            if self.kind == 'sqlite':
                self.conn.commit()
            return rows
        finally:
            cur.close()

    def _run(self, fn, default=None):
        with self.lock:
            if self.kind == 'memory':
                return fn()
            if self.conn is None:
                self._connect()
                if self.conn is None:
                    return default
            try:
                result = fn()
                self.last_error = None
                return result
            except Exception as exc:
                self.last_error = type(exc).__name__ + ': ' + str(exc)[:160]
                # Drop a possibly broken connection; reconnect on next call.
                try:
                    self.conn.close()
                except Exception:
                    pass
                self.conn = None
                return default

    def info(self):
        return {'backend': self.kind, 'durable': self.durable, 'ok': self.last_error is None,
                'error': self.last_error}

    # ---- Bingo18 draws --------------------------------------------------------
    def save_draws(self, rows, stamp):
        def run():
            if self.kind == 'memory':
                n = 0
                for r in rows:
                    if r['id'] not in self.backend.draws:
                        self.backend.draws[r['id']] = dict(r, first_seen_at=stamp)
                        n += 1
                return n
            self._exec('INSERT INTO draws (id,date,n1,n2,n3,total,source,first_seen_at) '
                       'VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING',
                       [(r['id'], r['date'] or '', *r['nums'], r['sum'], r.get('source', ''), stamp) for r in rows],
                       many=True)
            return len(rows)
        return self._run(run, 0)

    def load_draws(self, limit=5000, before=None):
        def run():
            if self.kind == 'memory':
                items = sorted(self.backend.draws.values(), key=lambda r: int(r['id']), reverse=True)
                if before:
                    items = [r for r in items if int(r['id']) < int(before)]
                return [{k: r[k] for k in ('id', 'date', 'nums', 'sum', 'source')} for r in items[:limit]]
            # ids are zero-padded to 7+ digits; order by length then text = numeric order.
            where, params = '', []
            if before:
                where, params = ' WHERE LENGTH(id) < ? OR (LENGTH(id) = ? AND id < ?)', [len(before), len(before), before]
            rows = self._exec('SELECT id,date,n1,n2,n3,total,source FROM draws' + where +
                              ' ORDER BY LENGTH(id) DESC, id DESC LIMIT ?', (*params, limit), fetch=True)
            return [{'id': r[0], 'date': r[1], 'nums': [r[2], r[3], r[4]], 'sum': r[5], 'source': r[6]} for r in rows]
        return self._run(run, [])

    def count_draws(self):
        def run():
            if self.kind == 'memory':
                return len(self.backend.draws)
            return self._exec('SELECT COUNT(*) FROM draws', fetch=True)[0][0]
        return self._run(run, 0)

    # ---- XSMT -----------------------------------------------------------------
    def save_xsmt(self, rows, stamp):
        def run():
            if self.kind == 'memory':
                for r in rows:
                    self.backend.xsmt.setdefault((r['date'], r['province']), dict(r))
                return len(rows)
            self._exec('INSERT INTO xsmt (date,province,eighth,special,first_seen_at) VALUES (?,?,?,?,?) '
                       'ON CONFLICT (date, province) DO NOTHING',
                       [(r['date'], r['province'], r['eighth'], r['special'], stamp) for r in rows], many=True)
            return len(rows)
        return self._run(run, 0)

    def load_xsmt(self):
        def run():
            if self.kind == 'memory':
                return [dict(r) for r in self.backend.xsmt.values()]
            rows = self._exec('SELECT date,province,eighth,special FROM xsmt', fetch=True)
            return [{'date': r[0], 'province': r[1], 'eighth': r[2], 'special': r[3]} for r in rows]
        return self._run(run, [])

    # ---- Locked suggestions (receipts) ---------------------------------------
    FIELDS = ('target_id', 'base_id', 'nums', 'sum', 'saved_at', 'source_checked_at', 'source_url', 'nonce', 'fingerprint')

    def _receipt_from_row(self, r):
        receipt = dict(zip(self.FIELDS, r))
        receipt['nums'] = json.loads(receipt['nums'])
        receipt['timing_status'] = 'unverified'
        return receipt

    def get_receipt(self, client_id, target_id):
        def run():
            if self.kind == 'memory':
                r = self.backend.receipts.get((client_id, target_id))
                return dict(r) if r else None
            rows = self._exec('SELECT target_id,base_id,nums,total,saved_at,source_checked_at,source_url,nonce,fingerprint '
                              'FROM receipts WHERE client_id=? AND target_id=?', (client_id, target_id), fetch=True)
            return self._receipt_from_row(rows[0]) if rows else None
        return self._run(run, None)

    def save_receipt(self, client_id, receipt):
        """Insert once. Returns the stored receipt (the earlier one if it already
        existed), or None when the backend is unavailable."""
        def run():
            if self.kind == 'memory':
                return dict(self.backend.receipts.setdefault((client_id, receipt['target_id']), dict(receipt)))
            self._exec('INSERT INTO receipts (client_id,target_id,base_id,nums,total,saved_at,source_checked_at,source_url,nonce,fingerprint) '
                       'VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (client_id, target_id) DO NOTHING',
                       (client_id, receipt['target_id'], receipt['base_id'], json.dumps(receipt['nums']), receipt['sum'],
                        receipt['saved_at'], receipt.get('source_checked_at'), receipt.get('source_url'),
                        receipt['nonce'], receipt['fingerprint']))
            rows = self._exec('SELECT target_id,base_id,nums,total,saved_at,source_checked_at,source_url,nonce,fingerprint '
                              'FROM receipts WHERE client_id=? AND target_id=?', (client_id, receipt['target_id']), fetch=True)
            return self._receipt_from_row(rows[0]) if rows else None
        return self._run(run, None)

    def list_receipts(self, client_id, limit=5000):
        def run():
            if self.kind == 'memory':
                items = [dict(v) for (c, _), v in self.backend.receipts.items() if c == client_id]
                return sorted(items, key=lambda r: int(r['target_id']), reverse=True)[:limit]
            rows = self._exec('SELECT target_id,base_id,nums,total,saved_at,source_checked_at,source_url,nonce,fingerprint '
                              'FROM receipts WHERE client_id=? ORDER BY LENGTH(target_id) DESC, target_id DESC LIMIT ?',
                              (client_id, limit), fetch=True)
            return [self._receipt_from_row(r) for r in rows]
        return self._run(run, [])
