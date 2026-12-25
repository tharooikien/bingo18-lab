#!/usr/bin/env python3
"""Bingo18 research proxy. Run: python server.py. Requires requests and beautifulsoup4.
No claim of affiliation with data publishers. Respect access permissions/rate limits.

Version 12.0: whitelisted static files, security headers, persistent storage
(PostgreSQL via DATABASE_URL or local SQLite), server history and receipt sync.
"""
import json, re, time, threading, datetime, os, hashlib, secrets
from collections import OrderedDict
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import requests
from bs4 import BeautifulSoup
import xsmt
from storage import Store

VERSION = '13.0'
ROOT = Path(__file__).resolve().parent
VIETLOTT_API = 'https://vietlott.vn/api/lottery/results/bingo18'
VIETLOTT_STATS_URL = 'https://vietlott.vn/vi/san-pham/bingo-18/thong-ke.html'
VIETLOTT_RESULTS_URL = 'https://vietlott.vn/vi/san-pham/bingo-18/ket-qua.html'
VIETLOTT_URL = VIETLOTT_STATS_URL
SOURCES = [
 VIETLOTT_API,
 VIETLOTT_STATS_URL,
 VIETLOTT_RESULTS_URL,
 'https://xosominhngoc.net.vn/bingo18',
 'https://xosominhngoc.net.vn/kqxs-bingo18',
]
# Only these files are served. Source code, databases and backups stay private.
STATIC = {
    '/': 'index.html', '/index.html': 'index.html', '/lab10.js': 'lab10.js', '/exports.js': 'exports.js',
    '/mobile.js': 'mobile.js', '/xsmt.js': 'xsmt.js', '/bingo_math.js': 'bingo_math.js', '/stats.js': 'stats.js',
    '/ui.js': 'ui.js', '/sync.js': 'sync.js', '/sw.js': 'sw.js', '/manifest.webmanifest': 'manifest.webmanifest',
    '/icon-192.png': 'icon-192.png', '/icon-512.png': 'icon-512.png',
}
MAX_ROWS = 5000          # Bingo18 draws kept in RAM
MAX_RECEIPTS_RAM = 5000  # fallback receipts kept in RAM when the database is down
_CACHE = {'rows': [], 'fetched_at': None, 'source': None, 'error': 'Chưa kết nối nguồn', 'last_attempt': 0, 'last_week_fetch': 0, 'pending_id': None, 'latest_changed_at': None, 'source_checks': {}, 'conflicts': [], 'source_errors': []}
_LOCK = threading.Lock()
_REFRESH_LOCK = threading.Lock()
_RECEIPTS = OrderedDict()
TIMEOUT = 16
INTERVAL = 30  # Faster polling for official Vietlott real-time feed, still rate-limited per process.
WEEK_INTERVAL = 600  # Refresh the 7-day (~1,113 draws) Vietlott weekly grid at most every 10 minutes.
STORE = None

def _same_multiset(a, b):
    return sorted(a) == sorted(b)

def _resolve_week_dates(headers, ref_date=None):
    """Map Vietlott weekly column headers ('Ngày 19/12', ..., 'Hôm nay') to DD/MM/YYYY strings."""
    today = ref_date or datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=7))).date()
    parsed = [None] * len(headers)
    for i, label in enumerate(headers):
        m = re.search(r'(\d{1,2})/(\d{1,2})', label)
        if not m:
            continue
        day, month = int(m.group(1)), int(m.group(2))
        year = today.year
        # Handle year boundary (e.g., Dec columns viewed on Jan 1-6).
        try:
            cand = datetime.date(year, month, day)
        except ValueError:
            continue
        if (cand - today).days > 14:
            try: cand = datetime.date(year - 1, month, day)
            except ValueError: continue
        elif (today - cand).days > 300:
            try: cand = datetime.date(year + 1, month, day)
            except ValueError: continue
        parsed[i] = cand
    # Fill 'Hôm nay' (or trailing missing column) relative to the preceding dated column.
    for i, label in enumerate(headers):
        if parsed[i] is None:
            if i > 0 and parsed[i - 1] is not None:
                parsed[i] = parsed[i - 1] + datetime.timedelta(days=1)
            elif 'hôm nay' in label.lower():
                parsed[i] = today
    return [d.strftime('%d/%m/%Y') if d else '' for d in parsed]

def parse_vietlott_api(data):
    """Parse JSON from https://vietlott.vn/api/lottery/results/bingo18."""
    if not isinstance(data, dict):
        raise ValueError('Phản hồi JSON Vietlott không hợp lệ')
    last = data.get('lastResult')
    if not isinstance(last, dict):
        raise ValueError('Thiếu lastResult trong API Vietlott')
    raw_id = str(last.get('ky') or data.get('live_ky') or '').strip()
    balls = last.get('kq')
    if not re.fullmatch(r'\d{5,10}', raw_id) or not isinstance(balls, list) or len(balls) != 3:
        raise ValueError('Dữ liệu kỳ hoặc bóng không hợp lệ trong API Vietlott')
    if any(not re.fullmatch(r'[1-6]', str(x).strip()) for x in balls):
        raise ValueError('Giá trị bóng ngoài phạm vi 1–6 trong API Vietlott')
    nums = [int(str(x).strip()) for x in balls]
    total = last.get('total')
    if total is not None and int(total) != sum(nums):
        raise ValueError('Tổng trong API Vietlott không khớp ba số')
    raw_date = str(last.get('date') or data.get('live_date') or '')
    dm = re.search(r'(\d{4})-(\d{2})-(\d{2})', raw_date)
    date_str = f'{dm.group(3)}/{dm.group(2)}/{dm.group(1)}' if dm else ''
    key = raw_id.lstrip('0').zfill(7)
    next_ky = str(data.get('next_ky') or '').strip()
    pending_id = next_ky.lstrip('0').zfill(7) if re.fullmatch(r'\d{5,10}', next_ky) else str(int(key) + 1).zfill(7)
    row = {'id': key, 'date': date_str, 'nums': nums, 'sum': sum(nums), 'source': 'Vietlott'}
    checks = {
        'cards': 1, 'incomplete': 0, 'invalid': 0, 'duplicates': 0,
        'pending_id': pending_id, 'pending_inferred': not re.fullmatch(r'\d{5,10}', next_ky),
        'next_date': str(data.get('next_date') or ''),
    }
    return [row], checks

def parse_vietlott_stats(html, ref_date=None):
    """Parse the 7-day weekly grid (~1,113 consecutive draws) from vietlott.vn/vi/san-pham/bingo-18/thong-ke.html."""
    soup = BeautifulSoup(html, 'html.parser')
    headers = [em.get_text(' ', strip=True) for em in soup.select('.btk-week__head > span em')]
    # Try to derive reference date from explicit page date when available.
    if ref_date is None:
        dm = re.search(r'\b(\d{2})/(\d{2})/(20\d{2})\b', html)
        if dm:
            try: ref_date = datetime.date(int(dm.group(3)), int(dm.group(2)), int(dm.group(1)))
            except ValueError: ref_date = None
    col_dates = _resolve_week_dates(headers, ref_date=ref_date)
    dedup = {}
    for row_el in soup.select('.btk-week__row'):
        cells = row_el.find_all('span', recursive=False)[1:]
        for col_i, cell in enumerate(cells):
            wsum = cell.select_one('.btk-wsum')
            if not wsum:
                continue
            m = re.search(r'(\d{5,10})', wsum.get('title', ''))
            balls = [b.get_text(strip=True) for b in cell.select('.btk-ball')]
            if not m or len(balls) != 3 or any(not re.fullmatch(r'[1-6]', x) for x in balls):
                continue
            nums = [int(x) for x in balls]
            shown = wsum.get_text(strip=True)
            if re.fullmatch(r'\d+', shown) and int(shown) != sum(nums):
                raise ValueError('Tổng trên bảng tuần Vietlott không khớp ba số')
            key = m.group(1).lstrip('0').zfill(7)
            date_str = col_dates[col_i] if col_i < len(col_dates) else ''
            if key in dedup:
                if not _same_multiset(dedup[key]['nums'], nums):
                    raise ValueError('Mâu thuẫn kết quả trong bảng tuần Vietlott, từ chối đồng bộ')
                continue
            dedup[key] = {'id': key, 'date': date_str, 'nums': nums, 'sum': sum(nums), 'source': 'Vietlott'}
    rows = sorted(dedup.values(), key=lambda r: int(r['id']), reverse=True)
    next_el = soup.select_one('[data-bg-next-code]')
    nm = re.search(r'(\d{5,10})', next_el.get_text(' ', strip=True)) if next_el else None
    pending_id = nm.group(1).lstrip('0').zfill(7) if nm else (str(int(rows[0]['id']) + 1).zfill(7) if rows else None)
    checks = {'cards': len(rows), 'incomplete': 0, 'invalid': 0, 'duplicates': 0, 'pending_id': pending_id, 'pending_inferred': nm is None}
    return rows, checks

def parse_vietlott_results_page(html):
    """Parse recent draws table from vietlott.vn/vi/san-pham/bingo-18/ket-qua.html."""
    soup = BeautifulSoup(html, 'html.parser')
    dedup = {}
    for tr in soup.select('table tr'):
        th = tr.find('th')
        if not th:
            continue
        m = re.search(r'#?\s*(\d{5,10})', th.get_text(' ', strip=True))
        balls = [b.get_text(strip=True) for b in tr.select('.bgs-ball')]
        if not m or len(balls) != 3 or any(not re.fullmatch(r'[1-6]', x) for x in balls):
            continue
        nums = [int(x) for x in balls]
        txt = tr.get_text(' ', strip=True)
        tm = re.search(r'TỔNG\s*(\d+)', txt, re.I)
        if tm and int(tm.group(1)) != sum(nums):
            raise ValueError('Tổng trên trang kết quả Vietlott không khớp ba số')
        dm = re.search(r'(\d{2})[./](\d{2})[./](20\d{2})', txt)
        date_str = f'{dm.group(1)}/{dm.group(2)}/{dm.group(3)}' if dm else ''
        key = m.group(1).lstrip('0').zfill(7)
        if key in dedup and not _same_multiset(dedup[key]['nums'], nums):
            raise ValueError('Mâu thuẫn kết quả trong trang kết quả Vietlott')
        dedup[key] = {'id': key, 'date': date_str, 'nums': nums, 'sum': sum(nums), 'source': 'Vietlott'}
    return sorted(dedup.values(), key=lambda r: int(r['id']), reverse=True)

def parse_vietlott(html):
    """Parse official Vietlott Bingo18 pages (new weekly grid, new results page, or legacy transposed table)."""
    rows, _ = parse_vietlott_stats(html)
    if rows:
        return rows
    rows = parse_vietlott_results_page(html)
    if rows:
        return rows
    soup = BeautifulSoup(html, 'html.parser')
    rows = []
    for table in soup.select('table'):
        trs = table.select('tr')
        id_idx = next((i for i, tr in enumerate(trs)
                       if (cells := tr.find_all(['td', 'th'], recursive=False))
                       and re.fullmatch(r'Kỳ\s*quay', cells[0].get_text(' ', strip=True), re.I)), None)
        if id_idx is None:
            continue
        ids = [c.get_text(strip=True) for c in trs[id_idx].find_all(['td', 'th'], recursive=False)[1:]]
        ball_idx = next((i for i in range(id_idx + 1, len(trs))
                         if (cells := trs[i].find_all(['td', 'th'], recursive=False))
                         and re.search(r'Số\s*kết\s*quả', cells[0].get_text(' ', strip=True), re.I)), None)
        if ball_idx is None or ball_idx + 2 >= len(trs):
            continue
        b1 = [c.get_text(strip=True) for c in trs[ball_idx].find_all(['td', 'th'], recursive=False)[1:]]
        b2 = [c.get_text(strip=True) for c in trs[ball_idx + 1].find_all(['td', 'th'], recursive=False)]
        b3 = [c.get_text(strip=True) for c in trs[ball_idx + 2].find_all(['td', 'th'], recursive=False)]
        sum_idx = next((i for i in range(ball_idx + 3, len(trs))
                        if (cells := trs[i].find_all(['td', 'th'], recursive=False))
                        and re.fullmatch(r'Tổng', cells[0].get_text(' ', strip=True), re.I)), None)
        totals = [c.get_text(strip=True) for c in trs[sum_idx].find_all(['td', 'th'], recursive=False)[1:]] if sum_idx is not None else None
        if not ids or not (len(ids) == len(b1) == len(b2) == len(b3)):
            continue
        if totals is not None and len(totals) != len(ids):
            totals = None
        for idx, (raw_id, s1, s2, s3) in enumerate(zip(ids, b1, b2, b3)):
            if not re.fullmatch(r'\d{5,10}', raw_id):
                continue
            if any(not re.fullmatch(r'[1-6]', s) for s in (s1, s2, s3)):
                continue
            nums = [int(s1), int(s2), int(s3)]
            if totals is not None and re.fullmatch(r'\d+', totals[idx]) and int(totals[idx]) != sum(nums):
                raise ValueError('Tổng trên trang Vietlott không khớp ba số')
            rows.append((raw_id, '', nums))
    dedup = {}
    for id_, date, nums in rows:
        key = id_.lstrip('0').zfill(7)
        if key in dedup:
            if not _same_multiset(dedup[key]['nums'], nums):
                raise ValueError('Mâu thuẫn kết quả trong trang Vietlott, từ chối đồng bộ')
            continue
        dedup[key] = {'id': key, 'date': date, 'nums': nums, 'sum': sum(nums), 'source': 'Vietlott'}
    return sorted(dedup.values(), key=lambda r: int(r['id']), reverse=True)

def parse_results(html):
    soup = BeautifulSoup(html, 'html.parser')
    rows = []
    # Read each result card before removing its header (draw ID and date live there).
    for card in soup.select('article.vkt-bingo18'):
        label = card.select_one('.vk-kyve')
        match = re.search(r'#\s*(\d{5,10})', label.get_text(' ', strip=True)) if label else None
        balls = [n.get_text(strip=True) for n in card.select('.vk-bong li')]
        if not balls:
            balls = [n.get_text(strip=True) for n in card.select('.vk-chuoi .kq')]
        if not match or len(balls) != 3 or any(not re.fullmatch('[1-6]', n) for n in balls):
            continue
        date_match = re.search(r'\d{2}/\d{2}/\d{4}', card.get_text(' ', strip=True))
        nums = [int(n) for n in balls]
        total_match = re.search(r'Tổng\s*3\s*số\s*:\s*(\d+)', card.get_text(' ', strip=True), re.I)
        if total_match and int(total_match.group(1)) != sum(nums):
            raise ValueError('Tổng trên trang nguồn không khớp ba số')
        rows.append((match.group(1), date_match.group(0) if date_match else '', nums))
    for node in soup(['script', 'style', 'nav', 'footer']): node.decompose()
    text = soup.get_text(' ', strip=True)
    text = re.sub(r'\s+', ' ', text)
    # The older Minh Ngoc HTML presents each draw as 'Ky QSMT #.... - Ngay ... 6 3 6'.
    pat1 = re.compile(r'Kỳ\s*QSMT\s*:\s*#?\s*(\d{5,10})\s*-\s*Ngày\s*:\s*(\d{2}/\d{2}/\d{4})\s+([1-6])\s+([1-6])\s+([1-6])(?=\s|$)', re.I)
    for m in pat1.finditer(text):
        rows.append((m.group(1),m.group(2),[int(m.group(i)) for i in (3,4,5)]))
    # Newer HTML presents 'Ky ve #... 3 so trung thuong 5 6 2'.
    pat2 = re.compile(r'Kỳ\s*vé\s*#\s*(\d{5,10})\s+3\s*số\s*trúng\s*thưởng\s+([1-6])\s+([1-6])\s+([1-6])(?=\s|$)', re.I)
    for m in pat2.finditer(text):
        prefix = text[max(0,m.start()-180):m.start()]
        dates = re.findall(r'(\d{2}/\d{2}/\d{4})',prefix)
        rows.append((m.group(1),dates[-1] if dates else '',[int(m.group(i)) for i in (2,3,4)]))
    dedup={}
    for id_,date,nums in rows:
        try:
            if date: datetime.datetime.strptime(date,'%d/%m/%Y')
        except ValueError: date=''
        # Normalise IDs first so '0123456' and '123456' are the same draw.
        key=id_.lstrip('0').zfill(7)
        if key in dedup:
            if dedup[key]['nums']!=nums: raise ValueError('Mâu thuẫn kết quả trong cùng trang, từ chối đồng bộ')
            if not dedup[key]['date'] and date: dedup[key]['date']=date
            continue
        dedup[key]={'id':key,'date':date,'nums':nums,'sum':sum(nums),'source':'Xổ Số Minh Ngọc'}
    return sorted(dedup.values(),key=lambda r:int(r['id']),reverse=True)

def source_checks(html):
    soup = BeautifulSoup(html, 'html.parser')
    counts = {'cards': 0, 'incomplete': 0, 'invalid': 0, 'duplicates': 0}
    seen = set(); pending = []
    for card in soup.select('article.vkt-bingo18'):
        label = card.select_one('.vk-kyve')
        m = re.search(r'#\s*(\d{5,10})', label.get_text(' ', strip=True)) if label else None
        if not m: continue
        counts['cards'] += 1
        id_ = m.group(1).lstrip('0').zfill(7)
        if id_ in seen: counts['duplicates'] += 1
        seen.add(id_)
        balls = card.select('.vk-bong li') or card.select('.vk-chuoi .kq')
        values = [b.get_text(strip=True) for b in balls]
        if len(values) != 3 or any(not v for v in values):
            counts['incomplete'] += 1
            if 'vk-tt' in card.get('class', []): pending.append(id_)
        elif any(not re.fullmatch('[1-6]', v) for v in values): counts['invalid'] += 1
    counts['pending_id'] = max(pending, key=int) if pending else None
    return counts

def _vl_headers(accept='text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'):
    return {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': accept,
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.5',
    }

def fetch_live(need_week=False):
    errors=[]
    # 1. Fast official Vietlott JSON endpoint (~2 KB, original ball order + exact next_ky).
    api_rows, api_checks = None, None
    try:
        resp = requests.get(VIETLOTT_API, headers=_vl_headers('application/json, */*;q=0.8'), timeout=TIMEOUT)
        resp.raise_for_status()
        api_rows, api_checks = parse_vietlott_api(resp.json())
    except Exception as e:
        errors.append('Vietlott API ' + type(e).__name__ + ': ' + str(e)[:120])

    # 2. Official Vietlott 7-day weekly grid (~1,113 consecutive draws) on startup / periodically / if API failed.
    if need_week or api_rows is None:
        try:
            resp = requests.get(VIETLOTT_STATS_URL, headers=_vl_headers(), timeout=TIMEOUT)
            resp.raise_for_status()
            w_rows, w_checks = parse_vietlott_stats(resp.text)
            if not w_rows:
                raise ValueError('Không tìm được bảng tuần trên Vietlott')
            merged = {r['id']: r for r in w_rows}
            if api_rows:
                # Prefer original ball order from JSON API when draw IDs match.
                for r in api_rows:
                    old = merged.get(r['id'])
                    if not old or _same_multiset(old['nums'], r['nums']):
                        if old and not r['date'] and old['date']:
                            r = dict(r, date=old['date'])
                        merged[r['id']] = r
            rows = sorted(merged.values(), key=lambda r: int(r['id']), reverse=True)
            checks = dict(w_checks)
            if api_checks and api_checks.get('pending_id'):
                checks['pending_id'] = api_checks['pending_id']
                checks['pending_inferred'] = api_checks.get('pending_inferred', False)
                checks['next_date'] = api_checks.get('next_date', '')
            checks['week_loaded'] = True
            checks['source_errors'] = errors[:3]
            return rows, (VIETLOTT_API if api_rows else VIETLOTT_STATS_URL), None, checks
        except Exception as e:
            errors.append('Vietlott Thống kê ' + type(e).__name__ + ': ' + str(e)[:120])

    if api_rows:
        api_checks['source_errors'] = errors[:3]
        return api_rows, VIETLOTT_API, None, api_checks

    # 3. Official Vietlott recent results HTML page (10 draws with full dates).
    try:
        resp = requests.get(VIETLOTT_RESULTS_URL, headers=_vl_headers(), timeout=TIMEOUT)
        resp.raise_for_status()
        rows = parse_vietlott_results_page(resp.text)
        if not rows:
            raise ValueError('Không tìm được bảng kết quả trên Vietlott')
        next_id = str(int(rows[0]['id']) + 1).zfill(7)
        checks = {'cards': len(rows), 'incomplete': 0, 'invalid': 0, 'duplicates': 0, 'pending_id': next_id, 'pending_inferred': True, 'source_errors': errors[:3]}
        return rows, VIETLOTT_RESULTS_URL, None, checks
    except Exception as e:
        errors.append('Vietlott Kết quả ' + type(e).__name__ + ': ' + str(e)[:120])

    # 4. Fallback to Minh Ngoc.
    for url in SOURCES:
        if 'vietlott.vn' in url:
            continue
        try:
            resp=requests.get(url,headers={'User-Agent':'Bingo18Research/1.0 (educational statistics; contact site operator for access)'},timeout=TIMEOUT)
            resp.raise_for_status()
            rows=parse_results(resp.text)
            if not rows: raise ValueError('Không tìm được kỳ quay và 3 số hợp lệ trên trang; có thể website đã đổi cấu trúc hoặc tải nội dung bằng JavaScript')
            checks = source_checks(resp.text)
            checks['source_errors'] = errors[:3]
            return rows,url,None,checks
        except Exception as e: errors.append('Minh Ngọc '+type(e).__name__+': '+str(e)[:120])
    return None,None,' | '.join(errors),{'source_errors': errors[:3]}

def utcnow():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

def iso(ts):
    return datetime.datetime.fromtimestamp(ts,datetime.timezone.utc).isoformat() if ts else None

def refresh(force=False):
    # One source request at a time; even forced checks respect publisher rate limits.
    with _REFRESH_LOCK:
        now=time.time()
        with _LOCK:
            if now-_CACHE['last_attempt']<INTERVAL: return dict(_CACHE)
            _CACHE['last_attempt']=now
            need_week = len(_CACHE['rows']) < 200 or (now - _CACHE.get('last_week_fetch', 0) >= WEEK_INTERVAL)
        rows,url,error,checks=fetch_live(need_week=need_week)
        new_rows=[]
        with _LOCK:
            if checks and checks.get('week_loaded'):
                _CACHE['last_week_fetch'] = now
            if rows is not None:
                existing={r['id']:r for r in _CACHE['rows']}
                previous=max(existing, key=int) if existing else None
                conflicts=[]
                for r in rows:
                    old=existing.get(r['id'])
                    if old and (not _same_multiset(old['nums'], r['nums']) or (old['date'] and r['date'] and old['date']!=r['date'])):
                        conflicts.append(r['id'])
                    elif not old:
                        existing[r['id']]=r; new_rows.append(r)
                    else:
                        # Same draw multiset: backfill missing date or keep unsorted original ball order when available.
                        updated=dict(old)
                        if not updated['date'] and r['date']: updated['date']=r['date']
                        if updated['nums']==sorted(updated['nums']) and r['nums']!=sorted(r['nums']): updated['nums']=r['nums']
                        existing[r['id']]=updated
                if conflicts: error='Kết quả mâu thuẫn, giữ nguyên bản đã lưu: '+', '.join(conflicts[:6])
                _CACHE['conflicts']=sorted(set(_CACHE['conflicts']+conflicts),key=int)[-200:]
                _CACHE['rows']=sorted(existing.values(),key=lambda r:int(r['id']),reverse=True)[:MAX_ROWS]
                stamp=utcnow()
                if _CACHE['rows'] and _CACHE['rows'][0]['id']!=previous: _CACHE['latest_changed_at']=stamp
                _CACHE['fetched_at']=stamp
                _CACHE['source']=url
                _CACHE['source_checks']=checks
                _CACHE['pending_id']=checks.get('pending_id')
            _CACHE['source_errors']=(checks or {}).get('source_errors', [])
            _CACHE['error']=error
            state=dict(_CACHE)
        if new_rows and STORE: STORE.save_draws(new_rows, utcnow())
        return state

def storage_info():
    if not STORE: return {'backend':'none','durable':False,'ok':False,'error':'Chưa khởi tạo'}
    return STORE.info()

def results_payload():
    state=refresh(); rows=state['rows']
    return {
        'version':VERSION,
        'status':'ok' if state['error'] is None else ('stale' if rows else 'unavailable'),
        'server_at':utcnow(), 'fetched_at':state['fetched_at'], 'source_url':state['source'],
        'last_attempt':iso(state['last_attempt']),
        'latest_changed_at':state['latest_changed_at'], 'pending_id':state['pending_id'],
        'source_checks':state['source_checks'], 'conflicts':state['conflicts'],
        'source_errors':state.get('source_errors',[]),
        'error':state['error'], 'count':len(rows),'rows':rows[:1200],
        'storage':storage_info(),
        'notice':'Lịch sử lưu trên thiết bị và trong kho máy chủ (nếu đã cấu hình cơ sở dữ liệu). Nguồn chưa cung cấp giờ quay đã xác minh.'}

def history_payload(query):
    """Page through the server archive, newest first: ?before=<id>&limit=<n>."""
    before=(query.get('before') or [''])[0]
    if before and not re.fullmatch(r'\d{5,10}',before): raise ValueError('Mã kỳ không hợp lệ')
    try: limit=max(1,min(1000,int((query.get('limit') or ['500'])[0])))
    except ValueError: raise ValueError('Giới hạn không hợp lệ')
    before=before.lstrip('0').zfill(7) if before else None
    if STORE and STORE.kind!='memory':
        rows=STORE.load_draws(limit=limit,before=before)
    else:
        with _LOCK: rows=[r for r in _CACHE['rows'] if not before or int(r['id'])<int(before)][:limit]
    return {'rows':rows,'count':len(rows),'next_before':rows[-1]['id'] if len(rows)==limit else None,
            'total':STORE.count_draws() if STORE else len(_CACHE['rows']),'storage':storage_info()}

def valid_client(client):
    if not isinstance(client,str) or not re.fullmatch(r'[a-f0-9]{32}',client): raise ValueError('Thiếu mã thiết bị hợp lệ')
    return client

def _remember(key,receipt):
    _RECEIPTS[key]=receipt
    _RECEIPTS.move_to_end(key)
    while len(_RECEIPTS)>MAX_RECEIPTS_RAM: _RECEIPTS.popitem(last=False)

def make_receipt(body):
    nums=body.get('nums'); client=valid_client(body.get('client_id',''))
    if not isinstance(nums,list) or len(nums)!=3 or any(type(n) is not int or n<1 or n>6 for n in nums): raise ValueError('Ba số phải là số nguyên 1–6')
    state=refresh()
    with _LOCK:
        if state['error'] or not state['rows'] or not state['fetched_at']: raise ValueError('Nguồn lỗi; chưa thể khóa gợi ý')
        if (datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(state['fetched_at'])).total_seconds()>180: raise ValueError('Nguồn chưa được kiểm tra gần đây')
        base=state['rows'][0]['id']; target=state['pending_id']
        if body.get('base_id')!=base: raise ValueError('Mốc kỳ đã thay đổi; cập nhật rồi tạo lại gợi ý')
        if not target or int(target)!=int(base)+1: raise ValueError('Nguồn chưa công bố kỳ đang chờ kế tiếp; chưa khóa gợi ý')
        if target in {r['id'] for r in state['rows']}: raise ValueError('Kỳ này đã có kết quả')
        key=client+':'+target
        if key in _RECEIPTS: return dict(_RECEIPTS[key])
    # The persistent store is the source of truth across restarts and instances.
    if STORE:
        stored=STORE.get_receipt(client,target)
        if stored:
            with _LOCK: _remember(key,stored)
            return dict(stored)
    receipt={'target_id':target,'base_id':base,'nums':nums,'sum':sum(nums),'saved_at':utcnow(),
        'source_checked_at':state['fetched_at'],'source_url':state['source'],
        'timing_status':'unverified','nonce':secrets.token_hex(12)}
    receipt['fingerprint']=hashlib.sha256(json.dumps(receipt,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    saved=STORE.save_receipt(client,receipt) if STORE else None
    receipt=dict(saved) if saved else receipt
    receipt['server_stored']=bool(saved) and bool(STORE and STORE.durable)
    with _LOCK:
        if key in _RECEIPTS: return dict(_RECEIPTS[key])
        _remember(key,receipt)
    return dict(receipt)

def receipts_payload(body):
    client=valid_client(body.get('client_id',''))
    by_id={r['target_id']:r for r in (STORE.list_receipts(client) if STORE else [])}
    with _LOCK:
        for k,v in _RECEIPTS.items():
            if k.startswith(client+':') and v['target_id'] not in by_id: by_id[v['target_id']]=dict(v)
    rows=sorted(by_id.values(),key=lambda r:int(r['target_id']),reverse=True)
    return {'receipts':rows,'count':len(rows),'storage':storage_info()}

class Handler(SimpleHTTPRequestHandler):
    server_version='Bingo18LAB/'+VERSION
    sys_version=''
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(ROOT),**kwargs)
    def end_headers(self):
        if getattr(self,'_static',False): self.send_header('Cache-Control','no-cache')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','same-origin')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'")
        super().end_headers()
    def log_request(self,code='-',size='-'):
        # Never log query strings (they could contain identifiers).
        if os.environ.get('BINGO18_QUIET'): return
        self.log_message('"%s %s" %s',self.command or '-',getattr(self,'_logpath',urlparse(self.path).path),code)
    def do_HEAD(self):
        path=urlparse(self.path).path; self._logpath=path
        if path not in STATIC: return self.send_error(404)
        self._static=True; self.path='/'+STATIC[path]; super().do_HEAD()
    def do_GET(self):
        url=urlparse(self.path); path=url.path; self._logpath=path
        if path=='/healthz':
            raw=b'{"ok":true}'
            self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        elif path=='/api/results':
            self.send_json(results_payload())
        elif path=='/api/xsmt':
            self.send_json(xsmt.payload())
        elif path=='/api/history':
            try: self.send_json(history_payload(parse_qs(url.query)))
            except ValueError as e: self.send_json({'error':str(e)},400)
        elif path=='/api/storage':
            self.send_json(dict(storage_info(),version=VERSION))
        elif path in STATIC:
            self._static=True; self.path='/'+STATIC[path]
            super().do_GET()
        else:
            self.send_json({'error':'Không tìm thấy'},404)
    def send_json(self,payload,status=200):
        raw=json.dumps(payload,ensure_ascii=False).encode('utf-8')
        self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
    def do_POST(self):
        path=urlparse(self.path).path; self._logpath=path
        if path not in ('/api/checkpoint','/api/receipts'): return self.send_json({'error':'Không tìm thấy'},404)
        # Only this app may submit suggestions. No cross-origin write access.
        origin=self.headers.get('Origin','')
        if not origin or urlparse(origin).netloc != self.headers.get('Host'): return self.send_json({'error':'Nguồn yêu cầu không hợp lệ'},403)
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=4096: raise ValueError('Nội dung quá lớn hoặc trống')
            body=json.loads(self.rfile.read(length))
            if not isinstance(body,dict): raise ValueError('Dữ liệu không hợp lệ')
            self.send_json(make_receipt(body) if path=='/api/checkpoint' else receipts_payload(body))
        except (ValueError,TypeError) as e: self.send_json({'error':str(e)},409)
        except Exception: self.send_json({'error':'Không thể xử lý lúc này; vui lòng thử lại'},503)

def init_store(store=None):
    """Attach storage and warm the RAM caches from it."""
    global STORE
    STORE=store or Store()
    rows=STORE.load_draws(limit=MAX_ROWS)
    with _LOCK:
        known={r['id'] for r in _CACHE['rows']}
        _CACHE['rows']=sorted(_CACHE['rows']+[r for r in rows if r['id'] not in known],key=lambda r:int(r['id']),reverse=True)[:MAX_ROWS]
    xsmt.attach_store(STORE)
    return STORE

def main():
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=int(os.environ.get('PORT',8765)));p.add_argument('--host',default=os.environ.get('HOST','0.0.0.0'));args=p.parse_args()
    store=init_store()
    info=store.info()
    print(f'Bingo18 LAB {VERSION} · storage: {info["backend"]} (durable={info["durable"]})' + (f' · error: {info["error"]}' if info['error'] else ''))
    print(f'Open http://{args.host}:{args.port} in your browser')
    print('Requests to source are rate-limited to every 30 seconds per server instance.')
    ThreadingHTTPServer((args.host,args.port),Handler).serve_forever()
if __name__=='__main__':main()
