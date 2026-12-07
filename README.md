# EDGE

A quant terminal that runs in the browser on real market data. Vanilla JS + canvas, no build step.

| Code | Module | Data |
|---|---|---|
| BOOK | BTC-USD L2 heatmap, ladder, tape, order-flow imbalance regression | Coinbase Exchange websocket (live) |
| MM | Avellaneda–Stoikov maker paper-trading live prints; fill curve λ(δ) fitted live | Coinbase (live) |
| EXEC | Almgren–Chriss schedule calibrated to the current book (walk cost, σ, OFI β) | Coinbase (live) |
| VOL | BTC implied-vol surface, Heston calibration (Lewis Fourier + Nelder–Mead) | Deribit public REST (live) |
| PAIR | Kalman-filter vs rolling-OLS pairs trading, 12 US pairs | Yahoo daily closes |
| BT | 1,000 MA-crossover strategies, Deflated Sharpe, PBO via CSCV | Yahoo daily closes |
| HRP | Walk-forward HRP vs min-variance vs inverse-vol vs 1/N, 30 assets | Yahoo daily closes |

Live feeds are public endpoints called straight from the browser (both allow CORS). Daily closes are stored in `data/prices.json`.

## Run

```sh
python3 scripts/serve.py 8000    # static files + Deribit proxy (ES modules need http)
python3 scripts/fetch_data.py    # refresh data/prices.json
node tests/math.test.mjs
```
