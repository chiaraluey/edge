"""Download daily adjusted closes from Yahoo Finance into data/prices.json."""
import json, time, urllib.request, pathlib

TICKERS = ["SPY", "QQQ", "IWM", "TLT", "IEF", "GLD", "SLV", "USO", "GDX", "EWA", "EWC",
           "XLE", "XLF", "XLK", "XLV", "XLU", "XLP", "XLY", "XLI", "XLB",
           "KO", "PEP", "XOM", "CVX", "JPM", "BAC", "GS", "MS", "AAPL", "MSFT", "GOOGL", "AMZN",
           "META", "NVDA", "WMT", "TGT", "HD", "LOW", "V", "MA", "UNH", "JNJ", "PFE", "MRK"]
START = int(time.mktime((2008, 1, 1, 0, 0, 0, 0, 0, 0)))

def fetch(t):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{t}?period1={START}&period2={int(time.time())}&interval=1d&events=div,split"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    r = json.load(urllib.request.urlopen(req, timeout=30))["chart"]["result"][0]
    adj = r["indicators"]["adjclose"][0]["adjclose"]
    return {time.strftime("%Y-%m-%d", time.gmtime(ts)): v for ts, v in zip(r["timestamp"], adj) if v}

series = {}
for t in TICKERS:
    series[t] = fetch(t); print(t, len(series[t])); time.sleep(0.3)
dates = sorted(set.intersection(*[set(s) for s in series.values() if len(s) > 3000]))
out = {"source": "Yahoo Finance adjusted close", "updated": time.strftime("%Y-%m-%d"), "dates": dates,
       "px": {t: [round(s[d], 4) if d in s else None for d in dates] for t, s in series.items()}}
p = pathlib.Path(__file__).resolve().parent.parent / "data" / "prices.json"
p.write_text(json.dumps(out, separators=(",", ":")))
print("dates", len(dates), dates[0], dates[-1], "bytes", p.stat().st_size)
